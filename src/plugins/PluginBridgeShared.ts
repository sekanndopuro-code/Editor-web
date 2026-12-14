// Pure helpers shared between PluginBridgeMain (main-thread interactive plugins)
// and PluginBridgeWorker (Worker one-shot plugins) to eliminate divergence and duplication.

import { Beat, gcdInt } from '../core/Beat';
import type { SerializedBeat } from './PluginTypes';

export const NULL_JSON = '[null]';
export const BULK_HOLDS_TAG = '@@BM_ADD_HOLDS@@';
export const BULK_WIPES_TAG = '@@MSE_ADD_WIPES@@';

export interface BridgeNoteLike {
  id: number;
  beat: Beat;
  x: number;
  w: number;
  type?: number;
  segs: { beat: Beat; x: number }[];
}

export function reducedPluginBeat(t: number, d: number): Beat {
  const g = gcdInt(t, d);
  return Beat.ticks(Math.trunc(t / g), Math.trunc(d / g));
}

export function makePluginBeat(m: number, n: number, d: number): Beat {
  if (!Number.isFinite(m) || !Number.isFinite(n) || !Number.isFinite(d) || d < 1) {
    return Beat.zero;
  }
  if (d > 4_194_304 || Math.abs(m) > 100_000 || Math.abs(n) > 4_000_000_000) {
    const v = Math.max(-100_000, Math.min(100_000, m + n / d));
    return reducedPluginBeat(Math.round(v * 1_048_576), 1_048_576);
  }
  const mi = Math.trunc(m);
  const ni = Math.trunc(n);
  const di = Math.trunc(d);
  return reducedPluginBeat(mi * di + ni, di);
}

export function parseBridgeArgs(s: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(s);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function argNum(a: unknown[], i: number): number {
  const v = a[i];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return 0;
}

export function argInt(a: unknown[], i: number): number {
  const d = argNum(a, i);
  if (!Number.isFinite(d)) return 0;
  return Math.trunc(Math.max(-1_000_000_000, Math.min(1_000_000_000, d)));
}

export function argText(a: unknown[], i: number): string {
  const v = a[i];
  return typeof v === 'string' ? v : '';
}

export function argFlag(a: unknown[], i: number): boolean {
  const v = a[i];
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return false;
}

export function clampBridgeInt(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.trunc(Math.max(lo, Math.min(hi, Math.round(v))));
}

export function encodeBridgeResult(v: unknown): string {
  try {
    return JSON.stringify([v === undefined ? null : v]);
  } catch {
    return NULL_JSON;
  }
}

export function beatToTriple(b: Beat): SerializedBeat {
  return [b.m, b.n, b.d];
}

export function resolveNoteIndex(
  idText: string,
  notes: readonly BridgeNoteLike[],
  indexMap: Map<number, number>
): number | null {
  if (!/^-?\d+$/.test(idText)) return null;
  const u = Number.parseInt(idText, 10);
  const cached = indexMap.get(u);
  if (cached !== undefined && cached < notes.length && notes[cached].id === u) {
    return cached;
  }
  if (
    cached === undefined &&
    indexMap.size === notes.length &&
    (notes.length === 0 ||
      (indexMap.get(notes[0].id) === 0 &&
        indexMap.get(notes[notes.length - 1].id) === notes.length - 1))
  ) {
    return null;
  }
  indexMap.clear();
  for (let i = 0; i < notes.length; i++) {
    indexMap.set(notes[i].id, i);
  }
  return indexMap.get(u) ?? null;
}

export function sortNoteIDs(notes: readonly BridgeNoteLike[]): number[] {
  return [...notes]
    .sort((x, y) => {
      const c = Beat.compare(x.beat, y.beat);
      return c !== 0 ? c : x.x - y.x;
    })
    .map((n) => n.id);
}

export function noteTailBeat(n: BridgeNoteLike): Beat {
  const last = n.segs[n.segs.length - 1];
  return last ? n.beat.add(last.beat) : n.beat;
}

export function noteTypeCode(n: BridgeNoteLike, pendingSlides: ReadonlySet<number>): number {
  if (n.segs.length > 0 || pendingSlides.has(n.id)) return 2048;
  return n.type === 4 ? 1024 : 1;
}
