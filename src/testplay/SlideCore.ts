// Malody Slide mode (mode 7) core game engine.
// Ported from Sources/TestPlay/SlideCore.swift. Pure TypeScript, zero DOM dependencies.

// MARK: - Numeric conversion (ARM64 saturation rounding)

function satInt32(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v >= 2147483647) return 2147483647;
  if (v <= -2147483648) return -2147483648;
  return v | 0;
}

/** Truncate toward zero (int32 saturated) */
export function slideTrunc(v: number): number {
  return satInt32(Math.trunc(v));
}

/** Round to nearest integer, ties away from zero (int32 saturated) */
export function slideRoundAway(v: number): number {
  if (Number.isNaN(v)) return 0;
  const r = v >= 0 ? Math.floor(v + 0.5) : Math.ceil(v - 0.5);
  return satInt32(r);
}

// MARK: - Beat

export interface SlideBeat {
  readonly m: number;
  readonly n: number;
  readonly d: number;
}

export function makeSlideBeat(m: number, n = 0, d = 1): SlideBeat {
  return { m, n, d: d === 0 ? 1 : d };
}

export function slideBeatValue(b: SlideBeat): number {
  const frac32 = Math.fround(b.n / b.d);
  return b.m + frac32;
}

export function slideBeatEquals(a: SlideBeat, b: SlideBeat): boolean {
  return a.m === b.m && a.n === b.n && a.d === b.d;
}

export function slideBeatLexLess(a: SlideBeat, b: SlideBeat): boolean {
  if (a.m !== b.m) return a.m < b.m;
  const lhs = BigInt(a.n) * BigInt(b.d);
  const rhs = BigInt(b.n) * BigInt(a.d);
  const flip = (a.d < 0) !== (b.d < 0);
  return flip ? lhs > rhs : lhs < rhs;
}

// MARK: - Raw chart

export interface SlideRawTime {
  beat: SlideBeat;
  bpm: number;
  delay?: number;
}

export interface SlideRawSeg {
  beat: SlideBeat;
  x: number;
}

export interface SlideRawNote {
  beat: SlideBeat;
  x: number;
  w: number;
  type?: number;
  segs: SlideRawSeg[];
}

export interface SlideRawEffect {
  beat: SlideBeat;
  scroll?: number;
  jump?: number;
}

export interface SlideRawChart {
  title: string;
  times: SlideRawTime[];
  notes: SlideRawNote[];
  effects: SlideRawEffect[];
  offsetMs: number;
}

// MARK: - Timing

export interface SlideTimingRec {
  beat: SlideBeat;
  value: number;
  ms: number;
  delay: number;
  rate: number; // 60000 / bpm (ms / beat)
}

// MARK: - Note

export const FLAG_NORMAL = 0x1;
export const FLAG_SIMUL = 0x100;
export const FLAG_TYPE4 = 0x400;
export const FLAG_SLIDE = 0x800;

export class SlideNote {
  readonly flags: number;
  readonly x: number; // 0..255
  readonly w: number; // 0..255
  readonly startMs: number;
  readonly endMs: number;
  readonly segRel: number[];
  readonly segX: number[];
  private readonly prefixMaxSegRel: number[];

  // Visuals (P space, filled by SlideChart)
  pStart = 0;
  pEnd = 0;
  segP: number[] = [];
  segCumLen32: number[] = [];
  maxAbsCumLen32 = 0;
  pMonotone = true;
  judgedSeg: boolean[] = [];
  hasDecor = false;
  cutP = -Infinity;

  // Judge state
  state = 0; // bit0 judged / bit2 holding / bit3 completed
  nextTick = 2147483647;
  slot = -1;
  skipped = false;
  hit = false;
  index = 0;

  // Follow error ring buffer (last 20 samples)
  private readonly ring = new Float32Array(20);
  private ringHead = 0;
  private ringCount = 0;
  private ringSum = 0;

  constructor(
    flags: number,
    x: number,
    w: number,
    startMs: number,
    endMs: number,
    segRel: number[],
    segX: number[]
  ) {
    this.flags = flags;
    this.x = x & 0xff;
    this.w = w & 0xff;
    this.startMs = startMs;
    this.endMs = endMs;
    this.segRel = segRel;
    this.segX = segX;
    if (segRel.length === 0) {
      this.prefixMaxSegRel = [];
    } else {
      const pmax = new Array<number>(segRel.length);
      let cur = segRel[0];
      pmax[0] = cur;
      for (let k = 1; k < segRel.length; k++) {
        const v = segRel[k];
        if (v > cur) cur = v;
        pmax[k] = cur;
      }
      this.prefixMaxSegRel = pmax;
    }
  }

