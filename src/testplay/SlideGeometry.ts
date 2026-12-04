// Exact port of SlideGameView.swift :: collectSlide, append3SliceNote, appendTexturedQuad, appendSolidRect.
// Pure TypeScript (zero WebGL/DOM dependencies) so it can be unit-tested directly against lie.mc and edge cases.
import type { SlideNote } from './SlideCore';
import { SlidePlane, SlideScroll } from './SlideLayout';
import type { AtlasFrame } from './SlideSkinAtlas';

const FLOAT32_ULP_OF_ONE = 1.1920928955078125e-7; // 2^-23 (Float.ulpOfOne)

/** Growable typed vertex buffer for zero-GC per-frame batching */
export class FloatVertexBuffer {
  data: Float32Array;
  count = 0; // number of floats written

  constructor(initialFloats = 4096) {
    this.data = new Float32Array(initialFloats);
  }

  clear(): void {
    this.count = 0;
  }

  ensure(extraFloats: number): void {
    const need = this.count + extraFloats;
    if (need <= this.data.length) return;
    let nextLen = this.data.length * 2;
    while (nextLen < need) nextLen *= 2;
    const grown = new Float32Array(nextLen);
    grown.set(this.data.subarray(0, this.count));
    this.data = grown;
  }

  /** Solid vertex: (x, y, r, g, b, a) = 6 floats */
  pushSolidQuad(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    r: number,
    g: number,
    b: number,
    a: number
  ): void {
    this.ensure(36);
    const d = this.data;
    let o = this.count;
    // tri 1: v0, v1, v2
    d[o++] = x0; d[o++] = y0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x1; d[o++] = y1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x2; d[o++] = y2; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    // tri 2: v0, v2, v3
    d[o++] = x0; d[o++] = y0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x2; d[o++] = y2; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x3; d[o++] = y3; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    this.count = o;
  }

  pushSolidRect(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    a: number
  ): void {
    this.pushSolidQuad(x, y, x + w, y, x + w, y + h, x, y + h, r, g, b, a);
  }

  /** Textured vertex: (x, y, u, v, r, g, b, a) = 8 floats */
  pushTexturedQuad(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    r = 1,
    g = 1,
    b = 1,
    a = 1
  ): void {
    this.ensure(48);
    const d = this.data;
    let o = this.count;
    // tri 1: (x0,y0), (x1,y0), (x1,y1)
    d[o++] = x0; d[o++] = y0; d[o++] = u0; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x1; d[o++] = y0; d[o++] = u1; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x1; d[o++] = y1; d[o++] = u1; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    // tri 2: (x0,y0), (x1,y1), (x0,y1)
    d[o++] = x0; d[o++] = y0; d[o++] = u0; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x1; d[o++] = y1; d[o++] = u1; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    d[o++] = x0; d[o++] = y1; d[o++] = u0; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    this.count = o;
  }

  /** Push a sprite quad mapped into a texture atlas */
  pushAtlasSprite(
    frame: AtlasFrame,
    atlasW: number,
    atlasH: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    localU0 = 0,
    localV0 = 0,
    localU1 = 1,
    localV1 = 1,
    r = 1,
    g = 1,
    b = 1,
    a = 1
  ): void {
    const u0 = (frame.x + localU0 * frame.w) / atlasW;
    const v0 = (frame.y + localV0 * frame.h) / atlasH;
    const u1 = (frame.x + localU1 * frame.w) / atlasW;
    const v1 = (frame.y + localV1 * frame.h) / atlasH;
    this.pushTexturedQuad(x0, y0, x1, y1, u0, v0, u1, v1, r, g, b, a);
  }

