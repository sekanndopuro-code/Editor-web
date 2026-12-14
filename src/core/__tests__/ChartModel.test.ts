import { describe, expect, it } from 'vitest';
import { Beat } from '../Beat';
import {
  ChartData,
  TimeMap,
  cloneNote,
  formatEffectValue,
  isSlideNote,
  isWipeNote,
  noteSpan,
  parseEffectValue,
} from '../ChartModel';

const SAMPLE_MC = JSON.stringify({
  meta: {
    version: 'Hard',
    creator: 'Tester',
    background: 'bg.jpg',
    song: { title: 'Test Song', artist: 'Test Artist' },
  },
  time: [
    { beat: [8, 0, 1], bpm: 180 },
    { beat: [0, 0, 1], bpm: 120 },
  ],
  note: [
    { beat: [4, 0, 1], x: 100, w: 64 },
    { beat: [2, 0, 1], x: 50, w: 48, type: 4 },
    {
      beat: [1, 0, 1],
      x: 120,
      w: 64,
      seg: [
        { beat: [1, 0, 1], x: 20 },
        { beat: [2, 0, 1], x: -10 },
      ],
    },
    { beat: [0, 0, 1], sound: 'song.ogg', vol: 100, offset: 25, type: 1 },
  ],
  effect: [
    { beat: [4, 0, 1], scroll: 2.0 },
    { beat: [8, 0, 1], jump: 500 },
    { beat: [12, 0, 1], customFx: 1 },
  ],
  extra: { test: { divide: 8 } },
});

describe('TimeMap', () => {
  it('converts beats to seconds and back across BPM changes', () => {
    const tm = new TimeMap([
      { beat: new Beat(8, 0, 1), bpm: 240 },
      { beat: new Beat(0, 0, 1), bpm: 120 },
    ]);
    // 0..8 beats at 120 BPM = 4.0s
    expect(tm.secAtBeat(0)).toBeCloseTo(0, 9);
    expect(tm.secAtBeat(4)).toBeCloseTo(2.0, 9);
    expect(tm.secAtBeat(8)).toBeCloseTo(4.0, 9);
    // 8..12 beats at 240 BPM = +1.0s => 5.0s
    expect(tm.secAtBeat(12)).toBeCloseTo(5.0, 9);

    expect(tm.beatAtSec(0)).toBeCloseTo(0, 9);
    expect(tm.beatAtSec(2.0)).toBeCloseTo(4, 9);
    expect(tm.beatAtSec(4.0)).toBeCloseTo(8, 9);
    expect(tm.beatAtSec(5.0)).toBeCloseTo(12, 9);
  });

  it('defaults to 120 BPM when empty', () => {
    const tm = new TimeMap([]);
    expect(tm.firstSecPerBeat).toBeCloseTo(0.5, 9);
    expect(tm.secAtBeat(2)).toBeCloseTo(1.0, 9);
  });
});