  get isSlide(): boolean {
    return (this.flags & FLAG_SLIDE) !== 0;
  }
  get isType4(): boolean {
    return (this.flags & FLAG_TYPE4) !== 0;
  }
  get isNormal(): boolean {
    return (this.flags & FLAG_NORMAL) !== 0;
  }
  get holding(): boolean {
    return (this.state & 4) !== 0;
  }
  get completed(): boolean {
    return (this.state & 8) !== 0;
  }
  get judged(): boolean {
    return (this.state & 1) !== 0;
  }
  get threshold(): number {
    return Math.max(18, this.w >> 1);
  }

  pushSample(s: number): number {
    const sf = Math.fround(s);
    if (this.ringCount === 20) {
      this.ringSum -= this.ring[this.ringHead];
      this.ring[this.ringHead] = sf;
      this.ringHead = (this.ringHead + 1) % 20;
    } else {
      this.ring[(this.ringHead + this.ringCount) % 20] = sf;
      this.ringCount += 1;
    }
    this.ringSum += sf;
    return slideTrunc(this.ringSum / this.ringCount);
  }

  resetSamples(): void {
    this.ringHead = 0;
    this.ringCount = 0;
    this.ringSum = 0;
  }

  resetState(): void {
    this.state = 0;
    this.nextTick = 2147483647;
    this.slot = -1;
    this.skipped = false;
    this.hit = false;
    this.cutP = -Infinity;
    this.resetSamples();
  }

  drawX(segIndex: number): number {
    const v = this.x + this.segX[segIndex];
    return v < 0 ? 0 : v > 255 ? 255 : v;
  }

  trajectoryX(tAbs: number): number {
    if (tAbs < this.startMs) return this.x;
    if (tAbs > this.endMs) {
      if (this.segX.length === 0) return this.x;
      const v = this.x + this.segX[this.segX.length - 1];
      return v < 0 ? 0 : v > 255 ? 255 : v;
    }
    const rel = tAbs - this.startMs;
    const m = this.prefixMaxSegRel.length;
    let lo = 0;
    let hi = m;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.prefixMaxSegRel[mid] < rel) lo = mid + 1;
      else hi = mid;
    }
    const i = lo;
    if (i >= this.segRel.length) return this.x;
    const rel0 = i === 0 ? 0 : this.segRel[i - 1];
    const x0 = i === 0 ? this.x : this.drawX(i - 1);
    const rel1 = this.segRel[i];
    const x1 = this.drawX(i);
    const r = Math.fround((rel - rel0) / (rel1 - rel0));
    const v = x0 + (x1 - x0) * r;
    if (Number.isNaN(v) || v <= 0) return 0;
    if (v >= 255) return 255;
    return slideRoundAway(v);
  }
}

// MARK: - Carrier & Chart

export interface SlideCarrier {
  startMs: number;
  startPos: number;
  rate: number;
}

export class SlideChart {
  readonly title: string;
  readonly offsetMs: number;
  readonly timing: SlideTimingRec[];
  readonly notes: SlideNote[];
  readonly carriers: SlideCarrier[];
  readonly baseRate: number;
  readonly lengthMs: number;
  readonly hasNonMonotonePStart: boolean;

  static create(raw: SlideRawChart): SlideChart | null {
    if (raw.times.length === 0) return null;
    return new SlideChart(raw);
  }

  private constructor(raw: SlideRawChart) {
    // Timing chain
    const parsed: { rec: SlideTimingRec; order: number }[] = [];
    let prevRate = 0;
    for (let i = 0; i < raw.times.length; i++) {
      const t = raw.times[i];
      if (t.bpm > 1e-6) prevRate = 60000.0 / t.bpm;
      parsed.push({
        rec: {
          beat: t.beat,
          value: slideBeatValue(t.beat),
          ms: 0,
          delay: t.delay ?? 0,
          rate: prevRate,
        },
        order: i,
      });
    }
    parsed.sort((a, b) => {
      if (slideBeatLexLess(a.rec.beat, b.rec.beat)) return -1;
      if (slideBeatLexLess(b.rec.beat, a.rec.beat)) return 1;
      return a.order - b.order;
    });
    const recs = parsed.map((p) => p.rec);
    recs[0].ms = recs[0].value * recs[0].rate;
    for (let i = 1; i < recs.length; i++) {
      const p = recs[i - 1];
      recs[i].ms = recs[i].delay + p.ms + p.rate * (recs[i].value - p.value);
    }
    this.timing = recs;
    this.title = raw.title;
    this.offsetMs = raw.offsetMs;

    const recordIndex = (b: SlideBeat): number => {
      let lo = 0;
      let hi = recs.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (slideBeatLexLess(b, recs[mid].beat)) hi = mid;
        else lo = mid + 1;
      }
      return Math.max(0, lo - 1);
    };
    const beatToMs = (b: SlideBeat, val: number): number => {
      const r = recs[recordIndex(b)];
      return r.ms + r.rate * (val - r.value);
    };

