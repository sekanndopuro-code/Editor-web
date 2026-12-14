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

  it('undo/redo restores partially-deleted selectedIDs and orderIDs without re-selecting manually deselected notes', () => {
    const state = makeState();
    state.editing = true;
    // Add a third slide note so we have 3 notes on the chart
    state.loadChartJSON(
      JSON.stringify({
        meta: { version: 'Test', song: { title: 'Test', artist: 'A' } },
        time: [{ beat: [0, 0, 1], bpm: 120 }],
        note: [
          { beat: [1, 0, 1], x: 64, w: 48, seg: [{ beat: [1, 0, 1], x: 20 }] },
          { beat: [2, 0, 1], x: 128, w: 48, seg: [{ beat: [1, 0, 1], x: 20 }] },
          { beat: [3, 0, 1], x: 192, w: 48, seg: [{ beat: [1, 0, 1], x: -20 }] },
        ],
      }),
      'test.mc'
    );
    const [n1, n2, n3] = state.chart.notes;
    state.selectedIDs = new Set([n1.id, n2.id, n3.id]);
    state.orderIDs = [n2.id, n1.id, n3.id];

    // Simulate join plugin deleting n2 & n3 while leaving n1 selected
    state.pushUndo();
    state.chart.notes = [n1];
    state.selectedIDs = new Set([n1.id]);
    state.chartChanged();
    expect(Array.from(state.selectedIDs)).toEqual([n1.id]);
    expect(state.orderIDs).toEqual([n1.id]);

    // Undo restores n2 & n3 along with their selection and original orderIDs
    state.undo();
    expect(state.selectedIDs).toEqual(new Set([n1.id, n2.id, n3.id]));
    expect(state.orderIDs).toEqual([n2.id, n1.id, n3.id]);

    // Redo prunes back to n1 only
    state.redo();
    expect(state.selectedIDs).toEqual(new Set([n1.id]));
    expect(state.orderIDs).toEqual([n1.id]);

    // Undo again restores all 3
    state.undo();
    expect(state.selectedIDs).toEqual(new Set([n1.id, n2.id, n3.id]));
    expect(state.orderIDs).toEqual([n2.id, n1.id, n3.id]);

    // Manually deselecting n1 before an unrelated edit + undo must not re-select n1
    state.selectedIDs = new Set([n1.id]);
    state.pushUndo();
    state.chart.notes = [...state.chart.notes, { ...n1, segs: [], x: 100, id: 99999 }];
    state.chartChanged();
    state.selectedIDs = new Set([n3.id]);
    state.undo();
    expect(state.selectedIDs).toEqual(new Set([n3.id]));
  });
});
