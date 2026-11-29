import { describe, expect, it } from 'vitest';
import { Beat } from '../Beat';
import { nextNoteID, type Note } from '../ChartModel';
import { NoteIndex } from '../NoteIndex';

function makeTap(beat: number, x = 100): Note {
  return {
    id: nextNoteID(),
    beat: Beat.nearest(beat, 4),
    x,
    w: 64,
    segs: [],
    extra: {},
  };
}

function makeSlide(startBeat: number, segOffsets: number[]): Note {
  return {
    id: nextNoteID(),
    beat: Beat.nearest(startBeat, 4),
    x: 100,
    w: 64,
    segs: segOffsets.map((d) => ({ beat: Beat.nearest(d, 4), x: 0 })),
    extra: {},
  };
}

describe('NoteIndex', () => {
  it('finds all taps and slides overlapping a beat window in ascending index order', () => {
    const notes: Note[] = [
      makeTap(1),             // idx 0: [1, 1]
      makeSlide(2, [3, 6]),   // idx 1: [2, 8]
      makeTap(5),             // idx 2: [5, 5]
      makeSlide(10, [-2, 1]), // idx 3: [8, 11] (backward seg)
      makeTap(15),            // idx 4: [15, 15]
    ];
    const index = new NoteIndex();

    expect(index.indices(4, 6, notes)).toEqual([1, 2]);
    expect(index.indices(7.5, 8.5, notes)).toEqual([1, 3]);
    expect(index.indices(0, 20, notes)).toEqual([0, 1, 2, 3, 4]);
    expect(index.indices(16, 20, notes)).toEqual([]);
  });

  it('handles empty arrays, inverted ranges, and NaN queries safely', () => {
    const notes = [makeTap(1)];
    const index = new NoteIndex();

    expect(index.indices(0, 10, [])).toEqual([]);
    expect(index.indices(5, 2, notes)).toEqual([]);
    expect(index.indices(Number.NaN, 5, notes)).toEqual([]);
    expect(index.indices(0, Number.NaN, notes)).toEqual([]);
  });

  it('rebuilds both spatial index and idMap when given a new notes array reference of the same length', () => {
    const index = new NoteIndex();
    const chartA = [makeTap(1), makeTap(2)];
    const chartB = [makeTap(50), makeTap(60)];

    expect(index.indices(0, 5, chartA)).toEqual([0, 1]);
    expect(index.positionOfID(chartA[1].id, chartA)).toBe(1);

    // Same length (2), different array reference (simulates loadChartJSON with notesRevision=0)
    expect(index.indices(0, 5, chartB)).toEqual([]);
    expect(index.indices(45, 65, chartB)).toEqual([0, 1]);
    expect(index.positionOfID(chartA[1].id, chartB)).toBeUndefined();
    expect(index.positionOfID(chartB[1].id, chartB)).toBe(1);
  });
});