    // Notes
    const pend: { raw: SlideRawNote; order: number }[] = [];
    for (let i = 0; i < raw.notes.length; i++) {
      const n = raw.notes[i];
      if (n.type !== 1) pend.push({ raw: n, order: i });
    }
    pend.sort((a, b) => {
      if (slideBeatLexLess(a.raw.beat, b.raw.beat)) return -1;
      if (slideBeatLexLess(b.raw.beat, a.raw.beat)) return 1;
      return a.order - b.order;
    });

    const list: SlideNote[] = [];
    let maxEnd = 0;
    for (const p of pend) {
      const n = p.raw;
      const bVal = slideBeatValue(n.beat);
      const startMs = slideTrunc(beatToMs(n.beat, bVal));
      if (n.segs.length === 0) {
        const f = n.type === 4 ? FLAG_TYPE4 : FLAG_NORMAL;
        const sn = new SlideNote(f, n.x, n.w, startMs, startMs, [], []);
        list.push(sn);
        if (startMs > maxEnd) maxEnd = startMs;
      } else {
        const rel: number[] = [];
        const xs: number[] = [];
        for (const s of n.segs) {
          const sum = bVal + slideBeatValue(s.beat);
          let bar = slideRoundAway(sum);
          const frac = sum - bar;
          let cell = slideRoundAway(frac * 288.0);
          if (cell < 0) {
            bar -= 1;
            cell += 288;
          }
          const qb = makeSlideBeat(bar, cell, 288);
          const absMs = beatToMs(qb, bar + Math.fround(cell / 288.0));
          rel.push(slideTrunc(absMs) - startMs);
          xs.push((s.x << 16) >> 16); // int16
        }
        const endMs = rel[rel.length - 1] + startMs;
        const sn = new SlideNote(FLAG_SLIDE, n.x, n.w, startMs, endMs, rel, xs);
        list.push(sn);
        if (endMs > maxEnd) maxEnd = endMs;
      }
    }
    for (let i = 0; i < list.length; i++) list[i].index = i;
    this.notes = list;
    this.lengthMs = maxEnd;

    // Base rate A (33.3% percentile weighted by duration)
    let a = recs[0].rate;
    if (list.length > 0) {
      const lo = list[0].startMs;
      const hi = list[list.length - 1].endMs;
      const pairs: { rate: number; len: number; order: number }[] = [];
      let total = 0;
      for (let i = 0; i < recs.length; i++) {
        const s = Math.min(Math.max(recs[i].ms, lo), hi);
        const e = Math.min(Math.max(i + 1 < recs.length ? recs[i + 1].ms : hi, lo), hi);
        const len = Math.max(0, e - s);
        pairs.push({ rate: recs[i].rate, len, order: i });
        total += len;
      }
      pairs.sort((x, y) => (x.rate !== y.rate ? x.rate - y.rate : x.order - y.order));
      const thr = 0.33299999999999996 * total;
      let cum = 0;
      a = pairs[pairs.length - 1].rate;
      for (const pair of pairs) {
        cum += pair.len;
        if (cum > thr) {
          a = pair.rate;
          break;
        }
      }
    }
    this.baseRate = a;

    // TimeCarrier list
    interface Fx {
      ms: number;
      scroll?: number;
      jump?: number;
    }
    const fxList: { fx: Fx; beat: SlideBeat; order: number }[] = [];
    let lastBeat: SlideBeat | null = null;
    for (let i = 0; i < raw.effects.length; i++) {
      const e = raw.effects[i];
      if (e.scroll === undefined && e.jump === undefined) continue;
      const ms = beatToMs(e.beat, slideBeatValue(e.beat));
      if (lastBeat && slideBeatEquals(lastBeat, e.beat) && fxList.length > 0) {
        const f = fxList[fxList.length - 1].fx;
        if (e.scroll !== undefined) f.scroll = e.scroll;
        if (e.jump !== undefined) f.jump = e.jump;
      } else {
        fxList.push({ fx: { ms, scroll: e.scroll, jump: e.jump }, beat: e.beat, order: i });
      }
      lastBeat = e.beat;
    }
    fxList.sort((x, y) => (x.fx.ms !== y.fx.ms ? x.fx.ms - y.fx.ms : x.order - y.order));
    const fx = fxList.map((item) => item.fx);

