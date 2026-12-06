// Lightweight ?debug=1 performance profiler & A/B isolation flags for iPadOS Safari TestPlay diagnosis.
// When ?debug=1 is not present in the URL, none of these hooks run (zero overhead).

export type TestPlayInputMode = 'pointer' | 'touch-pd' | 'canvas-only' | 'no-move-raf';

export interface TestPlayDebugFlags {
  skipPointerJs: boolean;
  cleanBgListeners: boolean;
  inputMode: TestPlayInputMode;
  noHitLight: boolean;
  noTouchFx: boolean;
  noAudioOnTouch: boolean;
  noContainStrict: boolean;
  noWebGLDraw: boolean;
}

export const DEFAULT_DEBUG_FLAGS: TestPlayDebugFlags = {
  skipPointerJs: false,
  cleanBgListeners: false,
  inputMode: 'pointer',
  noHitLight: false,
  noTouchFx: false,
  noAudioOnTouch: false,
  noContainStrict: false,
  noWebGLDraw: false,
};

export interface FramePerfSample {
  engMs: number;
  geoMs: number;
  glMs: number;
  fxCount: number;
  solidVerts: number;
  texVerts: number;
}

export interface TestPlayDebugMeta {
  backend: 'main-webgl2' | 'worker-webgl2';
  cssW: number;
  cssH: number;
  pixelW: number;
  pixelH: number;
  dpr: number;
  autoPlay: boolean;
  hitSound: boolean;
  touchEffect: boolean;
  renderScale: number;
}

let cachedDebugEnabled: boolean | null = null;

export function isTestPlayDebugEnabled(): boolean {
  if (cachedDebugEnabled !== null) return cachedDebugEnabled;
  if (typeof window === 'undefined') {
    cachedDebugEnabled = false;
    return false;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const v = params.get('debug');
    cachedDebugEnabled = v === '1' || v === 'true';
  } catch {
    cachedDebugEnabled = false;
  }
  return cachedDebugEnabled;
}

// Lightweight pub/sub for EditorView background-listener cleanup toggle (active only in ?debug=1)
let globalCleanBgListeners = false;
const cleanBgSubscribers = new Set<() => void>();

export function getDebugCleanBgListeners(): boolean {
  return globalCleanBgListeners;
}

export function setDebugCleanBgListeners(enabled: boolean): void {
  if (globalCleanBgListeners === enabled) return;
  globalCleanBgListeners = enabled;
  for (const fn of cleanBgSubscribers) fn();
}

export function subscribeDebugCleanBgListeners(fn: () => void): () => void {
  cleanBgSubscribers.add(fn);
  return () => {
    cleanBgSubscribers.delete(fn);
  };
}

interface StatBucket {
  frames: number;
  rafSamples: number[];
  rafHead: number;
  rafSum: number;
  rafMax: number;
  jsSum: number;
  jsMax: number;
  engMax: number;
  geoMax: number;
  glMax: number;
  fxMax: number;
  solidVertsMax: number;
  texVertsMax: number;
  ptrDown: number;
  ptrMove: number;
  ptrUp: number;
  ptrJsSum: number;
  ptrJsMax: number;
  ptrJsCount: number;
  inLagSum: number;
  inLagMax: number;
  inLagCount: number;
  firstFrameMs: number;
  lastFrameMs: number;
}

const MAX_RING = 240;

function createBucket(): StatBucket {
  return {
    frames: 0,
    rafSamples: [],
    rafHead: 0,
    rafSum: 0,
    rafMax: 0,
    jsSum: 0,
    jsMax: 0,
    engMax: 0,
    geoMax: 0,
    glMax: 0,
    fxMax: 0,
    solidVertsMax: 0,
    texVertsMax: 0,
    ptrDown: 0,
    ptrMove: 0,
    ptrUp: 0,
    ptrJsSum: 0,
    ptrJsMax: 0,
    ptrJsCount: 0,
    inLagSum: 0,
    inLagMax: 0,
    inLagCount: 0,
    firstFrameMs: 0,
    lastFrameMs: 0,
  };
}