describe('ChartData', () => {
  it('parses BOM-prefixed JSON, separates sound entries, notes, and effects, and round-trips deterministically', () => {
    const chart = ChartData.parse(`\uFEFF${SAMPLE_MC}`);

    expect(chart.metaString(['song', 'title'])).toBe('Test Song');
    expect(chart.metaString(['background'])).toBe('bg.jpg');
    expect(chart.soundFile).toBe('song.ogg');
    expect(chart.offsetMs).toBe(25);
    expect(chart.testInt('divide')).toBe(8);
    expect(chart.notes).toHaveLength(3);
    expect(chart.soundEntries).toHaveLength(1);
    expect(chart.effects).toHaveLength(2);
    expect(chart.otherEffects).toHaveLength(1);

    const out = chart.serialized();
    const reparsed = ChartData.parse(out);
    expect(reparsed.serialized()).toBe(out);
    // Notes should be sorted by beat on serialization
    expect(reparsed.notes.map((n) => n.beat.value)).toEqual([1, 2, 4]);
    expect(isSlideNote(reparsed.notes[0])).toBe(true);
    expect(isWipeNote(reparsed.notes[1])).toBe(true);
    expect(noteSpan(reparsed.notes[0])).toEqual({ lo: 1, hi: 3 });
  });

  it('ignores prototype-polluting keys in note JSON extra fields', () => {
    const raw = `{"time":[{"beat":[0,0,1],"bpm":120}],"note":[{"beat":[1,0,1],"x":10,"w":32,"__proto__":{"polluted":true},"custom":42}]}`;
    const chart = ChartData.parse(raw);
    expect(chart.notes).toHaveLength(1);
    expect(chart.notes[0].extra.custom).toBe(42);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(chart.notes[0].extra, '__proto__')).toBe(false);
  });

  it('bumps notesRevision when notes are replaced and isolates snapshots via cloneForSnapshot', () => {
    const chart = ChartData.parse(SAMPLE_MC);
    expect(chart.notesRevision).toBe(0);
    const snap = chart.cloneForSnapshot();

    chart.notes[0].x = 999;
    expect(snap.notes[0].x).not.toBe(999);

    chart.notes = snap.notes;
    expect(chart.notesRevision).toBe(1);

    const clonedWithNewId = cloneNote(chart.notes[0], true);
    expect(clonedWithNewId.id).not.toBe(chart.notes[0].id);
  });

  it('updates meta, soundFile, offsetMs, and extra.test cleanly', () => {
    const chart = ChartData.parse('{}');
    chart.setMetaString(['song', 'title'], 'New Title');
    chart.setMetaString(['background'], 'cover.png');
    chart.soundFile = 'track.ogg';
    chart.offsetMs = -40;
    chart.setTest('divide', 16);

    expect(chart.metaString(['song', 'title'])).toBe('New Title');
    expect(chart.metaString(['background'])).toBe('cover.png');
    expect(chart.soundFile).toBe('track.ogg');
    expect(chart.offsetMs).toBe(-40);
    expect(chart.testInt('divide')).toBe(16);
  });

  it('parses, formats, and round-trips scientific notation effect values including full-width input', () => {
    expect(parseEffectValue('-1e46')).toBe(-1e46);
    expect(parseEffectValue('1e32')).toBe(1e32);
    expect(parseEffectValue('−１ｅ４６')).toBe(-1e46);
    expect(parseEffectValue('１Ｅ＋３２')).toBe(1e32);
    expect(parseEffectValue('1.5e-4')).toBeCloseTo(1.5e-4, 12);
    expect(parseEffectValue('1e400')).toBeNull(); // Infinity rejected
    expect(parseEffectValue('0x10')).toBeNull();
    expect(parseEffectValue('1e')).toBeNull();
    expect(parseEffectValue('')).toBeNull();

    expect(formatEffectValue(-1e46)).toBe('-1e+46');
    expect(formatEffectValue(1e32)).toBe('1e+32');
    expect(parseEffectValue(formatEffectValue(-1e46))).toBe(-1e46);

    const raw = `{"time":[{"beat":[0,0,1],"bpm":120}],"note":[],"effect":[{"beat":[0,0,8],"jump":-1e46},{"beat":[1,0,8],"scroll":1e32}]}`;
    const chart = ChartData.parse(raw);
    expect(chart.effects).toHaveLength(2);
    expect(chart.effects[0].kind).toBe('jump');
    expect(chart.effects[0].value).toBe(-1e46);
    expect(chart.effects[1].kind).toBe('scroll');
    expect(chart.effects[1].value).toBe(1e32);

    const reparsed = ChartData.parse(chart.serialized());
    expect(reparsed.effects[0].value).toBe(-1e46);
    expect(reparsed.effects[1].value).toBe(1e32);
  });

  it('keeps keyed playable notes with x in notes and prefers type===1 for soundFile/offsetMs', () => {
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { song: { title: 'Keyed' } },
        time: [{ beat: [0, 0, 1], bpm: 120 }],
        note: [
          { beat: [0, 0, 1], sound: 'fx.wav', vol: 80, offset: 999 },
          { beat: [0, 0, 1], sound: 'bgm.ogg', vol: 100, offset: 120, type: 1 },
          { beat: [1, 0, 1], x: 100, w: 40, sound: 'hit.wav' },
        ],
      })
    );
    expect(chart.notes).toHaveLength(1);
    expect(chart.notes[0].x).toBe(100);
    expect(chart.notes[0].extra.sound).toBe('hit.wav');
    expect(chart.soundFile).toBe('bgm.ogg');
    expect(chart.offsetMs).toBe(120);
  });
});