    const rateFor = (scrollVal: number, timingRate: number): number =>
      timingRate > 0 ? Math.fround((scrollVal * a) / timingRate) : 0;

    const out: SlideCarrier[] = [];
    const t0 = recs[0];
    let scroll = 1.0;
    let curTiming = t0;
    const r0 = rateFor(scroll, t0.rate);
    let cur: SlideCarrier = { startMs: t0.ms, startPos: t0.ms * r0, rate: r0 };
    let ei = 0;
    let ti = 1;

    const effectStep = (e: Fx) => {
      const pos = cur.startPos + cur.rate * (e.ms - cur.startMs);
      if (e.scroll !== undefined) scroll = e.scroll;
      const r = rateFor(scroll, curTiming.rate);
      let sp = pos;
      if (e.jump !== undefined) sp += r * e.jump;
      cur = { startMs: e.ms, startPos: sp, rate: r };
      out.push(cur);
    };
    const timingStep = (t: SlideTimingRec) => {
      const pos = cur.startPos + cur.rate * (t.ms - cur.startMs);
      curTiming = t;
      const r = rateFor(scroll, t.rate);
      cur = { startMs: t.ms, startPos: pos, rate: r };
      out.push(cur);
    };

    let preEffects = false;
    while (ei < fx.length && fx[ei].ms < t0.ms) {
      effectStep(fx[ei]);
      ei += 1;
      preEffects = true;
    }
    if (preEffects) timingStep(t0);
    else out.push(cur);

    while (ti < recs.length || ei < fx.length) {
      if (ti < recs.length && (ei >= fx.length || recs[ti].ms <= fx[ei].ms)) {
        timingStep(recs[ti]);
        ti += 1;
      } else {
        effectStep(fx[ei]);
        ei += 1;
      }
    }

    this.carriers = out
      .map((c, idx) => ({ c, idx }))
      .sort((x, y) => (x.c.startMs !== y.c.startMs ? x.c.startMs - y.c.startMs : x.idx - y.idx))
      .map((x) => x.c);

    // Precompute P_start / P_end / segP
    const basePlaneScale = 1080.0 / 632.5;
    let nonMonoPStart = false;
    let prevPStart = -Infinity;
    for (const n of this.notes) {
      n.pStart = this.pStatic(n.startMs);
      if (n.pStart < prevPStart - 1e-6) nonMonoPStart = true;
      prevPStart = n.pStart;
      n.pEnd = this.pStatic(n.endMs);
      let prev = n.pStart;
      const ps: number[] = [];
      const cum32: number[] = [];
      let maxAbs32 = 0;
      let mono = true;
      let prefixMax = -2147483648;
      const judged: boolean[] = [];
      let decor = false;
      for (let idx = 0; idx < n.segRel.length; idx++) {
        const r = n.segRel[idx];
        const p = this.pStatic(n.startMs + r);
        ps.push(p);
        const l32 = Math.fround((p - n.pStart) * basePlaneScale);
        cum32.push(l32);
        const a32 = Math.abs(l32);
        if (a32 > maxAbs32) maxAbs32 = a32;
        if (p < prev) mono = false;
        const onPath = idx === 0 || r > prefixMax;
        judged.push(onPath);
        if (!onPath && Math.abs(p - prev) > 1e-9) decor = true;
        if (r > prefixMax) prefixMax = r;
        prev = p;
      }
      n.segP = ps;
      n.segCumLen32 = cum32;
      n.maxAbsCumLen32 = maxAbs32;
      n.pMonotone = mono;
      n.judgedSeg = judged;
      n.hasDecor = decor;
    }
    this.hasNonMonotonePStart = nonMonoPStart;
  }

  pStatic(t: number): number {
    const key = t + 1.0;
    const c = this.carriers[this.carrierIndex((s) => s <= key)];
    return c.startPos + c.rate * (t - c.startMs);
  }

  pNow(t: number): number {
    const c = this.carriers[this.carrierIndex((s) => s <= t)];
    return c.startPos + c.rate * (t - c.startMs);
  }

  private carrierIndex(ok: (startMs: number) => boolean): number {
    let lo = 0;
    let hi = this.carriers.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ok(this.carriers[mid].startMs)) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  }
}

// MARK: - Score

export const NO_CODE = 0x40000000;
const LEVEL_PERCENT = [78, 85, 100, 110, 120] as const;

export class SlideScore {
  level: number;
  total = 0;
  combo = 0;
  maxCombo = 0;
  gaugeA = 100;
  gaugeB = 1.0;
  n2 = 0;
  n4 = 0;
  n8 = 0;
  n1 = 0;

  constructor(level = 2) {
    this.level = Math.min(Math.max(level, 0), 4);
  }

