import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { ChartData } from '../../core/ChartModel';
import { EditorState } from '../../state/EditorState';
import { buildPlayableSlideChart } from '../SlideChartBuilder';
import { FLAG_SLIDE, SlideEngine, SlideNote } from '../SlideCore';
import { SlidePlane } from '../SlideLayout';
import { computeTestPlayOffsetSec } from '../TestPlayScreen';
import { HIT_FX_COALESCE_SEC, HIT_FX_COALESCE_X, MAX_LIVE_HIT_FX, shouldCoalesceHitFX } from '../SlidePlaySession';

function makeTestChartData(): ChartData {
  const chart = new EditorState().chart;
  chart.times = [{ beat: new Beat(0, 0, 1), bpm: 120 }];
  chart.notes = [
    // Tap at beat 2 (1000ms)
    { id: 1, beat: new Beat(2, 0, 1), x: 128, w: 50, type: 0, segs: [], extra: {} },
    // Wipe (type 4) at beat 3 (1500ms)
    { id: 2, beat: new Beat(3, 0, 1), x: 128, w: 50, type: 4, segs: [], extra: {} },
    // Slide from beat 4 (2000ms) to beat 6 (3000ms)
    {
      id: 3,
      beat: new Beat(4, 0, 1),
      x: 100,
      w: 50,
      type: 0,
      segs: [{ beat: new Beat(2, 0, 1), x: 40 }],
      extra: {},
    },
  ];
  return chart;
}

