// BPMDetectModel.swift — Core model, beat-span rational parser, BPM calculator, and localStorage persistence.
import { Beat } from './Beat';
import { TimeMap } from './ChartModel';

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

const MAX_SAFE_DENOMINATOR = 1_000_000;

export function reduceBeat(b: Beat): Beat {
  const d = Math.max(1, Math.trunc(b.d));
  const num = b.m * d + b.n;
  const m = Math.floor(num / d);
  const r = num - m * d;
  if (r === 0) return new Beat(m, 0, 1);
  const g = gcdInt(r, d);
  return new Beat(m, r / g, d / g);
}

export interface RationalBeat {
  m: number;
  n: number;
  d: number;
}

/**
 * Parser and exact rational addition helper for beat spans between two measurement markers.
 * Supports integers ("4"), decimals ("0.5", "1.25"), fractions ("1/2", "3/4", "1/3"),
 * mixed fractions ("1:1/2", "2:3/4"), and full-width Japanese digits/symbols.
 */
export const BPMBeatSpan = {
  normalize(text: string): string {
    return text
      .trim()
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 0x30))
      .replace(/／/g, '/')
      .replace(/：/g, ':')
      .replace(/[．。]/g, '.')
      .replace(/　/g, ' ');
  },

  normalizePositive(m: number, n: number, d: number): RationalBeat | null {
    if (!Number.isInteger(m) || !Number.isInteger(n) || !Number.isInteger(d)) return null;
    if (m < 0 || n < 0 || d <= 0) return null;
    const q = Math.floor(n / d);
    const r = n % d;
    const mm = m + q;
    if (mm === 0 && r === 0) return null;
    if (r === 0) return { m: mm, n: 0, d: 1 };
    const g = gcdInt(r, d);
    return { m: mm, n: r / g, d: d / g };
  },

  parseRational(text: string): RationalBeat | null {
    const s = this.normalize(text);
    if (!s) return null;

    // 1) Mixed fraction "m:n/d"
    const colon = s.indexOf(':');
    if (colon >= 0) {
      const mPart = s.slice(0, colon).trim();
      const fracPart = s.slice(colon + 1).trim();
      if (!/^\d+$/.test(mPart)) return null;
      const m = Number.parseInt(mPart, 10);
      const slash = fracPart.indexOf('/');
      if (slash < 0) return null;
      const nPart = fracPart.slice(0, slash).trim();
      const dPart = fracPart.slice(slash + 1).trim();
      if (!/^\d+$/.test(nPart) || !/^\d+$/.test(dPart)) return null;
      const n = Number.parseInt(nPart, 10);
      const d = Number.parseInt(dPart, 10);
      if (d <= 0) return null;
      return this.normalizePositive(m, n, d);
    }

    // 2) Fraction "n/d"
    const slash = s.indexOf('/');
    if (slash >= 0) {
      const nPart = s.slice(0, slash).trim();
      const dPart = s.slice(slash + 1).trim();
      if (!/^\d+$/.test(nPart) || !/^\d+$/.test(dPart)) return null;
      const n = Number.parseInt(nPart, 10);
      const d = Number.parseInt(dPart, 10);
      if (n <= 0 || d <= 0) return null;
      return this.normalizePositive(0, n, d);
    }

    // 3) Integer
    if (/^\d+$/.test(s)) {
      const intVal = Number.parseInt(s, 10);
      if (!Number.isSafeInteger(intVal) || intVal <= 0) return null;
      return { m: intVal, n: 0, d: 1 };
    }

    // 4) Decimal ("0.5", "0.25", "1.5", etc.)
    if (!/^\d+\.\d+$/.test(s)) return null;
    const dbl = Number(s);
    if (!Number.isFinite(dbl) || dbl <= 0 || dbl >= 1_000_000) return null;
    const whole = Math.floor(dbl);
    const frac = dbl - whole;
    if (frac < 1e-9) {
      return whole > 0 ? { m: whole, n: 0, d: 1 } : null;
    }
    const dot = s.indexOf('.');
    if (dot >= 0) {
      const decStr = s.slice(dot + 1);
      if (decStr.length <= 6 && /^\d+$/.test(decStr)) {
        const decInt = Number.parseInt(decStr, 10);
        const pow10 = Math.pow(10, decStr.length);
        const r = this.normalizePositive(whole, decInt, pow10);
        if (r) return r;
      }
    }
    const den = 1024;
    const num = Math.round(frac * den);
    return this.normalizePositive(whole, num, den);
  },

  parse(text: string): number | null {
    const r = this.parseRational(text);
    if (!r) return null;
    const v = r.m + r.n / r.d;
    return Number.isFinite(v) && v > 0 ? v : null;
  },

  add(spanText: string, base: Beat): Beat | null {
    const addR = this.parseRational(spanText);
    if (!addR) return null;
    const b = reduceBeat(base);
    const g = gcdInt(b.d, addR.d);
    const lcmD = (b.d / g) * addR.d;
    if (Number.isSafeInteger(lcmD) && lcmD <= MAX_SAFE_DENOMINATOR) {
      const mul1 = lcmD / b.d;
      const mul2 = lcmD / addR.d;
      const sumN = b.n * mul1 + addR.n * mul2;
      if (Number.isSafeInteger(sumN)) {
        return reduceBeat(new Beat(b.m + addR.m, sumN, lcmD));
      }
    }
    const total = b.value + addR.m + addR.n / addR.d;
    if (!Number.isFinite(total)) return null;
    const ticks = Math.round(total * 1024);
    return reduceBeat(Beat.ticks(ticks, 1024));
  },

  /**
   * Parses an anchor beat string (allows 0, integers like "32", mixed like "32:1/2", fractions like "1/2").
   */
  parseAnchorBeat(text: string): Beat | null {
    const s = this.normalize(text);
    if (!s) return null;
    if (s === '0') return Beat.zero;

    const colon = s.indexOf(':');
    if (colon >= 0) {
      const mPart = s.slice(0, colon).trim();
      const fracPart = s.slice(colon + 1).trim();
      if (!/^\d+$/.test(mPart)) return null;
      const m = Number.parseInt(mPart, 10);
      const slash = fracPart.indexOf('/');
      if (slash < 0) return null;
      const nPart = fracPart.slice(0, slash).trim();
      const dPart = fracPart.slice(slash + 1).trim();
      if (!/^\d+$/.test(nPart) || !/^\d+$/.test(dPart)) return null;
      const n = Number.parseInt(nPart, 10);
      const d = Number.parseInt(dPart, 10);
      if (d <= 0) return null;
      return reduceBeat(new Beat(m, n, d));
    }

    const slash = s.indexOf('/');
    if (slash >= 0) {
      const nPart = s.slice(0, slash).trim();
      const dPart = s.slice(slash + 1).trim();
      if (!/^\d+$/.test(nPart) || !/^\d+$/.test(dPart)) return null;
      const n = Number.parseInt(nPart, 10);
      const d = Number.parseInt(dPart, 10);
      if (d <= 0) return null;
      return reduceBeat(new Beat(0, n, d));
    }

    if (/^\d+$/.test(s)) {
      const m = Number.parseInt(s, 10);
      if (!Number.isSafeInteger(m) || m < 0) return null;
      return new Beat(m, 0, 1);
    }

    return null;
  },
};