  get judgedCount(): number {
    return this.n2 + this.n4 + this.n8 + this.n1;
  }

  get accPercent(): number {
    const den = 1000 * this.judgedCount;
    if (den === 0) return 0;
    const num = 1000 * this.n2 + 750 * this.n4 + 400 * this.n8;
    return Math.fround((num * 100.0) / den);
  }

  get rank(): number {
    const t = this.judgedCount;
    if (t === 0) return 0;
    if (this.n2 === t) return 1;
    const a = this.accPercent;
    if (a > 95.0 && this.n1 === 0) return 2;
    if (a > 90.0) return 3;
    if (a > 80.0) return 4;
    if (a > 70.0) return 5;
    return 0;
  }

  static isGradedHead(code: number): boolean {
    return (code & 0xf) !== 0 && code < 0x100;
  }

  private static gradeOf(code: number): number {
    if ((code & 2) !== 0) return 2;
    if ((code & 4) !== 0) return 4;
    if ((code & 8) !== 0) return 8;
    return 1;
  }

  apply(code: number): void {
    if (code === NO_CODE) return;
    if (SlideScore.isGradedHead(code)) {
      const grade = SlideScore.gradeOf(code);
      const dA = grade === 2 ? 1 : grade === 4 ? -2 : grade === 8 ? -8 : -32;
      const a2 = Math.min(Math.max(this.gaugeA + dA, 0), 100);
      this.gaugeA = a2;
      const amount = grade === 2 ? 1000 : grade === 4 ? 750 : grade === 8 ? 400 : 0;
      const mul = LEVEL_PERCENT[Math.min(Math.max(this.level, 0), 4)];
      this.total += Math.floor((amount * mul * (a2 + 100)) / 10000);
      const k = this.level + 1;
      const dB = grade === 2 ? 0.012 : grade === 4 ? 0.004 : grade === 8 ? -0.02 * k : -0.05 * k;
      this.gaugeB = Math.min(Math.max(this.gaugeB + dB, 0), 1);
      if (grade === 1) this.combo = 0;
      else this.combo += 1;
      if (grade === 2) this.n2 += 1;
      else if (grade === 4) this.n4 += 1;
      else if (grade === 8) this.n8 += 1;
      else this.n1 += 1;
    } else if (code === 0x400) {
      this.total += 200;
      this.combo += 1;
    } else if (code === 0x40000) {
      this.gaugeA = Math.min(Math.max(this.gaugeA - 32, 0), 100);
      this.combo = 0;
    } else if (code === 0x400000) {
      this.total += 100;
      this.combo += 1;
      this.gaugeB = Math.min(Math.max(this.gaugeB + 0.001, 0), 1);
    }
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
  }
}

// MARK: - Judge Engine

export type SlideJudgeKind = 'head' | 'tick' | 'releasePenalty' | 'wipe';

export interface SlideJudgeEvent {
  kind: SlideJudgeKind;
  grade: number; // head: 2 / 4 / 8 / 1
  early: boolean;
  note: SlideNote;
  x: number;
  now: number;
}

const LEVEL_OFFSET = [20, 10, 0, -8, -16] as const;

export class SlideEngine {
  readonly chart: SlideChart;
  readonly notes: SlideNote[];
  score: SlideScore;
  head = 0;
  private activeSlides: SlideNote[] = [];
  mirror = false;
  private _autoPlay = false;

  private readonly slots = new Int32Array(10).fill(-1);
  private readonly idToSlot = new Map<number, number>();
  activeTouches = 0;
  areaWidth = 1;
  fieldWidth = 1;

  onJudge?: (ev: SlideJudgeEvent) => void;
  onHitSound?: (note: SlideNote) => void;

  constructor(chart: SlideChart, level = 2, startAtMs: number | null = null) {
    this.chart = chart;
    this.notes = chart.notes;
    this.score = new SlideScore(level);
    this.reset(startAtMs);
  }

  get autoPlay(): boolean {
    return this._autoPlay;
  }
  get level(): number {
    return this.score.level;
  }
  get windowOffset(): number {
    return LEVEL_OFFSET[Math.min(Math.max(this.score.level, 0), 4)];
  }

  reset(startAtMs: number | null = null): void {
    this.score = new SlideScore(this.score.level);
    this.head = 0;
    this.slots.fill(-1);
    this.idToSlot.clear();
    this.activeTouches = 0;
    for (const n of this.notes) {
      n.resetState();
      if (startAtMs !== null) {
        if (n.isSlide) {
          if (n.endMs <= startAtMs) {
            n.state = 0x9;
            n.skipped = true;
          } else if (n.startMs < startAtMs) {
            n.state = 0x1;
            n.skipped = false;
            n.cutP = this.chart.pNow(startAtMs);
            this.activeSlides.push(n);
          }
        } else if (n.startMs < startAtMs) {
          n.state = 0x1;
          n.skipped = true;
        }
      }
    }
    while (
      this.head < this.notes.length &&
      (this.notes[this.head].skipped ||
        (this.notes[this.head].isSlide && (this.notes[this.head].state & 1) !== 0))
    ) {
      this.head += 1;
    }
  }