function resetBucket(b: StatBucket): void {
  b.frames = 0;
  b.rafSamples.length = 0;
  b.rafHead = 0;
  b.rafSum = 0;
  b.rafMax = 0;
  b.jsSum = 0;
  b.jsMax = 0;
  b.engMax = 0;
  b.geoMax = 0;
  b.glMax = 0;
  b.fxMax = 0;
  b.solidVertsMax = 0;
  b.texVertsMax = 0;
  b.ptrDown = 0;
  b.ptrMove = 0;
  b.ptrUp = 0;
  b.ptrJsSum = 0;
  b.ptrJsMax = 0;
  b.ptrJsCount = 0;
  b.inLagSum = 0;
  b.inLagMax = 0;
  b.inLagCount = 0;
  b.firstFrameMs = 0;
  b.lastFrameMs = 0;
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[idx];
}

function fmt1(v: number): string {
  return Number.isFinite(v) ? v.toFixed(1) : '0.0';
}

function summarizeBucket(b: StatBucket): string {
  if (b.frames === 0) return 'frames=0';
  const rafAvg = b.rafSum / b.frames;
  const fps = rafAvg > 0.001 ? 1000 / rafAvg : 0;
  const rafP95 = percentile(b.rafSamples, 0.95);
  const jsAvg = b.jsSum / b.frames;
  const durSec = Math.max(0.001, (b.lastFrameMs - b.firstFrameMs) / 1000);
  const ptrTotal = b.ptrDown + b.ptrMove + b.ptrUp;
  const ptrRate = ptrTotal / durSec;
  const ptrJsAvg = b.ptrJsCount > 0 ? b.ptrJsSum / b.ptrJsCount : 0;
  const inLagAvg = b.inLagCount > 0 ? b.inLagSum / b.inLagCount : 0;
  return [
    `frames=${b.frames}`,
    `fps=${fmt1(fps)}`,
    `rAF(avg/p95/max)=${fmt1(rafAvg)}/${fmt1(rafP95)}/${fmt1(b.rafMax)}ms`,
    `JS(avg/max)=${fmt1(jsAvg)}/${fmt1(b.jsMax)}ms`,
    `subMax(eng/geo/gl)=${fmt1(b.engMax)}/${fmt1(b.geoMax)}/${fmt1(b.glMax)}ms`,
    `ptr=${ptrTotal}(d${b.ptrDown}/m${b.ptrMove}/u${b.ptrUp}, ${fmt1(ptrRate)}/s)`,
    `ptrJS(avg/max)=${fmt1(ptrJsAvg)}/${fmt1(b.ptrJsMax)}ms`,
    `inLag(avg/max)=${fmt1(inLagAvg)}/${fmt1(b.inLagMax)}ms`,
    `fxMax=${b.fxMax} vMax(S/T)=${b.solidVertsMax}/${b.texVertsMax}`,
  ].join(' | ');
}

function formatActiveFlags(flags: TestPlayDebugFlags): string {
  const on: string[] = [`input=${flags.inputMode}`];
  if (flags.skipPointerJs) on.push('skipPointerJs');
  if (flags.cleanBgListeners) on.push('cleanBgListeners');
  if (flags.noHitLight) on.push('noHitLight');
  if (flags.noTouchFx) on.push('noTouchFx');
  if (flags.noAudioOnTouch) on.push('noAudioOnTouch');
  if (flags.noContainStrict) on.push('noContainStrict');
  if (flags.noWebGLDraw) on.push('noWebGLDraw');
  return on.join(', ');
}

export interface DebugSnapshot {
  readonly label: string;
  readonly flags: string;
  readonly idle: string;
  readonly touch: string;
}

export class TestPlayProfiler {
  private readonly idle = createBucket();
  private readonly touch = createBucket();
  private readonly recentRaf: number[] = [];
  private recentRafHead = 0;
  private recentJsSum = 0;
  private recentJsCount = 0;
  private recentPtrEvents = 0;
  private recentPtrWindowStart = 0;
  private recentInLagMax = 0;
  private lastTouchState = false;
  rawTouchStarts = 0;
  rawTouchMoves = 0;
  rawPointerDowns = 0;
  rawPointerMoves = 0;
  readonly snapshots: DebugSnapshot[] = [];

