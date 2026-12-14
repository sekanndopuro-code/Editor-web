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
      segs: [{ beat: new Beat(2, 0, 1), x: 40 }], // 絶対拍 4, 絶対 x 140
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
      segs: [{ beat: new Beat(2, 0, 1), x: 40 }], // 絶対拍 3, 絶対 x 120
      extra: {},
    },
    {
      id: 202,
      beat: new Beat(4, 0, 1),
      x: 160,
      w: 40,
      type: 0,
      segs: [{ beat: new Beat(2, 0, 1), x: -20 }], // 絶対拍 6, 絶対 x 140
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

    // 1) 始点(beat 1)〜終点(beat 3)の間をタップ → beat 2 に中継点追加
    const tapPt = { x: g.px(100), y: g.py(2) };
    st.laneTouch(tapPt, tapPt, size, 'began');
    st.laneTouch(tapPt, tapPt, size, 'ended');
    expect(st.chart.notes[0].segs).toHaveLength(2);
    expect(st.chart.notes[0].segs[0].beat.equals(new Beat(1, 0, 1))).toBe(true);
    expect(st.chart.notes[0].segs[0].x).toBe(20); // 100 - 80

    // 2) 追加した中継点をそのままドラッグして横移動 (100 -> 150)
    const dragStart = { x: g.px(100), y: g.py(2) };
    const dragEnd = { x: g.px(150), y: g.py(2) };
    st.laneTouch(dragStart, dragStart, size, 'began');
    expect(st.modifySegIndex).toBe(0);
    st.laneTouch(dragStart, dragEnd, size, 'changed');
    st.laneTouch(dragStart, dragEnd, size, 'ended');
    expect(st.modifySegIndex).toBeNull();
    expect(st.chart.notes[0].segs[0].x).toBe(70); // 150 - 80

    // 3) Undo で移動が戻り、もう1回 Undo で追加自体が戻る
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

    // 1) 終点(beat 3)より後ろにある別スライド(202, beat 4, x 160)の始点をタップ → 延長せず選択移動
    const otherHead = { x: g.px(160), y: g.py(4) };
    st.laneTouch(otherHead, otherHead, size, 'began');
    st.laneTouch(otherHead, otherHead, size, 'ended');
    expect(st.modifySlideID).toBe(202);
    expect(st.chart.notes[0].segs).toHaveLength(1); // スライド 101 は延長されない

    // 2) スライド 202 の終点(beat 6)より後ろの空きスペースをタップ → 延長せず選択解除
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

    // 始点(beat 4)より前の別スライド(101, beat 1, x 80)をタップ → 選択移動
    const slide1Head = { x: g.px(80), y: g.py(1) };
    st.laneTouch(slide1Head, slide1Head, size, 'began');
    st.laneTouch(slide1Head, slide1Head, size, 'ended');
    expect(st.modifySlideID).toBe(101);

    // スライド 101 の始点(beat 1)より前の空きスペース(beat 0.5)をタップ (promote=false) → 選択解除
    const emptyBeforeHead = { x: g.px(60), y: g.py(0.5) };
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'began');
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'ended');
    expect(st.modifySlideID).toBeNull();
    expect(st.chart.notes[0].beat.equals(new Beat(1, 0, 1))).toBe(true);

    // promote=true にすると始点繰り上げ
    st.selectModifySlide(101);
    st.addSegPromoteHead = true;
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'began');
    st.laneTouch(emptyBeforeHead, emptyBeforeHead, size, 'ended');
    expect(st.chart.notes[0].beat.equals(new Beat(0, 2, 4))).toBe(true);
    expect(st.chart.notes[0].segs).toHaveLength(2);
  });


  it('switches selection when another slide starts on the exact same beat as current tail', () => {
    const st = makeTwoSlidesState();
    // スライド 202 の始点をスライド 101 の終点(beat 3)と同じ拍に配置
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

    // Tap note at beat 2, x=180: 18px above bar center misses on tablet (tolY=14) but hits on phone (tolY=21)
    const tapBarY = g.py(2) - 8;
    const nearTap = { x: g.px(180), y: tapBarY - 18 };
    st.compactLayout = false;
    expect(st.hitNote(nearTap, g)).toBeNull();
    st.compactLayout = true;
    expect(st.hitNote(nearTap, g)).toBe(1);

    // Slide seg at beat 4, x=140: 32px away misses on tablet (reach=26) but grabs seg on phone (reach=38)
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

    // Tap vs drag threshold: 14px jitter counts as drag on tablet (>10) but tap on phone (<=18)
    st.compactLayout = false;
    expect(st.tapDragThreshold).toBe(10);
    st.compactLayout = true;
    expect(st.tapDragThreshold).toBe(18);
  });
});
