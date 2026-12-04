// Converts in-memory ChartData into a playable SlideChart for TestPlay.
// Ported from Sources/TestPlay/MalodyChartBuilder.swift.
import { Beat } from '../core/Beat';
import { ChartData } from '../core/ChartModel';
import { makeSlideBeat, SlideChart, type SlideRawChart } from './SlideCore';

export interface PlayableSlideChart {
  readonly title: string;
  readonly offsetSec: number;
  readonly slide: SlideChart;
  readonly raw: SlideRawChart;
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

export function buildPlayableSlideChart(chart: ChartData): PlayableSlideChart | null {
  const sb = (b: Beat) => {
    const t = b.json;
    return makeSlideBeat(t[0], t[1], t[2]);
  };

  let offsetMs = 0;
  const raw: SlideRawChart = {
    title: chart.metaString(['song', 'title']),
    times: chart.times.map((tp) => ({ beat: sb(tp.beat), bpm: tp.bpm })),
    notes: [],
    effects: [],
    offsetMs: 0,
  };

  for (const n of chart.notes) {
    if (n.type === 1) {
      offsetMs = asDouble(n.extra.offset) ?? 0;
      continue;
    }
    raw.notes.push({
      beat: sb(n.beat),
      x: n.x,
      w: n.w,
      type: n.type,
      segs: n.segs.map((s) => ({ beat: sb(s.beat), x: s.x })),
    });
  }

  for (const s of chart.soundEntries) {
    if (asInt(s.type) === 1) {
      offsetMs = asDouble(s.offset) ?? 0;
    }
  }
  raw.offsetMs = offsetMs;

  const sortedEffects = [...chart.effects].sort((a, b) => Beat.compare(a.beat, b.beat));
  for (const e of sortedEffects) {
    raw.effects.push({
      beat: sb(e.beat),
      scroll: e.kind === 'scroll' ? e.value : undefined,
      jump: e.kind === 'jump' ? e.value : undefined,
    });
  }

  const slide = SlideChart.create(raw);
  if (!slide) return null;
  return {
    title: raw.title,
    offsetSec: offsetMs / 1000.0,
    slide,
    raw,
  };
}
