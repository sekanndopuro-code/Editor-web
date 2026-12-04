import { describe, expect, it } from 'vitest';
import { makeSlideBeat, SlideChart } from '../SlideCore';
import { collectSlideGeometry, FloatVertexBuffer } from '../SlideGeometry';
import { SlidePlane } from '../SlideLayout';

describe('SlideGeometry & SlidePlane WebGL2 parity', () => {
  it('matches projectionMatrix3D() with screen(X, Y) across corners', () => {
    const plane = new SlidePlane(1080, 810);
    const mat = plane.projectionMatrix3D();
    const samples: [number, number][] = [
      [0, 0],
      [plane.fieldWidth, 0],
      [plane.fieldWidth * 0.5, 540],
      [23, 1080],
      [plane.fieldWidth - 23, 1080],
    ];
    for (const [X, Y] of samples) {
      const lx = X;
      const ly = SlidePlane.planeHeight - Y;
      const cx = mat[0] * lx + mat[4] * ly + mat[12];
      const cy = mat[1] * lx + mat[5] * ly + mat[13];
      const cw = mat[3] * lx + mat[7] * ly + mat[15];
      const sx = ((cx / cw) + 1) * 0.5 * plane.width;
      const sy = (1 - cy / cw) * 0.5 * plane.height;
      const expected = plane.screen(X, Y);
      expect(sx).toBeCloseTo(expected.x, 2);
      expect(sy).toBeCloseTo(expected.y, 2);
    }
  });

  it('preserves non-monotone (future -> past -> future) slide segments without dropping backward segs', () => {
    const chart = SlideChart.create({
      title: 'non-monotone',
      offsetMs: 0,
      times: [{ beat: makeSlideBeat(0), bpm: 120 }],
      effects: [],
      notes: [
        {
          beat: makeSlideBeat(1),
          x: 80,
          w: 40,
          segs: [
            { beat: makeSlideBeat(2), x: 60 }, // forward to beat 3
            { beat: makeSlideBeat(1), x: 20 }, // backward to beat 2 (future -> past!)
            { beat: makeSlideBeat(3), x: 100 }, // forward to beat 4
          ],
        },
      ],
    })!;
    const note = chart.notes[0];
    expect(note.pMonotone).toBe(false);
    expect(note.hasDecor).toBe(true);

    const buf = new FloatVertexBuffer(256);
    const holding = new Set<number>();
    const res = collectSlideGeometry(note, chart.pNow(500), 10, 1440, false, buf, holding);
    // All 3 segments (forward, backward, forward) must be emitted!
    expect(res.emittedQuads).toBe(3);
    expect(buf.count).toBe(3 * 36);
    expect(res.headCap).not.toBeNull();
  });

  it('reproduces float32 cumulative-length quantization tremble & holding head cap on very long slide', () => {
    // High-BPM / high-scroll long slide where cumulative length exceeds 2^23 float32 ULP steps
    const segs = [];
    for (let i = 1; i <= 20; i++) {
      segs.push({ beat: makeSlideBeat(10000 + i, 0, 16), x: (i % 2 === 0 ? 40 : -40) });
    }
    const chart = SlideChart.create({
      title: 'float32-gimmick',
      offsetMs: 0,
      times: [{ beat: makeSlideBeat(0), bpm: 120 }],
      effects: [{ beat: makeSlideBeat(0), scroll: 500 }],
      notes: [{ beat: makeSlideBeat(1), x: 128, w: 64, segs }],
    })!;
    const note = chart.notes[0];
    note.state = 5; // holding
    const pMid = chart.pNow(note.startMs + 5_000_250);
    const buf = new FloatVertexBuffer(512);
    const holding = new Set<number>();
    const res = collectSlideGeometry(note, pMid, 10, 1440, false, buf, holding);
    expect(holding.has(note.index)).toBe(true);
    expect(res.headCap).not.toBeNull();
    // Quantized float32 cutLen32 differs from float64 nowLen64, causing non-zero tremble offset on headCap.cy
    expect(Math.abs(res.headCap!.cy - SlidePlane.planeHeight)).toBeGreaterThan(0);
  });

  it('supports FloatVertexBuffer.append, pushSolidCircle, and pushSolidRing for batched WebGL2 rendering', () => {
    const a = new FloatVertexBuffer(64);
    const b = new FloatVertexBuffer(64);
    a.pushSolidRect(0, 0, 10, 10, 1, 1, 1, 1);
    b.pushSolidCircle(50, 50, 18, 1, 0.2, 0.2, 0.45);
    b.pushSolidRing(50, 50, 16, 20, 1, 1, 1, 0.9);
    const prevA = a.count;
    const prevB = b.count;
    expect(prevB).toBe(24 * 18 + 24 * 36);
    a.append(b);
    expect(a.count).toBe(prevA + prevB);
    expect(a.data[prevA]).toBeCloseTo(50, 5);
  });

  it('batches multi-touch moves with runFollow=false followed by a single follow()', async () => {
    const { SlideEngine } = await import('../SlideCore');
    const chart = SlideChart.create({
      title: 'batch-touch',
      offsetMs: 0,
      times: [{ beat: makeSlideBeat(0), bpm: 120 }],
      effects: [],
      notes: [
        { beat: makeSlideBeat(1), x: 64, w: 40, segs: [{ beat: makeSlideBeat(2), x: 0 }] },
        { beat: makeSlideBeat(1), x: 192, w: 40, segs: [{ beat: makeSlideBeat(2), x: 0 }] },
      ],
    })!;
    const eng = new SlideEngine(chart, 2);
    eng.areaWidth = 255;
    eng.fieldWidth = 255;
    eng.touchBegan(1, 64, 500, false);
    eng.touchBegan(2, 192, 500, false);
    eng.follow(500);
    expect(eng.activeTouches).toBe(2);
    expect(chart.notes[0].holding).toBe(true);
    expect(chart.notes[1].holding).toBe(true);

    eng.touchMoved(1, 65, 650, false);
    eng.touchMoved(2, 191, 650, false);
    eng.follow(650);
    expect(eng.score.combo).toBeGreaterThanOrEqual(4);
  });

  it('ignores all manual touches and follow() calls during AutoPlay', async () => {
    const { SlideEngine } = await import('../SlideCore');
    const chart = SlideChart.create({
      title: 'autoplay-ignore-touch',
      offsetMs: 0,
      times: [{ beat: makeSlideBeat(0), bpm: 120 }],
      effects: [],
      notes: [
        { beat: makeSlideBeat(1), x: 64, w: 40, segs: [{ beat: makeSlideBeat(2), x: 0 }] },
        { beat: makeSlideBeat(2), x: 192, w: 40, segs: [] },
      ],
    })!;
    const eng = new SlideEngine(chart, 2);
    eng.areaWidth = 255;
    eng.fieldWidth = 255;
    eng.setAutoPlay(true);

    // Manual touch before note should not register or judge
    eng.touchBegan(1, 64, 480, false);
    eng.follow(480);
    expect(eng.activeTouches).toBe(0);
    expect(chart.notes[0].judged).toBe(false);

    // AutoPlay hits slide at 500ms; manual touch/release elsewhere must NOT break AutoPlay hold
    eng.update(500);
    expect(chart.notes[0].holding).toBe(true);
    eng.touchBegan(1, 200, 600, false);
    eng.touchMoved(1, 210, 600, false);
    eng.follow(600);
    eng.touchEnded(1, 210, 620, false);
    eng.follow(620);
    expect(eng.activeTouches).toBe(0);
    expect(chart.notes[0].holding).toBe(true);
  });
});
