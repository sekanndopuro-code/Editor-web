import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { ChartData } from '../../core/ChartModel';
import { EditorState } from '../EditorState';

function makeState(): EditorState {
  const chart = ChartData.parse(
    JSON.stringify({
      meta: { version: 'Test', song: { title: 'EditReg', artist: 'A' } },
      time: [{ beat: [0, 0, 1], bpm: 120 }],
      note: [
        { beat: [1, 0, 1], x: 100, w: 32 },
        { beat: [2, 0, 1], x: 140, w: 32, seg: [{ beat: [1, 0, 1], x: 20 }] },
        { beat: [0, 0, 1], sound: 'song.ogg', vol: 100, offset: 0, type: 1 },
      ],
    })
  );
  return new EditorState(chart, 'editreg.mc');
}

describe('Edit state regression checks', () => {
  it('undo cancels uncommitted slideDraft head before popping prior edit history', () => {
    const state = makeState();
    state.editing = true;
    state.tool = 'slide';
    // Push one prior edit into undoStack
    state.pushUndo();
    const beforeUndoCount = state.undoCount;

    // Place only the slide head (draft not yet in chart.notes)
    state.slideDraft = { noteID: 999999, beat: Beat.ticks(4, 1), x: 120, w: 32 };
    state.undo();

    expect(state.slideDraft).toBeNull();
    expect(state.undoCount).toBe(beforeUndoCount);
  });

  it('leaveEdit clears orderIDs so old order highlights do not persist', () => {
    const state = makeState();
    state.editing = true;
    state.orderIDs = [state.chart.notes[1].id];
    state.leaveEdit();
    expect(state.orderIDs).toEqual([]);
  });

  it('zoomIn/zoomOut/pinchZoom emit UI updates when zoomLabel changes', () => {
    const state = makeState();
    let uiCount = 0;
    state.subscribeUI(() => {
      uiCount += 1;
    });
    state.zoomIn();
    expect(uiCount).toBeGreaterThanOrEqual(1);
    const afterIn = uiCount;
    state.zoomOut();
    expect(uiCount).toBeGreaterThan(afterIn);

    const beforePinch = uiCount;
    state.pinchZoom(state.visibleBeats, 2.0);
    expect(uiCount).toBeGreaterThan(beforePinch);
  });

  it('loadChartJSON discards stale width slider state without dropping new chart undo', () => {
    const state = makeState();
    state.editing = true;
    state.selectedIDs = new Set([state.chart.notes[0].id]);
    state.widthSliderBegan();
    state.widthSliderMoved(64);
    expect(state.undoCount).toBe(1);

    // Load a new chart while width slider was never ended
    state.loadChartJSON(
      JSON.stringify({
        meta: { version: 'New', song: { title: 'NewChart', artist: 'B' } },
        time: [{ beat: [0, 0, 1], bpm: 140 }],
        note: [{ beat: [1, 0, 1], x: 80, w: 40 }],
      }),
      'new.mc'
    );
    state.pushUndo();
    expect(state.undoCount).toBe(1);
    // Starting width slider on new chart should not drop the new chart's undo
    state.widthSliderBegan();
    expect(state.undoCount).toBe(1);
  });
});