  setLevel(k: number): void {
    this.score.level = Math.min(Math.max(k, 0), 4);
  }

  setAutoPlay(enabled: boolean): void {
    if (this._autoPlay === enabled) return;
    this._autoPlay = enabled;
    this.releaseAllTouches();
  }

  isTouchCovering(n: SlideNote): boolean {
    const target = this.displayX(n.x);
    const [, fx] = this.nearest(target);
    return fx >= 0 && Math.abs(fx - target) < n.threshold;
  }

  private now32(now: number): number {
    return slideTrunc(now);
  }

  touchBegan(id: number, x: number, now: number, runFollow = true): void {
    if (this._autoPlay) return;
    const slot = this.allocateSlot(id);
    if (slot === null) return;
    this.onTouch(slot, x, 0, now, runFollow);
  }

  touchMoved(id: number, x: number, now: number, runFollow = true): void {
    if (this._autoPlay) return;
    const slot = this.idToSlot.get(id);
    if (slot === undefined) return;
    this.onTouch(slot, x, 1, now, runFollow);
  }

  touchEnded(id: number, x: number, now: number, runFollow = true): void {
    if (this._autoPlay) return;
    const slot = this.idToSlot.get(id);
    if (slot === undefined) return;
    this.idToSlot.delete(id);
    this.onTouch(slot, x, 2, now, runFollow);
  }

  releaseAllTouches(): void {
    this.slots.fill(-1);
    this.idToSlot.clear();
    this.activeTouches = 0;
    for (let i = 0; i < this.activeSlides.length; i++) {
      if (this.activeSlides[i].slot >= 0) this.activeSlides[i].slot = -1;
    }
    for (let i = this.head; i < this.notes.length; i++) {
      if (this.notes[i].slot >= 0) this.notes[i].slot = -1;
    }
  }

  private allocateSlot(id: number): number | null {
    const existing = this.idToSlot.get(id);
    if (existing !== undefined) return existing;
    let usedMask = 0;
    for (const s of this.idToSlot.values()) {
      usedMask |= 1 << s;
    }
    for (let i = 0; i < this.slots.length; i++) {
      if ((usedMask & (1 << i)) === 0) {
        this.idToSlot.set(id, i);
        return i;
      }
    }
    return null;
  }

  private onTouch(slot: number, x: number, phase: number, now: number, runFollow: boolean): void {
    if (this._autoPlay) return;
    const xf = x - (this.areaWidth - this.fieldWidth) * 0.5;
    if (xf < 0 || xf > this.fieldWidth) return;
    const val = slideRoundAway((xf * 255.0) / this.fieldWidth) & 0xff;
    if (phase === 2 || phase === 3) {
      if (this.slots[slot] !== -1) this.activeTouches -= 1;
      this.slots[slot] = -1;
    } else {
      if (this.slots[slot] === -1) this.activeTouches += 1;
      this.slots[slot] = val;
      if (phase === 0) this.headRegister(val, now);
    }
    if (runFollow) this.follow(now);
  }

  private headRegister(touchX: number, now: number): void {
    const nowI = this.now32(now);
    for (let a = 0; a < this.activeSlides.length; a++) {
      const n = this.activeSlides[a];
      if ((n.flags & 0x401) !== 0 && (n.state & 1) !== 0) continue;
      if ((n.state & 8) !== 0) continue;
      const target = this.displayX(n.trajectoryX(nowI));
      if (Math.abs(touchX - target) < n.threshold) {
        const code = this.judgeHead(n, nowI);
        this.emit(code, n, now);
        let foundSlot = -1;
        for (let s = 0; s < this.slots.length; s++) {
          if (this.slots[s] === touchX) {
            foundSlot = s;
            break;
          }
        }
        n.slot = foundSlot;
        return;
      }
    }
    let i = this.head;
    while (i < this.notes.length) {
      const n = this.notes[i++];
      if (n.startMs > now + 170.0) break;
      if ((n.flags & 0x401) !== 0 && (n.state & 1) !== 0) continue;
      if (n.isType4 && n.startMs > now + 45.0) continue;
      if (n.isSlide && (n.state & 8) !== 0) continue;
      const target = this.displayX(n.isSlide ? n.trajectoryX(nowI) : n.x);
      if (Math.abs(touchX - target) < n.threshold) {
        const code = this.judgeHead(n, nowI);
        this.emit(code, n, now);
        if (n.isSlide) {
          let foundSlot = -1;
          for (let s = 0; s < this.slots.length; s++) {
            if (this.slots[s] === touchX) {
              foundSlot = s;
              break;
            }
          }
          n.slot = foundSlot;
        }
        return;
      }
    }
  }