export interface BPMDetectMarker {
  id: string;
  /** Chart time in ms (= sec * 1000). Same basis as audio playback, waveform, and SE. */
  timeMs: number;
  /** Lane horizontal center (0..255). */
  x: number;
  /** Marker visual width (1..255). */
  w: number;
  /** Beat span string from the previous marker (e.g. "4", "1/2", "3/4", "1:1/4"). Unused on the first marker. */
  beatsFromPrev: string;
}

export interface BPMDetectAnchorData {
  m: number;
  n: number;
  d: number;
}

export interface BPMDetectSegment {
  id: string;
  index: number;
  fromID: string;
  toID: string;
  fromBeat: Beat;
  toBeat: Beat;
  fromMs: number;
  toMs: number;
  spanBeats: number;
  spanText: string;
  /** Calculated BPM (`60_000 * spanBeats / (toMs - fromMs)`), or null if out of [10, 3000] / invalid. */
  bpm: number | null;
}

export interface BPMDetectComputed {
  ordered: BPMDetectMarker[];
  beatsByID: Map<string, Beat>;
  segments: BPMDetectSegment[];
}

export function previewBeatTimesForSegment(
  seg: BPMDetectSegment,
  loSec: number,
  hiSec: number,
  maxCount = 512,
  allowStride = true
): number[] {
  if (seg.bpm === null || !Number.isFinite(seg.bpm) || seg.bpm < 10 || seg.bpm > 3000) return [];
  const spb = 60.0 / seg.bpm;
  if (spb <= 1e-4) return [];
  const origin = seg.fromMs / 1000.0;
  const lo = Math.max(loSec, 0.0);
  const hi = hiSec;
  if (hi < lo) return [];

  const kStart = Math.ceil((lo - origin) / spb - 1e-9);
  const kEnd = Math.floor((hi - origin) / spb + 1e-9);
  if (kEnd < kStart) return [];

  const totalCount = kEnd - kStart + 1;
  const limit = Math.max(1, Math.trunc(maxCount));
  let step = 1;
  let effectiveEnd = kEnd;
  if (totalCount > limit) {
    if (allowStride) {
      step = Math.max(2, Math.ceil(totalCount / limit));
    } else {
      effectiveEnd = kStart + limit - 1;
    }
  }

  const out: number[] = [];
  for (let k = kStart; k <= effectiveEnd; k += step) {
    const t = origin + k * spb;
    if (t >= lo - 1e-6 && t <= hi + 1e-6) {
      out.push(t);
    }
  }
  return out;
}

