import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { ChartData } from '../../core/ChartModel';
import { EditorState } from '../EditorState';

function makeState(): EditorState {
  const notes: object[] = [];
  for (let i = 0; i < 40; i++) {
    notes.push({ beat: [i * 2, 0, 1], x: 100, w: 32 });
  }
  notes.push({ beat: [0, 0, 1], sound: 'song.ogg', vol: 100, offset: 0, type: 1 });
  const chart = ChartData.parse(
    JSON.stringify({
      meta: { version: 'Test', song: { title: 'Pack1Test', artist: 'A' } },
      time: [{ beat: [0, 0, 1], bpm: 120 }],
      note: notes,
    })
  );
  return new EditorState(chart, 'pack1.mc');
}

describe('Pack 1 regression checks', () => {
  it('commitSelectedBPMSegment({ useRounded }) uses live segment at current viewSec', () => {
    const state = makeState();
    state.enterBPMDetectMode();
    state.addBPMDetectMarker(0, 128);
    state.addBPMDetectMarker(2.002, 128);
    state.addBPMDetectMarker(4.0, 128);
    state.addBPMDetectMarker(5.5, 128);
    state.bpmDetect.selectedIDs = new Set();

    state.setBPMDetectViewSec(4.75);
    expect(state.commitSelectedBPMSegment({ useRounded: true })).toBe(true);
    const committed = state.chart.times.find((t) => Math.abs(t.bpm - 160) < 0.01);
    expect(committed).toBeDefined();
  });

  it('visibleNoteIndices keeps in-place moved notes visible during drag', () => {
    const state = makeState();
    state.editing = true;
    state.setViewBeat(0);

    const farNote = state.chart.notes.find((n) => n.beat.value === 40)!;
    state.selectedIDs = new Set([farNote.id]);
    const g = state.geo(360, 820);

    const farIndex = state.chart.notes.findIndex((n) => n.id === farNote.id);
    expect(state.visibleNoteIndices(g)).not.toContain(farIndex);

    (state as unknown as { beginMove: (b: Beat) => void }).beginMove(farNote.beat);
    farNote.beat = Beat.ticks(1, 1);
    expect(state.visibleNoteIndices(g)).toContain(farIndex);
  });
});
