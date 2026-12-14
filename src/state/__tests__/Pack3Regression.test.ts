import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { ChartData } from '../../core/ChartModel';
import { EditorState } from '../EditorState';

describe('Pack 3 spatial query & audio recovery regression checks', () => {
  it('selectNotes and orderTap run fast via NoteIndex on 15,000-note charts', () => {
    const rawNotes: object[] = [];
    for (let i = 0; i < 15000; i++) {
      if (i % 5 === 0) {
        rawNotes.push({
          beat: [Math.floor(i / 4), i % 4, 4],
          x: 100,
          w: 40,
          seg: [{ beat: [1, 0, 2], x: 40 }],
        });
      } else {
        rawNotes.push({ beat: [Math.floor(i / 4), i % 4, 4], x: 140, w: 32 });
      }
    }
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { version: 'Test', song: { title: 'Pack3Scale', artist: 'A' } },
        time: [{ beat: [0, 0, 1], bpm: 120 }],
        note: rawNotes,
      })
    );
    const state = new EditorState(chart, 'pack3.mc');
    state.editing = true;
    state.setViewBeat(100);
    const g = state.geo(400, 820);

    const t0 = performance.now();
    state.selectNotes(Beat.ticks(100, 1), Beat.ticks(104, 1));
    expect(state.selectedIDs.size).toBe(17);

    // Tap the slide at beat 100 (x=100)
    const hitPt = { x: g.px(100), y: g.py(100) };
    for (let k = 0; k < 50; k++) {
      state.orderTap(hitPt, g);
    }
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(200);
  });
});