  get touchFrames(): number {
    return this.touch.frames;
  }

  get idleFrames(): number {
    return this.idle.frames;
  }

  reset(): void {
    resetBucket(this.idle);
    resetBucket(this.touch);
    this.recentRaf.length = 0;
    this.recentRafHead = 0;
    this.recentJsSum = 0;
    this.recentJsCount = 0;
    this.recentPtrEvents = 0;
    this.recentPtrWindowStart = 0;
    this.recentInLagMax = 0;
    this.rawTouchStarts = 0;
    this.rawTouchMoves = 0;
    this.rawPointerDowns = 0;
    this.rawPointerMoves = 0;
  }

  onPointerEvent(kind: 'down' | 'move' | 'up', handlerMs: number, inputLagMs: number, nowPerfMs: number): void {
    const b = this.touch;
    if (kind === 'down') b.ptrDown += 1;
    else if (kind === 'move') b.ptrMove += 1;
    else b.ptrUp += 1;

    b.ptrJsSum += handlerMs;
    b.ptrJsCount += 1;
    if (handlerMs > b.ptrJsMax) b.ptrJsMax = handlerMs;

    if (Number.isFinite(inputLagMs) && inputLagMs >= 0 && inputLagMs < 10_000) {
      b.inLagSum += inputLagMs;
      b.inLagCount += 1;
      if (inputLagMs > b.inLagMax) b.inLagMax = inputLagMs;
      if (inputLagMs > this.recentInLagMax) this.recentInLagMax = inputLagMs;
    }

    if (this.recentPtrWindowStart === 0) {
      this.recentPtrWindowStart = nowPerfMs;
    }
    this.recentPtrEvents += 1;
    const elapsed = nowPerfMs - this.recentPtrWindowStart;
    if (elapsed >= 500) {
      this.recentPtrEvents = 0;
      this.recentPtrWindowStart = nowPerfMs;
    }
  }

  onFrame(
    nowPerfMs: number,
    rafDeltaMs: number,
    jsMs: number,
    activeTouches: number,
    lastTouchPerfMs: number,
    sample: FramePerfSample
  ): void {
    // Ignore huge outliers from pause/resume/tab switch
    if (rafDeltaMs <= 0 || rafDeltaMs > 1000) return;

    if (this.recentRaf.length < 30) {
      this.recentRaf.push(rafDeltaMs);
    } else {
      this.recentRaf[this.recentRafHead] = rafDeltaMs;
      this.recentRafHead = (this.recentRafHead + 1) % 30;
    }
    this.recentJsSum += jsMs;
    this.recentJsCount += 1;

    const isTouching = activeTouches > 0 || (lastTouchPerfMs > 0 && nowPerfMs - lastTouchPerfMs < 200);
    const isIdle = activeTouches === 0 && (lastTouchPerfMs === 0 || nowPerfMs - lastTouchPerfMs > 500);
    this.lastTouchState = isTouching;

    const b = isTouching ? this.touch : isIdle ? this.idle : null;
    if (!b) return;

    if (b.frames === 0) b.firstFrameMs = nowPerfMs;
    b.lastFrameMs = nowPerfMs;
    b.frames += 1;
    b.rafSum += rafDeltaMs;
    if (rafDeltaMs > b.rafMax) b.rafMax = rafDeltaMs;
    if (b.rafSamples.length < MAX_RING) {
      b.rafSamples.push(rafDeltaMs);
    } else {
      b.rafSamples[b.rafHead] = rafDeltaMs;
      b.rafHead = (b.rafHead + 1) % MAX_RING;
    }

    b.jsSum += jsMs;
    if (jsMs > b.jsMax) b.jsMax = jsMs;
    if (sample.engMs > b.engMax) b.engMax = sample.engMs;
    if (sample.geoMs > b.geoMax) b.geoMax = sample.geoMs;
    if (sample.glMs > b.glMax) b.glMax = sample.glMs;
    if (sample.fxCount > b.fxMax) b.fxMax = sample.fxCount;
    if (sample.solidVerts > b.solidVertsMax) b.solidVertsMax = sample.solidVerts;
    if (sample.texVerts > b.texVertsMax) b.texVertsMax = sample.texVerts;
  }