  follow(now: number): void {
    if (this._autoPlay) return;
    const nowI = this.now32(now);
    let active = 0;
    for (let a = 0; a < this.activeSlides.length && active < 2; a++) {
      const n = this.activeSlides[a];
      if (now + 50.0 < n.endMs) active += 1;
    }
    let j = this.head;
    while (j < this.notes.length && active < 2) {
      const n = this.notes[j++];
      if (n.startMs > now + 50.0) break;
      if (n.isSlide && now + 50.0 < n.endMs) active += 1;
    }
    const processSlide = (n: SlideNote) => {
      if ((n.flags & 0x1) !== 0 || (n.state & 8) !== 0) return;
      if (n.endMs < now && (n.state & 4) !== 0) {
        this.emit(this.judgeRelease(n, nowI), n, now);
        return;
      }
      const tx = this.displayX(n.trajectoryX(nowI));
      let foundX = -1;
      if (active < 2 && (n.state & 4) !== 0 && n.slot >= 0 && this.slots[n.slot] !== -1) {
        foundX = this.slots[n.slot];
      } else {
        const [s, fx] = this.nearest(tx);
        n.slot = s;
        foundX = fx;
      }
      const sample = foundX < 0 ? 10000 - tx : foundX - tx;
      const mean = Math.abs(n.pushSample(sample));
      if (mean > n.threshold) {
        if ((n.state & 4) !== 0) this.emit(this.judgeRelease(n, nowI), n, now);
        n.resetSamples();
        return;
      }
      this.emit(this.judgeTick(n, nowI), n, now);
    };
    for (let a = 0; a < this.activeSlides.length; a++) {
      processSlide(this.activeSlides[a]);
    }
    let i = this.head;
    while (i < this.notes.length) {
      const n = this.notes[i++];
      if (n.startMs > now) break;
      if ((n.flags & 0x1) !== 0) continue;
      if (n.isSlide) {
        processSlide(n);
      } else if (n.isType4 && (n.state & 1) === 0) {
        if (nowI >= n.startMs) {
          const [, fx] = this.nearest(this.displayX(n.x));
          const err = fx < 0 ? 10000 : Math.abs(fx - this.displayX(n.x));
          if (err < n.threshold) this.emit(this.judgeHead(n, nowI), n, now);
        }
      }
    }
  }

  private nearest(tx: number): [number, number] {
    let bestSlot = -1;
    let bestX = -1;
    let bestD = Infinity;
    for (let i = 0; i < this.slots.length; i++) {
      const v = this.slots[i];
      if (v === -1) continue;
      const d = Math.abs(v - tx);
      if (d < bestD) {
        bestD = d;
        bestSlot = i;
        bestX = v;
      }
    }
    return [bestSlot, bestX];
  }

  displayX(x: number): number {
    return this.mirror ? 255 - x : x;
  }

  private judgeHead(n: SlideNote, now: number): number {
    if (n.isSlide && (n.state & 9) === 1) {
      n.nextTick = now + 100;
      n.state |= 4;
      return NO_CODE;
    }
    if (n.isType4) {
      if (n.startMs <= now) {
        n.state |= 1;
        return 0x400000;
      }
      return NO_CODE;
    }
    const L = this.windowOffset;
    const dt = n.startMs - now;
    if (dt > L + 170) return NO_CODE;
    const a = Math.abs(dt);
    const grade = a <= L + 45 ? 2 : a <= L + 85 ? 4 : a <= L + 130 ? 8 : 1;
    const code = grade | (dt >= 1 ? 0x40 : 0x20);
    if (n.isSlide) {
      n.state |= 5;
      if (grade !== 1) n.nextTick = Math.max(now, n.startMs) + 100;
    } else {
      n.state |= 1;
    }
    return code;
  }

  private judgeTick(n: SlideNote, now: number): number {
    if (!n.isSlide) return NO_CODE;
    if ((n.state & 1) === 0) n.state |= 1;
    if ((n.state & 8) !== 0) return NO_CODE;
    const ended = n.endMs <= now;
    const wasHolding = (n.state & 4) !== 0;
    if (ended) n.state = (n.state & ~4) | 8;
    let nt: number;
    if (!wasHolding) {
      if (!ended) n.state |= 4;
      nt = Math.max(n.startMs, now) + 100;
      n.nextTick = nt;
    } else {
      nt = n.nextTick;
    }
    if (nt <= now) {
      n.nextTick = n.endMs < nt + 100 ? 2147483647 : nt + 100;
      return 0x400;
    }
    return NO_CODE;
  }

