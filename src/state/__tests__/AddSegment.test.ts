import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { EditorState } from '../EditorState';

function makeSlideState() {
  const st = new EditorState();
  st.chart.notes = [
    {
      id: 101,
      beat: new Beat(2, 0, 1),
      x: 100,
      w: 40,
      type: 0,
      segs: [{ beat: new Beat(2, 0, 1), x: 40 }],
      extra: {},
    },
  ];
  return st;
}

describe('Add segment tool (Phase 1)', () => {
  it('inserts intermediate seg in chronological order and supports undo', () => {
    const st = makeSlideState();
    const ok = st.insertSegAt(0, new Beat(3, 0, 1), 120);
    expect(ok).toBe(true);
    expect(st.chart.notes[0].segs).toHaveLength(2);
    expect(st.chart.notes[0].segs[0].beat.equals(new Beat(1, 0, 1))).toBe(true);
    expect(st.chart.notes[0].segs[0].x).toBe(20);
    expect(st.chart.notes[0].segs[1].beat.equals(new Beat(2, 0, 1))).toBe(true);

    st.undo();
    expect(st.chart.notes[0].segs).toHaveLength(1);
  });

  it('rejects duplicate position on head or existing seg', () => {
    const st = makeSlideState();
    expect(st.insertSegAt(0, new Beat(2, 0, 1), 100)).toBe(false);
    expect(st.insertSegAt(0, new Beat(4, 0, 1), 140)).toBe(false);
  });

  it('blocks before-head insert by default, promotes head when addSegPromoteHead is true', () => {
    const st = makeSlideState();
    expect(st.insertSegAt(0, new Beat(1, 0, 1), 80)).toBe(false);

    st.addSegPromoteHead = true;
    expect(st.insertSegAt(0, new Beat(1, 0, 1), 80)).toBe(true);
    const n = st.chart.notes[0];
    expect(n.beat.equals(new Beat(1, 0, 1))).toBe(true);
    expect(n.x).toBe(80);
    expect(n.segs).toHaveLength(2);
    expect(n.segs[0].beat.equals(new Beat(1, 0, 1))).toBe(true);
    expect(n.segs[0].x).toBe(20);
    expect(n.segs[1].beat.equals(new Beat(3, 0, 1))).toBe(true);
    expect(n.segs[1].x).toBe(60);
  });

  it('preserves modifySlideID when switching between slideModify and addSegment', () => {
    const st = makeSlideState();
    st.selectedIDs = new Set([101]);
    st.tool = 'slideModify';
    expect(st.modifySlideID).toBe(101);
    st.tool = 'addSegment';
    expect(st.modifySlideID).toBe(101);
    st.tool = 'note';
    expect(st.modifySlideID).toBeNull();
  });
});
