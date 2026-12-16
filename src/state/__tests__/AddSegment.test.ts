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

function makeTwoSlidesState() {
  const st = new EditorState();
  st.editing = true;
  st.gridAlign = false;
  st.snapDen = 4;
  st.chart.notes = [
    {
      id: 101,
      beat: new Beat(1, 0, 1),
      x: 80,
      w: 40,
      type: 0,
      segs: [{ beat: new Beat(2, 0, 1), x: 40 }],
      extra: {},
    },
    {
      id: 202,
      beat: new Beat(4, 0, 1),
      x: 160,
      w: 40,
      type: 0,
      segs: [{ beat: new Beat(2, 0, 1), x: -20 }],
      extra: {},
    },
  ];
  return st;
}

describe('Add segment tool', () => {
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

  it('rejects extending past tail beat (extension belongs to Slide modify)', () => {
    const st = makeSlideState();
    expect(st.insertSegAt(0, new Beat(5, 0, 1), 120)).toBe(false);
    expect(st.chart.notes[0].segs).toHaveLength(1);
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

  it('inserts seg on tap between head and tail, then drags that seg like Slide modify', () => {
    const st = makeTwoSlidesState();
    st.selectedIDs = new Set([101]);
    st.tool = 'addSegment';
    expect(st.modifySlideID).toBe(101);

    const size = { width: 400, height: 800 };
    const g = st.geo(size.width, size.height);

    const tapPt = { x: g.px(100), y: g.py(2) };
    st.laneTouch(tapPt, tapPt, size, 'began');
    st.laneTouch(tapPt, tapPt, size, 'ended');
    expect(st.chart.notes[0].segs).toHaveLength(2);
    expect(st.chart.notes[0].segs[0].beat.equals(new Beat(1, 0, 1))).toBe(true);
    expect(st.chart.notes[0].segs[0].x).toBe(20);

    const dragStart = { x: g.px(100), y: g.py(2) };
    const dragEnd = { x: g.px(150), y: g.py(2) };
    st.laneTouch(dragStart, dragStart, size, 'began');
    expect(st.modifySegIndex).toBe(0);
    st.laneTouch(dragStart, dragEnd, size, 'changed');
    st.laneTouch(dragStart, dragEnd, size, 'ended');
    expect(st.modifySegIndex).toBeNull();
    expect(st.chart.notes[0].segs[0].x).toBe(70);

    st.undo();
    expect(st.chart.notes[0].segs[0].x).toBe(20);
    st.undo();
    expect(st.chart.notes[0].segs).toHaveLength(1);
  });

  it('switches selection when tapping another slide at or after tail beat, and deselects on empty past tail', () => {
    const st = makeTwoSlidesState();
    st.selectedIDs = new Set([101]);
    st.tool = 'addSegment';

    const size = { width: 400, height: 800 };
    const g = st.geo(size.width, size.height);

    const otherHead = { x: g.px(160), y: g.py(4) };
    st.laneTouch(otherHead, otherHead, size, 'began');
    st.laneTouch(otherHead, otherHead, size, 'ended');
    expect(st.modifySlideID).toBe(202);
    expect(st.chart.notes[0].segs).toHaveLength(1);

    const emptyAfterTail = { x: g.px(100), y: g.py(7) };
    st.laneTouch(emptyAfterTail, emptyAfterTail, size, 'began');
    st.laneTouch(emptyAfterTail, emptyAfterTail, size, 'ended');
    expect(st.modifySlideID).toBeNull();
    expect(st.chart.notes[1].segs).toHaveLength(1);
  });

  it('deselects when tapping empty space before head with addSegPromoteHead off, promotes when on', () => {
    const st = makeTwoSlidesState();
    st.selectedIDs = new Set([202]);
    st.tool = 'addSegment';
    expect(st.modifySlideID).toBe(202);

    const size = { width: 400, height: 800 };
    const g = st.geo(size.width, size.height);

    const slide1Head = { x: g.px(80), y: g.py(1) };
    st.laneTouch(slide1Head, slide1Head, size, 'began');
    st.laneTouch(slide1Head, slide1Head, size, 'ended');
    expect(st.modifySlideID).toBe(101);

    const emptyBeforeHead = { x: g.px(60), y: g.py(0.5) };
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'began');
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'ended');
    expect(st.modifySlideID).toBeNull();
    expect(st.chart.notes[0].beat.equals(new Beat(1, 0, 1))).toBe(true);

    st.selectModifySlide(101);
    st.addSegPromoteHead = true;
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'began');
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'ended');
    expect(st.chart.notes[0].beat.equals(new Beat(0, 2, 4))).toBe(true);
    expect(st.chart.notes[0].segs).toHaveLength(2);
  });

  it('switches selection when another slide starts on the exact same beat as current tail', () => {
    const st = makeTwoSlidesState();

    st.chart.notes[1].beat = new Beat(3, 0, 1);
    st.selectedIDs = new Set([101]);
    st.tool = 'addSegment';

    const size = { width: 400, height: 800 };
    const g = st.geo(size.width, size.height);
    const otherHead = { x: g.px(160), y: g.py(3) };
    st.laneTouch(otherHead, otherHead, size, 'began');
    st.laneTouch(otherHead, otherHead, size, 'ended');
    expect(st.modifySlideID).toBe(202);
    expect(st.chart.notes[0].segs).toHaveLength(1);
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

  it('expands note and seg hit tolerances only when compactLayout is enabled', () => {
    const st = makeSlideState();
    st.chart.notes.push({
      id: 303,
      beat: new Beat(2, 0, 1),
      x: 180,
      w: 40,
      segs: [],
      extra: {},
    });
    const size = { width: 400, height: 800 };
    const g = st.geo(size.width, size.height);

    const tapBarY = g.py(2) - 8;
    const nearTap = { x: g.px(180), y: tapBarY - 18 };
    st.compactLayout = false;
    expect(st.hitNote(nearTap, g)).toBeNull();
    st.compactLayout = true;
    expect(st.hitNote(nearTap, g)).toBe(1);

    const segPt = { x: g.px(140) + 32, y: g.py(4) };
    st.editing = true;
    st.tool = 'slideModify';
    st.compactLayout = false;
    st.laneTouch(segPt, segPt, size, 'began');
    expect(st.modifySlideID).toBeNull();
    st.laneTouch(segPt, segPt, size, 'ended');

    st.compactLayout = true;
    st.laneTouch(segPt, segPt, size, 'began');
    expect(st.modifySlideID).toBe(101);
    st.laneTouch(segPt, segPt, size, 'ended');

    st.compactLayout = false;
    expect(st.tapDragThreshold).toBe(10);
    st.compactLayout = true;
    expect(st.tapDragThreshold).toBe(18);
  });
});
