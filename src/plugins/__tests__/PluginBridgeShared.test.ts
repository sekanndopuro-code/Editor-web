import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import {
  argFlag,
  argInt,
  argNum,
  argText,
  clampBridgeInt,
  encodeBridgeResult,
  makePluginBeat,
  noteTailBeat,
  noteTypeCode,
  parseBridgeArgs,
  resolveNoteIndex,
  sortNoteIDs,
  type BridgeNoteLike,
} from '../PluginBridgeShared';

describe('PluginBridgeShared', () => {
  it('creates reduced beats and guards non-finite or extreme denominators', () => {
    expect(makePluginBeat(2, 2, 4).json).toEqual([2, 1, 2]);
    expect(makePluginBeat(Number.NaN, 0, 4).json).toEqual([0, 0, 1]);
    expect(makePluginBeat(1, 0, 0).json).toEqual([0, 0, 1]);

    const clamped = makePluginBeat(200_000, 0, 1);
    expect(clamped.value).toBeCloseTo(100_000, 6);
  });

  it('coerces JSON-encoded bridge arguments safely', () => {
    const args = parseBridgeArgs('[42.9, true, "hello", null, false]');
    expect(argNum(args, 0)).toBe(42.9);
    expect(argInt(args, 0)).toBe(42);
    expect(argNum(args, 1)).toBe(1);
    expect(argText(args, 2)).toBe('hello');
    expect(argText(args, 3)).toBe('');
    expect(argFlag(args, 1)).toBe(true);
    expect(argFlag(args, 4)).toBe(false);
    expect(parseBridgeArgs('not-json')).toEqual([]);
    expect(clampBridgeInt(300, 0, 255)).toBe(255);
    expect(clampBridgeInt(Number.NaN, 0, 255)).toBe(0);
    expect(encodeBridgeResult(undefined)).toBe('[null]');
    expect(encodeBridgeResult(123)).toBe('[123]');
  });

  it('resolves note indices with cache invalidation, sorts note IDs, and computes tailBeat/typeCode', () => {
    const notes: BridgeNoteLike[] = [
      { id: 10, beat: new Beat(2, 0, 1), x: 100, w: 64, segs: [] },
      { id: 20, beat: new Beat(1, 0, 1), x: 50, w: 64, type: 4, segs: [] },
      {
        id: 30,
        beat: new Beat(1, 0, 1),
        x: 20,
        w: 64,
        segs: [{ beat: new Beat(2, 1, 2), x: 10 }],
      },
    ];
    const indexMap = new Map<number, number>();
    expect(resolveNoteIndex('20', notes, indexMap)).toBe(1);
    expect(resolveNoteIndex('bad', notes, indexMap)).toBeNull();
    expect(sortNoteIDs(notes)).toEqual([30, 20, 10]);
    expect(noteTailBeat(notes[2]).json).toEqual([3, 1, 2]);
    expect(noteTailBeat(notes[0]).json).toEqual([2, 0, 1]);

    const pending = new Set<number>([10]);
    expect(noteTypeCode(notes[0], pending)).toBe(2048);
    expect(noteTypeCode(notes[0], new Set())).toBe(1);
    expect(noteTypeCode(notes[1], new Set())).toBe(1024);
    expect(noteTypeCode(notes[2], new Set())).toBe(2048);
  });
});