  /** Exact port of SlideGameView.swift :: append3SliceNote mapped into atlas UVs */
  pushAtlas3SliceNote(
    frame: AtlasFrame,
    atlasW: number,
    atlasH: number,
    cx: number,
    cy: number,
    w: number,
    h: number,
    uL: number,
    uR: number,
    capL: number,
    capR: number
  ): void {
    if (w <= 0.5) return;
    const x0 = cx - w * 0.5;
    const x3 = cx + w * 0.5;
    const y0 = cy - h * 0.5;
    const y1 = cy + h * 0.5;
    const capSum = capL + capR;
    if (w <= capSum) {
      const ratio = w / Math.max(capSum, 1e-4);
      const midX = x0 + capL * ratio;
      this.pushAtlasSprite(frame, atlasW, atlasH, x0, y0, midX, y1, 0, 0, uL, 1);
      this.pushAtlasSprite(frame, atlasW, atlasH, midX, y0, x3, y1, uR, 0, 1, 1);
    } else {
      const x1 = x0 + capL;
      const x2 = x3 - capR;
      this.pushAtlasSprite(frame, atlasW, atlasH, x0, y0, x1, y1, 0, 0, uL, 1);
      this.pushAtlasSprite(frame, atlasW, atlasH, x1, y0, x2, y1, uL, 0, uR, 1);
      this.pushAtlasSprite(frame, atlasW, atlasH, x2, y0, x3, y1, uR, 0, 1, 1);
    }
  }
}

export interface SlideHeadCap {
  cx: number;
  cy: number;
  width: number;
}

export interface CollectSlideResult {
  emittedQuads: number;
  headCap: SlideHeadCap | null;
}

/**
 * Exact 1:1 port of SlideGameView.swift :: collectSlide.
 * Preserves:
 * - Non-monotone (future <-> past) segments via lo/hi sorting before [yMin, yMax] clamping
 * - Decorative backward/zero-time segment protection via `judgedSeg`
 * - Official Float32 cumulative-length quantization (`segCumLen32`, `cutLen32`) and short-segment horizontal explosion
 * - Translucent white ribbon (rgba 255,255,255,102/255) with zero seams
 */
