import { describe, expect, it } from 'vitest';
import { Beat } from '../../core/Beat';
import { EditorState } from '../EditorState';

function makeEditorWithSlides() {
  const st = new EditorState();
  st.editing = true;
  st.gridAlign = false;
  st.snapDen = 4;
  st.viewBeat = 0;
  st.chart.notes = [
    {
      id: 101,
      beat: new Beat(1, 0, 1),
      x: 60,
      w: 36,
      type: 0,
      segs: [{ beat: new Beat(1, 0, 1), x: 0 }],
      extra: {},
    },
    {
      id: 202,
      beat: new Beat(2, 0, 1),
      x: 60,
      w: 36,
      type: 0,
      // 同一拍で横に伸びる水平セグメント
      segs: [{ beat: new Beat(0, 0, 1), x: 120 }],
      extra: {},
    },
    {
      id: 303,
      beat: new Beat(3, 0, 1),
      x: 180,
      w: 36,
      type: 0,
      segs: [],
      extra: {},
    },
  ];
  return st;
}

describe('Order select, Time range, Slide draft, and Hold deselect frame redraws', () => {
  const size = { width: 400, height: 800 };

  it('emits frame redraw on orderTap select, horizontal segment hit, and reset', () => {
    const st = makeEditorWithSlides();
    st.tool = 'order';
    const g = st.geo(size.width, size.height);

    let frames = 0;
    st.subscribeFrame(() => {
      frames += 1;
    });

    // 1つ目のスライドを選択
    const p1 = { x: g.px(60), y: g.py(1.5) };
    st.laneTouch(p1, p1, size, 'began');
    st.laneTouch(p1, p1, size, 'ended');
    expect(st.orderIDs).toEqual([101]);
    expect(frames).toBe(1);

    // 2つ目のスライドの水平セグメント中央をタップして選択
    const pHoriz = { x: g.px(120), y: g.py(2) };
    st.laneTouch(pHoriz, pHoriz, size, 'began');
    st.laneTouch(pHoriz, pHoriz, size, 'ended');
    expect(st.orderIDs).toEqual([101, 202]);
    expect(frames).toBe(2);

    // 空きスペースをタップしてリセット
    const pEmpty = { x: g.px(230), y: g.py(0.5) };
    st.laneTouch(pEmpty, pEmpty, size, 'began');
    st.laneTouch(pEmpty, pEmpty, size, 'ended');
    expect(st.orderIDs).toEqual([]);
    expect(frames).toBe(3);
  });

  it('emits frame redraw on Time range start, end, and restart', () => {
    const st = makeEditorWithSlides();
    st.beginSelectRange();
    const g = st.geo(size.width, size.height);

    let frames = 0;
    st.subscribeFrame(() => {
      frames += 1;
    });

    // 始点タップ
    const pStart = { x: g.px(128), y: g.py(1) };
    st.laneTouch(pStart, pStart, size, 'began');
    st.laneTouch(pStart, pStart, size, 'ended');
    expect(st.rangeStart?.equals(new Beat(1, 0, 1))).toBe(true);
    expect(st.rangeEnd).toBeNull();
    expect(frames).toBe(1);

    // 終点タップ
    const pEnd = { x: g.px(128), y: g.py(3) };
    st.laneTouch(pEnd, pEnd, size, 'began');
    st.laneTouch(pEnd, pEnd, size, 'ended');
    expect(st.rangeEnd?.equals(new Beat(3, 0, 1))).toBe(true);
    expect(st.selectedIDs.size).toBe(3);
    expect(frames).toBe(2);

    // Time range 中に再度 beginSelectRange() しても範囲クリアが再描画される
    st.beginSelectRange();
    expect(st.rangeStart).toBeNull();
    expect(st.rangeEnd).toBeNull();
    expect(frames).toBe(3);
  });

  it('emits frame redraw when placing slide draft head', () => {
    const st = makeEditorWithSlides();
    st.tool = 'slide';
    const g = st.geo(size.width, size.height);

    let frames = 0;
    st.subscribeFrame(() => {
      frames += 1;
    });

    const pHead = { x: g.px(220), y: g.py(0.5) };
    st.laneTouch(pHead, pHead, size, 'began');
    st.laneTouch(pHead, pHead, size, 'ended');
    expect(st.slideDraft).not.toBeNull();
    expect(frames).toBe(1);
  });

  it('cancels note, wipe, and slide placement when the finger slides past tapDragThreshold', () => {
    const st = makeEditorWithSlides();
    const g = st.geo(size.width, size.height);
    const initialCount = st.chart.notes.length;

    const start = { x: g.px(220), y: g.py(0.5) };
    const slid = { x: start.x + 30, y: start.y };

    // note: スライドして離すとキャンセル
    st.tool = 'note';
    st.laneTouch(start, start, size, 'began');
    st.laneTouch(start, slid, size, 'changed');
    st.laneTouch(start, slid, size, 'ended');
    expect(st.chart.notes.length).toBe(initialCount);

    // wipe: 一度大きく滑らせてから戻して離してもキャンセル
    st.tool = 'wipe';
    st.laneTouch(start, start, size, 'began');
    st.laneTouch(start, slid, size, 'changed');
    st.laneTouch(start, start, size, 'ended');
    expect(st.chart.notes.length).toBe(initialCount);

    // slide: 始点置きもスライドでキャンセル
    st.tool = 'slide';
    st.laneTouch(start, start, size, 'began');
    st.laneTouch(start, slid, size, 'changed');
    st.laneTouch(start, slid, size, 'ended');
    expect(st.slideDraft).toBeNull();
    expect(st.chart.notes.length).toBe(initialCount);
  });
});