  formatCompactHud(activeTouches: number, flags: TestPlayDebugFlags): string {
    let sum = 0;
    let max = 0;
    for (let i = 0; i < this.recentRaf.length; i++) {
      const v = this.recentRaf[i];
      sum += v;
      if (v > max) max = v;
    }
    const rafAvg = this.recentRaf.length > 0 ? sum / this.recentRaf.length : 0;
    const fps = rafAvg > 0.001 ? 1000 / rafAvg : 0;
    const jsAvg = this.recentJsCount > 0 ? this.recentJsSum / this.recentJsCount : 0;
    this.recentJsSum = 0;
    this.recentJsCount = 0;
    const inLag = this.recentInLagMax;
    this.recentInLagMax = 0;

    const idleFps = this.idle.frames > 0 ? 1000 / (this.idle.rafSum / this.idle.frames) : 0;
    const touchFps = this.touch.frames > 0 ? 1000 / (this.touch.rafSum / this.touch.frames) : 0;
    const stateTag = this.lastTouchState ? `タッチ中(${activeTouches}本)` : '触ってない';
    const modeTag = flags.inputMode;

    return [
      `${stateTag} ${fmt1(fps)}fps | rAF ${fmt1(rafAvg)}/${fmt1(max)}ms | JS ${fmt1(jsAvg)}ms`,
      `非タッチ:${fmt1(idleFps)}fps(${this.idle.frames}f)  タッチ:${fmt1(touchFps)}fps(${this.touch.frames}f)`,
      `生 ts:${this.rawTouchStarts} pd:${this.rawPointerDowns} lag:${fmt1(inLag)}ms [${modeTag}]`,
    ].join('\n');
  }

  saveSnapshot(label: string, flags: TestPlayDebugFlags): void {
    this.snapshots.push({
      label,
      flags: formatActiveFlags(flags),
      idle: summarizeBucket(this.idle),
      touch: summarizeBucket(this.touch),
    });
    if (this.snapshots.length > 12) {
      this.snapshots.shift();
    }
  }

  buildReport(flags: TestPlayDebugFlags, meta: TestPlayDebugMeta): string {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
    const lines = [
      '=== Editor-web TestPlay Perf Debug Report ===',
      `UA: ${ua}`,
      `Backend: ${meta.backend} | CSS: ${Math.round(meta.cssW)}x${Math.round(meta.cssH)} | Pixel: ${meta.pixelW}x${meta.pixelH} | DPR: ${fmt1(meta.dpr)} (scale=${meta.renderScale})`,
      `Game: autoPlay=${meta.autoPlay} hitSound=${meta.hitSound} touchEffect=${meta.touchEffect}`,
      `Flags: ${formatActiveFlags(flags)}`,
      `[CURRENT IDLE ] ${summarizeBucket(this.idle)}`,
      `[CURRENT TOUCH] ${summarizeBucket(this.touch)}`,
      `RawWindowEvents: touchstart=${this.rawTouchStarts} touchmove=${this.rawTouchMoves} pointerdown=${this.rawPointerDowns} pointermove=${this.rawPointerMoves}`,
    ];
    if (this.snapshots.length > 0) {
      lines.push('--- Saved Snapshots ---');
      for (let i = 0; i < this.snapshots.length; i++) {
        const s = this.snapshots[i];
        lines.push(`#${i + 1} (${s.label}) [${s.flags}]`);
        lines.push(`  IDLE : ${s.idle}`);
        lines.push(`  TOUCH: ${s.touch}`);
      }
    }
    return lines.join('\n');
  }
}
