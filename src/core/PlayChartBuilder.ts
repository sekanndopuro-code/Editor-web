// Converts an in-memory ChartData into a playable PlayChart structure for TestPlay.

import { Beat } from './Beat';
import { ChartData } from './ChartModel';
import { EffectEvent, EffectMap } from './Effects';

export type PlayNoteKind = 'tap' | 'slide' | 'wipe';

export interface PlaySlidePoint {
  t: number;
  x: number;
}

export interface PlayNote {
  kind: PlayNoteKind;
  t: number;
  x: number;
  w: number;
  path?: PlaySlidePoint[];
  ribbon?: PlaySlidePoint[];
}

export interface PlayChart {
  title: string;
  offset: number;
  notes: PlayNote[];
  effects: EffectMap;
}

export class PlayChartError extends Error {
  readonly code: 'noTiming';

  constructor(code: 'noTiming' = 'noTiming', message = 'No valid BPM timing points found') {
    super(message);
    this.name = 'PlayChartError';
    this.code = code;
  }
}

function asDouble(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return undefined;
}

function asInt(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  return undefined;
}

/**
 * Builds PlayNote / EffectMap directly from in-memory ChartData using exact
 * beat -> seconds accumulation order and monotonic slide filtering.
 */
export function buildPlayChart(chart: ChartData): PlayChart {
  const jb = (b: Beat): number => {
    const t = b.json;
    if (t[2] === 0) return 0;
    return t[0] + t[1] / t[2];
  };

  const timing = [...chart.times]
    .sort((a, b) => Beat.compare(a.beat, b.beat))
    .map((tp) => ({ beat: jb(tp.beat), bpm: tp.bpm }))
    .filter((tp) => tp.bpm > 0)
    .sort((a, b) => a.beat - b.beat);

  const head = timing[0];
  if (!head) {
    throw new PlayChartError('noTiming');
  }

  const cum = new Array<number>(timing.length).fill(0);
  let t = 0.0;
  let pb = head.beat;
  let bpm = head.bpm;
  for (let k = 1; k < Math.max(1, timing.length); k++) {
    const e = timing[k];
    t += ((e.beat - pb) * 60) / bpm;
    pb = e.beat;
    bpm = e.bpm;
    cum[k] = t;
  }

  const sec = (b: number): number => {
    let lo = 1;
    let hi = timing.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (timing[mid].beat < b) lo = mid + 1;
      else hi = mid;
    }
    const k = lo - 1;
    return cum[k] + ((b - timing[k].beat) * 60) / timing[k].bpm;
  };

  const notes: PlayNote[] = [];
  let offset = 0.0;
  const sortedNotes = [...chart.notes].sort((a, b) => Beat.compare(a.beat, b.beat));
  for (const n of sortedNotes) {
    if (n.type === 1) {
      offset = (asDouble(n.extra.offset) ?? 0) / 1000;
      continue;
    }
    const x = n.x;
    const w = n.w;
    const b = jb(n.beat);
    const t0 = sec(b);
    if (n.type === 4) {
      notes.push({ kind: 'wipe', t: t0, x, w });
    } else if (n.segs.length > 0) {
      const all: PlaySlidePoint[] = [{ t: t0, x }];
      for (const s of n.segs) {
        all.push({ t: sec(b + jb(s.beat)), x: x + s.x });
      }
      const path: PlaySlidePoint[] = [all[0]];
      for (let i = 1; i < all.length; i++) {
        const p = all[i];
        if (p.t < path[path.length - 1].t - 0.000001) break;
        path.push(p);
      }
      notes.push({ kind: 'slide', t: t0, x, w, path, ribbon: all });
    } else {
      notes.push({ kind: 'tap', t: t0, x, w });
    }
  }

  for (const s of chart.soundEntries) {
    if (asInt(s.type) === 1) {
      offset = (asDouble(s.offset) ?? 0) / 1000;
    }
  }
  notes.sort((a, b) => a.t - b.t);

  const events: EffectEvent[] = [];
  const sortedEffects = [...chart.effects].sort((a, b) => Beat.compare(a.beat, b.beat));
  for (const e of sortedEffects) {
    if (e.beat.json[2] === 0) continue;
    const b = jb(e.beat);
    events.push({
      t: sec(b),
      scroll: e.kind === 'scroll' ? e.value : null,
      jumpMs: e.kind === 'jump' ? e.value : 0,
    });
  }

  return {
    title: chart.metaString(['song', 'title']),
    offset,
    notes,
    effects: EffectMap.make(events),
  };
}
