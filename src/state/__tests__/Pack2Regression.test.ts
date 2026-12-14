import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { ChartData, TimeMap, nextNoteID, type Note } from '../../core/ChartModel';
import { SeekDensity } from '../../core/SeekDensity';
import { buildPlayableSlideChart } from '../../testplay/SlideChartBuilder';
import { SlideEngine } from '../../testplay/SlideCore';
import { EditorState } from '../EditorState';

describe('Pack 2 regression & scale checks', () => {
  it('Beat.compare fast-path matches BigInt for large numerators, negatives, and huge beats', () => {
    const samples = [
      new Beat(-10, 3, 4),
      new Beat(0, 0, 1),
      new Beat(32, 256, 2), // 160
      new Beat(160, 0, 1),
      new Beat(60000, 1, 3),
      new Beat(60000, 2, 6),
      new Beat(1000000, 1, 1000000),
    ];
    const bigCmp = (a: Beat, b: Beat) => {
      const l = (BigInt(a.m) * BigInt(a.d) + BigInt(a.n)) * BigInt(b.d);
      const r = (BigInt(b.m) * BigInt(b.d) + BigInt(b.n)) * BigInt(a.d);
      return l < r ? -1 : l > r ? 1 : 0;
    };
    for (const a of samples) {
      for (const b of samples) {
        expect(Beat.compare(a, b)).toBe(bigCmp(a, b));
      }
    }
  });

  it('SeekDensity.ratios avoids 100% saturation on 600s 15,000-note charts', () => {
    const tm = new TimeMap([{ beat: Beat.zero, bpm: 120 }]); // 2 beats/sec
    const notes: Note[] = [];
    for (let i = 0; i < 15000; i++) {
      // Vary density across the 600s song (some bins sparse, some dense)
      const sec = i < 3000 ? (i / 3000) * 300 : 300 + ((i - 3000) / 12000) * 300;
      const beatVal = sec * 2;
      notes.push({
        id: nextNoteID(),
        beat: Beat.nearest(beatVal, 48),
        x: 128,
        w: 32,
        segs: [],
        extra: {},
      });
    }
    const counts = SeekDensity.counts(notes, tm, 600, 0);
    const ratios = SeekDensity.ratios(counts, 600);
    const saturatedCount = ratios.filter((r) => r >= 0.999).length;
    expect(saturatedCount).toBeLessThan(ratios.length);
    expect(Math.min(...ratios)).toBeLessThan(0.5);
  });

  it('SlideEngine advances head past a full-song long slide without O(N^2) stall', () => {
    const chart = new EditorState().chart;
    chart.times = [{ beat: Beat.zero, bpm: 120 }];
    const notes: Note[] = [
      // Long slide from beat 0 to beat 1200 (600s)
      {
        id: nextNoteID(),
        beat: Beat.zero,
        x: 64,
        w: 40,
        type: 0,
        segs: [{ beat: Beat.ticks(1200, 1), x: 0 }],
        extra: {},
      },
    ];
    for (let i = 1; i <= 5000; i++) {
      notes.push({
        id: nextNoteID(),
        beat: Beat.ticks(i, 5), // up to beat 1000 (500s)
        x: 160,
        w: 40,
        type: 0,
        segs: [],
        extra: {},
      });
    }
    chart.notes = notes;
    const playable = buildPlayableSlideChart(chart)!;
    const eng = new SlideEngine(playable.slide, 2, null);
    eng.setAutoPlay(true);

    const t0 = performance.now();
    for (let ms = 0; ms <= 601000; ms += 16) {
      eng.update(ms);
    }
    const elapsed = performance.now() - t0;

    expect(eng.head).toBe(5001);
    expect(eng.isFinished(601000)).toBe(true);
    expect(elapsed).toBeLessThan(500);
  });

  it('EditorState caps undoStack to 25 on 5,000+ note charts', () => {
    const rawNotes: object[] = [];
    for (let i = 0; i < 5010; i++) {
      rawNotes.push({ beat: [i, 0, 1], x: 100, w: 32 });
    }
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { version: 'Test', song: { title: 'UndoCap', artist: 'A' } },
        time: [{ beat: [0, 0, 1], bpm: 120 }],
        note: rawNotes,
      })
    );
    const state = new EditorState(chart, 'undocap.mc');
    for (let i = 0; i < 35; i++) {
      state.pushUndo();
    }
    expect(state.undoCount).toBe(25);
  });
});
