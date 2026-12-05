import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { ChartData, TimeMap } from '../../core/ChartModel';
import {
  BPMBeatSpan,
  BPMDetectCalculator,
  BPMDetectPersistence,
  previewBeatTimesForSegment,
  type BPMDetectMarker,
} from '../../core/BPMDetectModel';
import { EditorState } from '../EditorState';

function makeEditorState(bpm = 120): EditorState {
  const chart = ChartData.parse(
    JSON.stringify({
      meta: { version: 'Test', song: { title: 'TestSong', artist: 'A' } },
      time: [{ beat: [0, 0, 1], bpm }],
      note: [{ beat: [0, 0, 1], sound: 'song.ogg', vol: 100, offset: 0, type: 1 }],
    })
  );
  return new EditorState(chart, 'test.mc');
}

function makeMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe('BPMBeatSpan & BPMDetectCalculator', () => {
  it('parses integers, fractions, mixed fractions, decimals, and full-width characters', () => {
    expect(BPMBeatSpan.parse('4')).toBeCloseTo(4.0, 9);
    expect(BPMBeatSpan.parse('1')).toBeCloseTo(1.0, 9);
    expect(BPMBeatSpan.parse('1/2')).toBeCloseTo(0.5, 9);
    expect(BPMBeatSpan.parse('3/4')).toBeCloseTo(0.75, 9);
    expect(BPMBeatSpan.parse('1/3')).toBeCloseTo(1 / 3, 9);
    expect(BPMBeatSpan.parse('1:1/2')).toBeCloseTo(1.5, 9);
    expect(BPMBeatSpan.parse('0.25')).toBeCloseTo(0.25, 9);
    expect(BPMBeatSpan.parse('１／２')).toBeCloseTo(0.5, 9);

    expect(BPMBeatSpan.parse('0')).toBeNull();
    expect(BPMBeatSpan.parse('-1')).toBeNull();
    expect(BPMBeatSpan.parse('0/4')).toBeNull();
    expect(BPMBeatSpan.parse('1/0')).toBeNull();
    expect(BPMBeatSpan.parse('abc')).toBeNull();
  });

  it('adds beat spans with exact rational arithmetic and parses anchor beats', () => {
    expect(BPMBeatSpan.add('1/2', new Beat(32, 0, 1))?.label).toBe('32:1/2');
    expect(BPMBeatSpan.add('1/2', new Beat(32, 1, 2))?.label).toBe('33:0/1');
    expect(BPMBeatSpan.add('2/3', new Beat(0, 1, 3))?.label).toBe('1:0/1');
    expect(BPMBeatSpan.add('1:3/4', new Beat(4, 1, 4))?.label).toBe('6:0/1');

    expect(BPMBeatSpan.parseAnchorBeat('0')?.label).toBe('0:0/1');
    expect(BPMBeatSpan.parseAnchorBeat('32')?.label).toBe('32:0/1');
    expect(BPMBeatSpan.parseAnchorBeat('16:1/2')?.label).toBe('16:1/2');
    expect(BPMBeatSpan.parseAnchorBeat('１６：１／２')?.label).toBe('16:1/2');
    expect(BPMBeatSpan.parseAnchorBeat('-4')).toBeNull();
  });

  it('computes ordered segments, BPMs, preview beat times, and rounding candidates', () => {
    const m1: BPMDetectMarker = { id: 'm1', timeMs: 16_000, x: 128, w: 64, beatsFromPrev: '4' };
    const m2: BPMDetectMarker = { id: 'm2', timeMs: 17_600, x: 128, w: 64, beatsFromPrev: '4' };
    const m3: BPMDetectMarker = { id: 'm3', timeMs: 17_850, x: 128, w: 64, beatsFromPrev: '1/2' };

    const result = BPMDetectCalculator.compute([m3, m1, m2], new Beat(32, 0, 1));
    expect(result.ordered.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(result.beatsByID.get('m1')?.label).toBe('32:0/1');
    expect(result.beatsByID.get('m2')?.label).toBe('36:0/1');
    expect(result.beatsByID.get('m3')?.label).toBe('36:1/2');

    expect(result.segments).toHaveLength(2);
    expect(result.segments[0].bpm).toBeCloseTo(150.0, 6);
    expect(result.segments[1].bpm).toBeCloseTo(120.0, 6);

    const preview = previewBeatTimesForSegment(result.segments[0], 16.0, 17.6);
    expect(preview).toHaveLength(5);
    expect(preview[0]).toBeCloseTo(16.0, 6);
    expect(preview[4]).toBeCloseTo(17.6, 6);

    expect(BPMDetectCalculator.roundedCandidate(149.912)).toEqual({ value: 150, label: '150' });
    expect(BPMDetectCalculator.roundedCandidate(150.48)).toEqual({ value: 150.5, label: '150.5' });
    expect(BPMDetectCalculator.roundedCandidate(150.0)).toBeNull();
  });

  it('snaps 1st marker to existing TimeMap when requested and persists store data', () => {
    const tm = new TimeMap([{ beat: Beat.zero, bpm: 120 }]);
    const snapped = BPMDetectCalculator.snapFirstMarker(1.98, tm, 4);
    expect(snapped.beat.label).toBe('4:0/1');
    expect(snapped.timeMs).toBeCloseTo(2000.0, 6);

    const storage = makeMemoryStorage();
    const store = {
      version: 1,
      anchor: { m: 16, n: 1, d: 2 },
      markers: [{ id: 'a', timeMs: 8250, x: 100, w: 64, beatsFromPrev: '4' }],
      previewClick: true,
      snapFirstMarker: false,
    };
    expect(BPMDetectPersistence.save(store, 'song_a.mc::song.ogg', storage)).toBe(true);
    expect(BPMDetectPersistence.load('song_a.mc::song.ogg', storage)).toEqual(store);
  });
});

describe('EditorState BPM Detection Mode — Bug Fixes & UX Improvements', () => {
  it('defaults snapFirstMarker to OFF (free placement) and supports toggling ON', () => {
    const state = makeEditorState(120);
    state.enterBPMDetectMode();
    expect(state.bpmDetectMode).toBe(true);
    expect(state.bpmDetect.snapFirstMarker).toBe(false);

    // Free placement (default OFF): 1.99s stays at 1990ms (not snapped to 2000ms)
    const first = state.addBPMDetectMarker(1.99, 128);
    expect(first.timeMs).toBeCloseTo(1990.0, 4);

    // Clear and enable snapFirstMarker ON
    state.clearAllBPMMarkers();
    state.toggleBPMDetectSnapFirstMarker();
    expect(state.bpmDetect.snapFirstMarker).toBe(true);

    const snappedFirst = state.addBPMDetectMarker(1.99, 128);
    expect(snappedFirst.timeMs).toBeCloseTo(2000.0, 4);
    expect(state.bpmDetect.anchor.label).toBe('4:0/1');
  });

  it('Bug 1 fix: deleting the 1st marker preserves Beat alignment of remaining markers', () => {
    const state = makeEditorState(120);
    state.enterBPMDetectMode();
    const m1 = state.addBPMDetectMarker(2.0, 128); // anchor 4:0/1
    const m2 = state.addBPMDetectMarker(3.6, 128); // +4 beats -> 8:0/1
    const m3 = state.addBPMDetectMarker(5.2, 128); // +4 beats -> 12:0/1

    expect(state.bpmDetect.computed().beatsByID.get(m2.id)?.label).toBe('8:0/1');
    expect(state.bpmDetect.computed().beatsByID.get(m3.id)?.label).toBe('12:0/1');

    // Select and delete only m1
    state.bpmDetect.selectedIDs = new Set([m1.id]);
    expect(state.removeSelectedBPMMarkers()).toBe(1);

    // m2 is now first, and its Beat must remain 8:0/1 (NOT jump back to 4:0/1!)
    const calc = state.bpmDetect.computed();
    expect(calc.ordered.map((m) => m.id)).toEqual([m2.id, m3.id]);
    expect(state.bpmDetect.anchor.label).toBe('8:0/1');
    expect(calc.beatsByID.get(m2.id)?.label).toBe('8:0/1');
    expect(calc.beatsByID.get(m3.id)?.label).toBe('12:0/1');
  });

  it('Bug 2 & 3 fix: pinch-cancel restores both timeMs and anchor without corrupting history', () => {
    const state = makeEditorState(120);
    state.enterBPMDetectMode();
    state.toggleBPMDetectSnapFirstMarker(); // ON so dragging 1st marker mutates anchor
    const m1 = state.addBPMDetectMarker(2.0, 128); // snapped to 4:0/1 (2000ms)
    expect(state.bpmDetect.anchor.label).toBe('4:0/1');

    const size = { width: 400, height: 800 };
    const g = state.geo(size.width, size.height);
    const startPt = { x: g.px(m1.x), y: g.py(2.0) - 8 };
    const movedPt = { x: startPt.x, y: startPt.y - 120 }; // drag upward in time

    state.laneTouch(startPt, startPt, size, 'began');
    state.laneTouch(startPt, movedPt, size, 'changed');
    expect(state.bpmDetect.markers[0].timeMs).not.toBeCloseTo(2000.0, 1);

    // Pinch starts mid-drag -> cancelLaneTouch restores timeMs AND anchor!
    state.cancelLaneTouch();
    expect(state.bpmDetect.markers[0].timeMs).toBeCloseTo(2000.0, 4);
    expect(state.bpmDetect.anchor.label).toBe('4:0/1');
  });

  it('Bug 4 fix: Undo/Redo in BPM Detect Mode only affects markers, never the hidden main chart', () => {
    const state = makeEditorState(120);
    // Add a note on the main chart first (pushes main Undo)
    state.pushUndo();
    state.chart.times.push({ beat: new Beat(8, 0, 1), bpm: 140 });
    state.chartChanged();
    expect(state.chart.times).toHaveLength(2);

    state.enterBPMDetectMode();
    state.addBPMDetectMarker(1.0, 128);
    state.addBPMDetectMarker(2.6, 128);
    expect(state.bpmDetect.markers).toHaveLength(2);

    // Undo in BPM Detect Mode removes 2nd marker, leaving main chart untouched
    state.undo();
    expect(state.bpmDetect.markers).toHaveLength(1);
    expect(state.chart.times).toHaveLength(2);

    // Redo restores 2nd marker
    state.redo();
    expect(state.bpmDetect.markers).toHaveLength(2);
    expect(state.chart.times).toHaveLength(2);
  });

  it('Bug 5 fix: previewClick with nothing selected schedules clicks across ALL valid segments', () => {
    const state = makeEditorState(120);
    state.enterBPMDetectMode();
    state.addBPMDetectMarker(1.0, 128);
    state.addBPMDetectMarker(2.6, 128); // seg 1: 4 beats / 1.6s = 150 BPM (spb = 0.4s)
    state.addBPMDetectMarker(4.6, 128); // seg 2: 4 beats / 2.0s = 120 BPM (spb = 0.5s)
    state.bpmDetect.selectedIDs = new Set(); // nothing selected
    state.toggleBPMDetectPreviewClick();

    const times = state.bpmDetectKeySoundTimes();
    // Should contain beats from seg 1 (e.g. 1.4s, 1.8s, 2.2s) AND seg 2 (e.g. 3.1s, 3.6s, 4.1s)
    expect(times.some((t) => Math.abs(t - 1.4) < 1e-4)).toBe(true);
    expect(times.some((t) => Math.abs(t - 3.1) < 1e-4)).toBe(true);
    expect(times.some((t) => Math.abs(t - 4.1) < 1e-4)).toBe(true);
  });

  it('UX 1–5: Note tool drag does not scroll viewSec, remove drag-cancels, and ms nudge / anchor / rounded commit work', () => {
    const state = makeEditorState(120);
    state.clampChartRange = false;
    state.enterBPMDetectMode();
    state.bpmDetect.viewSec = 2.0;

    // Consistent with normal Edit mode: dragging empty space while Note tool is active
    // does NOT scroll viewSec and does NOT place a marker.
    const size = { width: 400, height: 800 };
    const startPt = { x: 200, y: 400 };
    const dragPt = { x: 200, y: 500 };
    state.laneTouch(startPt, startPt, size, 'began');
    state.laneTouch(startPt, dragPt, size, 'changed');
    state.laneTouch(startPt, dragPt, size, 'ended');
    expect(state.bpmDetect.markers).toHaveLength(0);
    expect(state.bpmDetect.viewSec).toBeCloseTo(2.0, 4);

    // Sliding finger away in remove tool cancels deletion
    const temp = state.addBPMDetectMarker(2.0, 128);
    state.bpmDetect.tool = 'remove';
    const g = state.geo(size.width, size.height);
    const hitPt = { x: g.px(temp.x), y: g.py(2.0) - 7.5 * g.noteScale };
    state.laneTouch(hitPt, { x: hitPt.x + 60, y: hitPt.y }, size, 'ended');
    expect(state.bpmDetect.markers).toHaveLength(1);
    state.laneTouch(hitPt, hitPt, size, 'ended');
    expect(state.bpmDetect.markers).toHaveLength(0);
    state.bpmDetect.tool = 'note';

    // Place 2 markers, nudge ms, edit anchor beat, and commit rounded BPM
    state.addBPMDetectMarker(10.0, 128);
    state.addBPMDetectMarker(11.602, 128); // 4 beats / 1.602s = 149.8127 BPM -> rounds to 150
    expect(state.nudgeFocusedBPMMarker(-2)).toBe(true);
    expect(state.bpmDetectFocusedMarker()?.marker.timeMs).toBeCloseTo(11600, 4);

    expect(state.updateBPMDetectAnchorBeat('32:0/1')).toBe(true);
    expect(state.bpmDetect.anchor.label).toBe('32:0/1');

    // Commit to BPM list and verify Undo after leaving BPM Detect Mode
    expect(state.commitSelectedBPMSegment(150)).toBe(true);
    expect(state.chart.times.some((t) => t.beat.label === '32:0/1' && Math.abs(t.bpm - 150) < 1e-6)).toBe(true);

    state.leaveBPMDetectMode();
    expect(state.bpmDetectMode).toBe(false);
    state.undo();
    expect(state.chart.times.some((t) => t.beat.label === '32:0/1')).toBe(false);
  });

  it('Edge cases: prepend anchor sync, width slider Undo/Redo, and high-BPM preview stride/limit', () => {
    const state = makeEditorState(120);
    state.enterBPMDetectMode();

    // Prepend with snapFirstMarker OFF updates anchor consistently
    const first = state.addBPMDetectMarker(2.0, 128);
    expect(state.bpmDetect.anchor.label).toBe('4:0/1');
    const earlier = state.addBPMDetectMarker(1.0, 128);
    expect(earlier.timeMs).toBeCloseTo(1000, 4);
    expect(state.bpmDetect.anchor.label).toBe('2:0/1');
    expect(state.bpmDetect.computed().ordered.map((m) => m.id)).toEqual([earlier.id, first.id]);

    // Width slider Undo / Redo
    state.bpmDetect.selectedIDs = new Set([first.id]);
    const origW = state.bpmDetect.markers.find((m) => m.id === first.id)!.w;
    state.widthSliderBegan();
    state.widthSliderMoved(120);
    state.widthSliderEnded();
    const updatedW = state.bpmDetect.markers.find((m) => m.id === first.id)!.w;
    expect(updatedW).toBe(state.snapWidth(120));
    state.undo();
    expect(state.bpmDetect.markers.find((m) => m.id === first.id)!.w).toBe(origW);
    state.redo();
    expect(state.bpmDetect.markers.find((m) => m.id === first.id)!.w).toBe(updatedW);

    // High-BPM preview beats (> 512 beats) do not disappear
    const fastSeg = {
      id: 'fast',
      index: 0,
      fromID: 'a',
      toID: 'b',
      fromBeat: Beat.zero,
      toBeat: new Beat(4, 0, 1),
      fromMs: 0,
      toMs: 133.333,
      spanBeats: 4,
      spanText: '4',
      bpm: 1800,
    };
    const strided = previewBeatTimesForSegment(fastSeg, 0, 25, 512, true);
    expect(strided.length).toBeGreaterThan(0);
    expect(strided.length).toBeLessThanOrEqual(512);
    const cappedSE = previewBeatTimesForSegment(fastSeg, 0, 25, 4096, false);
    expect(cappedSE.length).toBeGreaterThan(512);
  });
});
