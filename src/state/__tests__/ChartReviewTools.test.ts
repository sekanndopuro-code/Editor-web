import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { nextNoteID, type Note } from '../../core/ChartModel';
import {
  computeDuplicateSegBeatFixes,
  findFirstOverlapBeat,
  findOverflowNotes,
} from '../ChartReviewTools';

function tap(beat: Beat, x: number, w = 64): Note {
  return { id: nextNoteID(), beat, x, w, segs: [], extra: {} };
}

function slide(beat: Beat, x: number, segs: { beat: Beat; x: number }[], w = 64): Note {
  return { id: nextNoteID(), beat, x, w, segs, extra: {} };
}

describe('findOverflowNotes', () => {
  it('detects taps and slide segments exceeding [0, 255] and returns earliest beat', () => {
    const notes: Note[] = [
      tap(new Beat(4, 0, 1), 128, 64),          // ok: [96, 160]
      tap(new Beat(3, 0, 1), 10, 40),           // overflow left: [-10, 30]
      slide(new Beat(2, 0, 1), 128, [{ beat: new Beat(1, 0, 1), x: 110 }], 64), // ax=238, right=270 > 255
    ];
    const res = findOverflowNotes(notes);
    expect(res.count).toBe(2);
    expect(res.firstBeat?.equals(new Beat(2, 0, 1))).toBe(true);
  });

  it('returns zero when all notes stay within [0, 255]', () => {
    const notes: Note[] = [tap(Beat.zero, 32, 64), tap(new Beat(1, 0, 1), 223, 64)];
    expect(findOverflowNotes(notes)).toEqual({ count: 0, firstBeat: null });
  });
});

describe('findFirstOverlapBeat', () => {
  it('detects overlapping taps at the same beat while ignoring slides and wipes', () => {
    const wipe: Note = { id: nextNoteID(), beat: new Beat(1, 0, 1), x: 100, w: 64, type: 4, segs: [], extra: {} };
    const notes: Note[] = [
      wipe,
      tap(new Beat(1, 0, 1), 100, 64),
      tap(new Beat(2, 0, 1), 50, 64),  // [18, 82]
      tap(new Beat(2, 0, 1), 150, 64), // [118, 182] -> ok
      tap(new Beat(3, 0, 1), 100, 64), // [68, 132]
      tap(new Beat(3, 0, 1), 140, 64), // [108, 172] -> overlaps!
    ];
    const beat = findFirstOverlapBeat(notes);
    expect(beat?.equals(new Beat(3, 0, 1))).toBe(true);
  });

  it('returns null when no taps overlap', () => {
    const notes: Note[] = [
      tap(new Beat(1, 0, 1), 40, 40),  // [20, 60]
      tap(new Beat(1, 0, 1), 100, 40), // [80, 120]
    ];
    expect(findFirstOverlapBeat(notes)).toBeNull();
  });
});

describe('computeDuplicateSegBeatFixes', () => {
  it('resolves 3-way duplicate and non-adjacent duplicate segment beats cleanly with unique reduced fractions', () => {
    const notes: Note[] = [
      slide(new Beat(1, 0, 1), 100, [
        { beat: new Beat(1, 0, 1), x: 0 },
        { beat: new Beat(1, 0, 1), x: 10 }, // dup #1 -> +1/65536
        { beat: new Beat(1, 0, 1), x: 20 }, // dup #2 -> +2/65536 = 1/32768
      ]),
      slide(new Beat(5, 0, 1), 100, [
        { beat: new Beat(0, 1, 3), x: 0 },
        { beat: new Beat(1, 0, 1), x: 10 },
        { beat: new Beat(0, 2, 6), x: 20 }, // non-adjacent equivalent 1/3 -> exact +1/65536
      ]),
    ];

    const plan = computeDuplicateSegBeatFixes(notes);
    expect(plan.affectedSlides).toBe(2);
    expect(plan.updates).toHaveLength(3);

    expect(plan.updates[0].beat.json).toEqual([1, 1, 65_536]);
    expect(plan.updates[1].beat.json).toEqual([1, 1, 32_768]);
    // 1/3 + 1/65536 = 65539 / 196608
    expect(plan.updates[2].beat.json).toEqual([0, 65_539, 196_608]);
  });

  it('produces zero updates when all slide segment beats are already unique', () => {
    const notes: Note[] = [
      slide(new Beat(0, 0, 1), 100, [
        { beat: new Beat(0, 1, 4), x: 0 },
        { beat: new Beat(0, 2, 4), x: 20 },
      ]),
    ];
    expect(computeDuplicateSegBeatFixes(notes)).toEqual({ updates: [], affectedSlides: 0 });
  });
});
