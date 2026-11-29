import { describe, expect, it } from 'vitest';
import { Beat } from '../Beat';
import { ChartData, TimeMap, nextNoteID, type Note } from '../ChartModel';
import { PlayChartError, buildMalodyChart } from '../MalodyChartBuilder';
import { SeekDensity } from '../SeekDensity';

describe('SeekDensity', () => {
  it('bins note timestamps and normalizes capped ratios', () => {
    const tm = new TimeMap([{ beat: Beat.zero, bpm: 60 }]); // 1 beat = 1 sec
    const notes: Note[] = [];
    // 25 notes at t=0.1s (exceeds levelCap=20) + 10 notes at t=60s
    for (let i = 0; i < 25; i++) {
      notes.push({ id: nextNoteID(), beat: new Beat(0, 1, 10), x: 64, w: 64, segs: [], extra: {} });
    }
    for (let i = 0; i < 10; i++) {
      notes.push({ id: nextNoteID(), beat: new Beat(60, 0, 1), x: 64, w: 64, segs: [], extra: {} });
    }

    const counts = SeekDensity.counts(notes, tm, 120, 0);
    expect(counts).toHaveLength(SeekDensity.binCount);
    expect(counts[0]).toBe(25);
    expect(counts[60]).toBe(10);

    const ratios = SeekDensity.ratios(counts);
    expect(ratios[0]).toBeCloseTo(1.0, 9);
    expect(ratios[60]).toBeCloseTo(10 / SeekDensity.levelCap, 9);
  });

  it('returns all zeros for non-positive spans or empty charts', () => {
    const tm = new TimeMap([]);
    expect(SeekDensity.counts([], tm, 0).every((v) => v === 0)).toBe(true);
    expect(SeekDensity.counts([], tm, -10).every((v) => v === 0)).toBe(true);
    expect(SeekDensity.ratios([0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe('buildMalodyChart', () => {
  it('builds tap, wipe, and monotonic slide paths with offset and effects', () => {
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { song: { title: 'Playable' } },
        time: [
          { beat: [0, 0, 1], bpm: 120 },
          { beat: [4, 0, 1], bpm: 240 },
        ],
        note: [
          { beat: [0, 0, 1], sound: 'song.ogg', offset: 150, type: 1 },
          { beat: [2, 0, 1], x: 80, w: 64 },
          { beat: [4, 0, 1], x: 120, w: 64, type: 4 },
          {
            beat: [4, 0, 1],
            x: 100,
            w: 64,
            seg: [
              { beat: [2, 0, 1], x: 40 },
              { beat: [1, 0, 1], x: -20 }, // goes backwards in time -> path cuts off, ribbon keeps all
            ],
          },
        ],
        effect: [{ beat: [4, 0, 1], scroll: 2.0 }],
      })
    );

    const built = buildMalodyChart(chart);
    expect(built.title).toBe('Playable');
    expect(built.offset).toBeCloseTo(0.15, 9);
    expect(built.notes).toHaveLength(3);
    expect(built.notes[0]).toMatchObject({ kind: 'tap', t: 1.0, x: 80, w: 64 });

    const slide = built.notes.find((n) => n.kind === 'slide');
    expect(slide).toBeDefined();
    expect(slide?.t).toBeCloseTo(2.0, 9);
    expect(slide?.path).toHaveLength(2);
    expect(slide?.ribbon).toHaveLength(3);
    expect(built.effects.scrollAt(2.5)).toBe(2.0);
  });

  it('throws PlayChartError when no positive BPM timing point exists', () => {
    const chart = new ChartData({
      root: {},
      times: [{ beat: Beat.zero, bpm: 0 }],
      notes: [],
      soundEntries: [],
    });
    expect(() => buildMalodyChart(chart)).toThrow(PlayChartError);
  });
});