describe('TestPlay SlideCore & SlideLayout (Phase 4)', () => {
  it('builds playable SlideChart with accurate beat->ms conversion', () => {
    const playable = buildPlayableSlideChart(makeTestChartData());
    expect(playable).not.toBeNull();
    expect(playable!.slide.notes).toHaveLength(3);
    expect(playable!.slide.notes[0].startMs).toBe(1000);
    expect(playable!.slide.notes[1].isType4).toBe(true);
    expect(playable!.slide.notes[1].startMs).toBe(1500);
    expect(playable!.slide.notes[2].isSlide).toBe(true);
    expect(playable!.slide.notes[2].startMs).toBe(2000);
    expect(playable!.slide.notes[2].endMs).toBe(3000);
  });

  it('judges tap, wipe, and slide cleanly in Autoplay mode', () => {
    const playable = buildPlayableSlideChart(makeTestChartData())!;
    const eng = new SlideEngine(playable.slide, 2, null);
    eng.setAutoPlay(true);
    let hits = 0;
    eng.onHitSound = () => {
      hits += 1;
    };

    for (let ms = 0; ms <= 4100; ms += 16) {
      eng.update(ms);
    }

    expect(eng.score.n2).toBe(2); // tap + slide head BEST
    expect(eng.score.n1).toBe(0);
    expect(eng.score.combo).toBeGreaterThanOrEqual(3);
    expect(hits).toBe(3); // tap + wipe + slide head
    expect(eng.isFinished(4100)).toBe(true);
  });

  it('skips notes before startAtMs when starting mid-chart', () => {
    const playable = buildPlayableSlideChart(makeTestChartData())!;
    const eng = new SlideEngine(playable.slide, 2, 1600);
    expect(eng.notes[0].skipped).toBe(true);
    expect(eng.notes[1].skipped).toBe(true);
    expect(eng.notes[2].skipped).toBe(false);
    expect(eng.head).toBe(2);
  });

  it('projects judge line at ~88.6% height in SlidePlane', () => {
    const plane = new SlidePlane(1024, 768);
    const p = plane.screen(plane.fieldWidth * 0.5, 0);
    expect(p.x).toBeCloseTo(512, 1);
    expect(p.y / 768).toBeCloseTo(SlidePlane.judgeY, 2);
  });

  it('scales user offset by playbackRate so wall-clock offset stays constant in slow mode', () => {
    // chart.offset = 0.2s (song-time), userOffsetMs = +80ms (wall-clock)
    expect(computeTestPlayOffsetSec(0.2, 80, 1.0)).toBeCloseTo(0.28, 6);
    expect(computeTestPlayOffsetSec(0.2, 80, 0.5)).toBeCloseTo(0.24, 6);
    expect(computeTestPlayOffsetSec(0.2, 80, 0.25)).toBeCloseTo(0.22, 6);
    expect(computeTestPlayOffsetSec(0.2, -60, 0.5)).toBeCloseTo(0.17, 6);
  });

  it('coalesces nearby simultaneous hit lights to cap GPU overdraw', () => {
    expect(MAX_LIVE_HIT_FX).toBe(8);
    expect(shouldCoalesceHitFX(120, 1.0, 120 + HIT_FX_COALESCE_X, 1.0 + HIT_FX_COALESCE_SEC * 0.5)).toBe(true);
    expect(shouldCoalesceHitFX(120, 1.0, 120 + HIT_FX_COALESCE_X + 1, 1.0)).toBe(false);
    expect(shouldCoalesceHitFX(120, 1.0, 120, 1.0 + HIT_FX_COALESCE_SEC)).toBe(false);
  });

  it('does not emit an extra tail tick at endMs (single mid-slide tick only)', () => {
    const chart = new EditorState().chart;
    chart.times = [{ beat: new Beat(0, 0, 1), bpm: 150 }]; // 400ms/beat
    // Exact 200ms slide (1/2 beat = 144/288): startMs=800, endMs=1000 -> intermediate tick at 900 only
    chart.notes = [
      {
        id: 10,
        beat: new Beat(2, 0, 1),
        x: 128,
        w: 50,
        type: 0,
        segs: [{ beat: new Beat(0, 1, 2), x: 0 }],
        extra: {},
      },
    ];
    const playable = buildPlayableSlideChart(chart)!;
    const eng = new SlideEngine(playable.slide, 2, null);
    eng.setAutoPlay(true);
    let ticks = 0;
    eng.onJudge = (ev) => {
      if (ev.kind === 'tick') ticks += 1;
    };
    for (let ms = 750; ms <= 1100; ms += 10) {
      eng.update(ms);
    }
    expect(ticks).toBe(1);
    expect(eng.notes[0].state & 8).toBe(8);
  });

  it('flags hasNonMonotonePStart when negative scroll/jump reverses note order', () => {
    const chart = new EditorState().chart;
    chart.times = [{ beat: new Beat(0, 0, 1), bpm: 120 }];
    chart.effects = [{ beat: new Beat(2, 0, 1), kind: 'scroll', value: -1, extra: {} }];
    chart.notes = [
      { id: 1, beat: new Beat(1, 0, 1), x: 100, w: 50, type: 0, segs: [], extra: {} },
      { id: 2, beat: new Beat(4, 0, 1), x: 140, w: 50, type: 0, segs: [], extra: {} },
    ];
    const playable = buildPlayableSlideChart(chart)!;
    expect(playable.slide.hasNonMonotonePStart).toBe(true);
  });

  it('clamps drawX and trajectoryX cleanly to [0, 255] on left and right overflow', () => {
    const leftSlide = new SlideNote(FLAG_SLIDE, 32, 40, 1000, 2000, [1000], [-68]);
    expect(leftSlide.drawX(0)).toBe(0);
    expect(leftSlide.trajectoryX(1500)).toBe(16);
    expect(leftSlide.trajectoryX(2000)).toBe(0);
    expect(leftSlide.trajectoryX(2500)).toBe(0);

    const rightSlide = new SlideNote(FLAG_SLIDE, 223, 40, 1000, 2000, [1000], [68]);
    expect(rightSlide.drawX(0)).toBe(255);
    expect(rightSlide.trajectoryX(1500)).toBe(239);
    expect(rightSlide.trajectoryX(2000)).toBe(255);
    expect(rightSlide.trajectoryX(2500)).toBe(255);
  });
});