export function collectSlideGeometry(
  note: SlideNote,
  pNow: number,
  speedN: number,
  fieldWidth: number,
  mirror: boolean,
  ribbonBuf: FloatVertexBuffer,
  holdingOut: Set<number>
): CollectSlideResult {
  if (note.completed) return { emittedQuads: 0, headCap: null };
  if ((note.state & 4) !== 0 && pNow > note.pStart) {
    note.cutP = Math.max(note.cutP, Math.min(pNow, note.pEnd));
  }
  if ((note.state & 4) !== 0) {
    holdingOut.add(note.index);
  }
  if (note.cutP >= note.pEnd && note.pEnd > note.pStart && !note.hasDecor) {
    return { emittedQuads: 0, headCap: null };
  }

  const m = note.segRel.length;
  const fw = fieldWidth;
  const toLX = fw / 255.0;
  const bandW = note.w * toLX;
  const hw = bandW * 0.5;
  const ribbonAlpha = 102 / 255;

  const baseScale = SlideScroll.basePlaneScale;
  const speedFactor = SlideScroll.speedFactor(speedN);
  const scale = speedFactor * baseScale;
  const nowLen64 = (pNow - note.pStart) * baseScale;

  const dispX = (x: number) => (mirror ? 255 - x : x);
  const point = (j: number): { x: number; p: number; len32: number } =>
    j === 0
      ? { x: dispX(note.x) * toLX, p: note.pStart, len32: 0 }
      : {
          x: dispX(note.drawX(j - 1)) * toLX,
          p: note.segP[j - 1],
          len32: note.segCumLen32[j - 1],
        };

  const ulpP = (note.maxAbsCumLen32 * FLOAT32_ULP_OF_ONE) / baseScale * 2.0 + 2.0;
  const pLow = pNow - 160 / Math.max(scale, 1e-6) - ulpP;
  const pHigh = pNow + 1200 / Math.max(scale, 1e-6) + ulpP;

  let k = 0;
  if (note.pMonotone && m > 16) {
    let lo = 0;
    let hi = m;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (note.segP[mid] < pLow) lo = mid + 1;
      else hi = mid;
    }
    k = lo;
  }

  const cut = note.cutP > note.pStart;
  const cutLen64 = (note.cutP - note.pStart) * baseScale;
  const cutLen32 = Math.fround(cutLen64);
  let headX = dispX(note.x) * toLX;
  let gotHead = !cut;

  const yMin = -160.0;
  const yMax = SlidePlane.planeHeight + 160.0;
  const xClampMin = -fw * 1.5;
  const xClampMax = fw * 2.5;
  const minDenom = 0.25;
  let emitted = 0;

  const clampGuardX = (v: number): number => {
    if (Number.isNaN(v)) return 0;
    return v < xClampMin ? xClampMin : v > xClampMax ? xClampMax : v;
  };

  while (k < m && emitted < 2400) {
    let a = point(k);
    const b = point(k + 1);
    if (note.pMonotone && a.p > pHigh) break;

    const origLenA = a.len32;
    const origLenB = b.len32;
    const dl32 = origLenB - origLenA;
    const signedDenom = Math.abs(dl32) >= minDenom ? dl32 : b.p >= a.p ? minDenom : -minDenom;

    if (k >= note.judgedSeg.length || note.judgedSeg[k]) {
      if (b.p <= note.cutP && note.cutP > -Infinity) {
        k += 1;
        continue;
      }
      if (a.p < note.cutP && b.p > a.p) {
        const t = (cutLen64 - origLenA) / signedDenom;
        const cx = clampGuardX(a.x + (b.x - a.x) * t);
        a = { x: cx, p: note.cutP, len32: cutLen32 };
      }
      if (!gotHead) {
        headX = a.x;
        gotHead = true;
      }
    }

    const yA = (a.len32 - nowLen64) * speedFactor;
    let yB = (b.len32 - nowLen64) * speedFactor;
    let bx = b.x;
    k += 1;

    // Float32 quantization: short seg crushed to same Y -> horizontal explosion sliver
    if (Math.abs(yB - yA) < 1e-4) {
      const trueLen = (b.p - a.p) * baseScale;
      if (Math.abs(trueLen) > 1e-6 && Math.abs(bx - a.x) > 1e-6) {
        bx = clampGuardX(a.x + (bx - a.x) * (trueLen / signedDenom));
        yB = yA + (trueLen >= 0 ? 1.5 : -1.5);
      } else {
        continue;
      }
    }

    if (Math.max(yA, yB) < yMin || Math.min(yA, yB) > yMax) continue;

    // Sort lo/hi so backward (future -> past, yB < yA) segments clamp identically to forward segments!
    const loX = yA < yB ? a.x : bx;
    const loY = yA < yB ? yA : yB;
    const hiX = yA < yB ? bx : a.x;
    const hiY = yA < yB ? yB : yA;
    const span = hiY - loY;
    if (span <= 1e-6) continue;

    const y0 = Math.max(loY, yMin);
    const y1 = Math.min(hiY, yMax);
    const x0 = clampGuardX(y0 === loY ? loX : loX + ((hiX - loX) * (y0 - loY)) / span);
    const x1 = clampGuardX(y1 === hiY ? hiX : loX + ((hiX - loX) * (y1 - loY)) / span);
    const ly0 = SlidePlane.planeHeight - y0;
    const ly1 = SlidePlane.planeHeight - y1;

    ribbonBuf.pushSolidQuad(
      x0 - hw,
      ly0,
      x0 + hw,
      ly0,
      x1 + hw,
      ly1,
      x1 - hw,
      ly1,
      1,
      1,
      1,
      ribbonAlpha
    );
    emitted += 1;
  }

  // Unheld head (!cut) moves smoothly in float64; held cap (cut) trembles along float32 cutLen32
  const yH = cut ? (cutLen32 - nowLen64) * speedFactor : (note.pStart - pNow) * scale;
  let headCap: SlideHeadCap | null = null;
  if (gotHead && yH >= -80 && yH <= SlidePlane.planeHeight + 80) {
    headCap = {
      cx: clampGuardX(headX),
      cy: SlidePlane.planeHeight - yH,
      width: bandW,
    };
  }

  return { emittedQuads: emitted, headCap };
}