  private judgeRelease(n: SlideNote, now: number): number {
    if (n.isSlide && (n.state & 9) === 1) {
      n.state &= ~4;
      n.nextTick = 2147483647;
      if (now >= n.endMs - 130) {
        n.state |= 8;
        return NO_CODE;
      }
      return 0x40000;
    }
    return NO_CODE;
  }

  private emit(code: number, n: SlideNote, now: number): void {
    if (code === NO_CODE) return;
    this.score.apply(code);
    if ((SlideScore.isGradedHead(code) && (code & 1) === 0) || code === 0x400000) {
      n.hit = true;
    }
    const early = (code & 0x40) !== 0;
    let ev: SlideJudgeEvent | null = null;
    if (SlideScore.isGradedHead(code)) {
      const g = (code & 2) !== 0 ? 2 : (code & 4) !== 0 ? 4 : (code & 8) !== 0 ? 8 : 1;
      ev = { kind: 'head', grade: g, early, note: n, x: this.displayX(n.x), now };
      if (g !== 1) this.onHitSound?.(n);
    } else if (code === 0x400000) {
      ev = { kind: 'wipe', grade: 0, early: false, note: n, x: this.displayX(n.x), now };
      this.onHitSound?.(n);
    } else if (code === 0x400) {
      ev = { kind: 'tick', grade: 0, early: false, note: n, x: this.displayX(n.trajectoryX(this.now32(now))), now };
    } else if (code === 0x40000) {
      ev = {
        kind: 'releasePenalty',
        grade: 0,
        early: true,
        note: n,
        x: this.displayX(n.trajectoryX(this.now32(now))),
        now,
      };
    }
    if (ev) this.onJudge?.(ev);
  }

  update(now: number): void {
    if (this._autoPlay) {
      this.updateAutoPlay(now);
    } else {
      let i = this.head;
      while (i < this.notes.length) {
        const n = this.notes[i];
        if (!(n.startMs < now - 170.0)) break;
        i += 1;
        if ((n.state & 1) === 0) {
          n.state |= 1;
          if (!n.isType4) {
            this.score.apply(0x21);
            this.onJudge?.({ kind: 'head', grade: 1, early: false, note: n, x: this.displayX(n.x), now });
          }
        }
      }
      this.follow(now);
    }
    for (let a = this.activeSlides.length - 1; a >= 0; a--) {
      const s = this.activeSlides[a];
      if ((s.state & 8) !== 0 || (s.endMs < now && (s.state & 4) === 0)) {
        this.activeSlides.splice(a, 1);
      }
    }
    while (this.head < this.notes.length) {
      const n = this.notes[this.head];
      if ((n.state & 1) !== 0) {
        if (n.isSlide && (n.state & 8) === 0 && (n.endMs >= now || (n.state & 4) !== 0)) {
          this.activeSlides.push(n);
        }
        this.head += 1;
      } else {
        break;
      }
    }
  }

  private updateAutoPlay(now: number): void {
    const nowI = this.now32(now);
    const stepAutoSlide = (n: SlideNote) => {
      if ((n.state & 8) !== 0) return;
      if ((n.state & 1) === 0) {
        this.emit(this.judgeHead(n, n.startMs), n, n.startMs);
      }
      while ((n.state & 8) === 0) {
        const tickNow = (n.state & 4) !== 0 ? Math.min(nowI, n.nextTick) : nowI;
        const code = this.judgeTick(n, tickNow);
        this.emit(code, n, tickNow);
        if (code === NO_CODE) break;
      }
      if ((n.state & 8) === 0 && n.endMs <= nowI) {
        this.emit(this.judgeTick(n, nowI), n, now);
      }
    };
    for (let a = 0; a < this.activeSlides.length; a++) {
      stepAutoSlide(this.activeSlides[a]);
    }
    let i = this.head;
    while (i < this.notes.length) {
      const n = this.notes[i];
      if (n.startMs > nowI) break;
      i += 1;
      if (n.isSlide) {
        stepAutoSlide(n);
      } else if ((n.state & 1) === 0) {
        this.emit(this.judgeHead(n, n.startMs), n, n.startMs);
      }
    }
  }

  isFinished(now: number): boolean {
    return now >= this.chart.lengthMs + 1000;
  }

  get touchXs(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i] !== -1) out.push(this.slots[i]);
    }
    return out;
  }
}