export function makeBPMDetectMarkerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `bpm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const BPMDetectCalculator = {
  sortedMarkers(markers: readonly BPMDetectMarker[]): BPMDetectMarker[] {
    return [...markers].sort((a, b) => {
      if (Math.abs(a.timeMs - b.timeMs) > 1e-6) return a.timeMs - b.timeMs;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  },

  snapFirstMarker(
    timeSec: number,
    timeMap: TimeMap,
    snapDen: number
  ): { beat: Beat; timeMs: number } {
    const den = Math.max(1, Math.trunc(snapDen));
    const rawBeat = Math.max(0.0, timeMap.beatAtSec(Math.max(0.0, timeSec)));
    const ticks = Math.max(0, Math.round(rawBeat * den));
    const snapped = reduceBeat(Beat.ticks(ticks, den));
    const snappedSec = Math.max(0.0, timeMap.secAtBeat(snapped.value));
    return { beat: snapped, timeMs: snappedSec * 1000.0 };
  },

  compute(markers: readonly BPMDetectMarker[], anchor: Beat): BPMDetectComputed {
    const ordered = this.sortedMarkers(markers);
    if (ordered.length === 0) {
      return { ordered: [], beatsByID: new Map(), segments: [] };
    }

    const beatsByID = new Map<string, Beat>();
    const segments: BPMDetectSegment[] = [];

    let curBeat = reduceBeat(anchor);
    beatsByID.set(ordered[0].id, curBeat);

    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1];
      const cur = ordered[i];
      const spanText = cur.beatsFromPrev;
      const spanVal = BPMBeatSpan.parse(spanText) ?? 0;
      const nextBeat = BPMBeatSpan.add(spanText, curBeat) ?? curBeat;
      beatsByID.set(cur.id, nextBeat);

      const dtMs = cur.timeMs - prev.timeMs;
      let bpm: number | null = null;
      if (dtMs > 1e-3 && spanVal > 0) {
        const raw = (60_000.0 * spanVal) / dtMs;
        if (Number.isFinite(raw) && raw >= 10 && raw <= 3000) {
          bpm = raw;
        }
      }

      segments.push({
        id: cur.id,
        index: i - 1,
        fromID: prev.id,
        toID: cur.id,
        fromBeat: curBeat,
        toBeat: nextBeat,
        fromMs: prev.timeMs,
        toMs: cur.timeMs,
        spanBeats: spanVal,
        spanText,
        bpm,
      });
      curBeat = nextBeat;
    }

    return { ordered, beatsByID, segments };
  },

  /**
   * Returns a nearby clean rounded BPM candidate (nearest integer or 0.5 step)
   * when raw BPM is close enough to be a human-alignment residual.
   */
  roundedCandidate(bpm: number): { value: number; label: string } | null {
    if (!Number.isFinite(bpm) || bpm < 10 || bpm > 3000) return null;
    const nearestInt = Math.round(bpm);
    if (Math.abs(bpm - nearestInt) > 0.001 && Math.abs(bpm - nearestInt) <= 0.45) {
      return { value: nearestInt, label: String(nearestInt) };
    }
    const nearestHalf = Math.round(bpm * 2) / 2;
    if (Math.abs(bpm - nearestHalf) > 0.001 && Math.abs(bpm - nearestHalf) <= 0.25) {
      return { value: nearestHalf, label: nearestHalf.toFixed(1) };
    }
    return null;
  },
};

export interface BPMDetectStoreData {
  version: number;
  anchor: BPMDetectAnchorData;
  markers: BPMDetectMarker[];
  previewClick: boolean;
  snapFirstMarker: boolean;
}

const STORAGE_PREFIX = 'malody_slide_editor.bpmDetect.v1.';

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const BPMDetectPersistence = {
  storageKey(chartKey: string): string {
    return `${STORAGE_PREFIX}${fnv1aHex(chartKey)}`;
  },

  load(chartKey: string, storage?: Pick<Storage, 'getItem'> | null): BPMDetectStoreData | null {
    const s = storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
    if (!s) return null;
    try {
      const raw = s.getItem(this.storageKey(chartKey));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<BPMDetectStoreData>;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.markers)) return null;
      const a = parsed.anchor;
      const anchor: BPMDetectAnchorData =
        a && typeof a.m === 'number' && typeof a.n === 'number' && typeof a.d === 'number' && a.d > 0
          ? { m: Math.max(0, Math.trunc(a.m)), n: Math.max(0, Math.trunc(a.n)), d: Math.max(1, Math.trunc(a.d)) }
          : { m: 0, n: 0, d: 1 };
      const markers: BPMDetectMarker[] = parsed.markers
        .filter(
          (m): m is BPMDetectMarker =>
            !!m &&
            typeof m.id === 'string' &&
            typeof m.timeMs === 'number' &&
            Number.isFinite(m.timeMs) &&
            typeof m.x === 'number' &&
            typeof m.w === 'number' &&
            typeof m.beatsFromPrev === 'string'
        )
        .map((m) => ({
          id: m.id,
          timeMs: Math.max(0, m.timeMs),
          x: Math.round(m.x),
          w: Math.max(1, Math.round(m.w)),
          beatsFromPrev: m.beatsFromPrev || '4',
        }));
      return {
        version: 1,
        anchor,
        markers,
        previewClick: Boolean(parsed.previewClick),
        // Default OFF as requested by user
        snapFirstMarker: Boolean(parsed.snapFirstMarker),
      };
    } catch {
      return null;
    }
  },

  save(
    store: BPMDetectStoreData,
    chartKey: string,
    storage?: Pick<Storage, 'setItem'> | null
  ): boolean {
    const s = storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
    if (!s) return false;
    try {
      s.setItem(this.storageKey(chartKey), JSON.stringify(store));
      return true;
    } catch {
      return false;
    }
  },
};
