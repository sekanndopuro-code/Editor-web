// Exact port of SlideGameView.swift :: collectSlide, append3SliceNote, appendTexturedQuad, appendSolidRect.
// Pure TypeScript (zero WebGL/DOM dependencies) so it can be unit-tested directly against lie.mc and edge cases.
import type { SlideNote } from './SlideCore';
import { SlidePlane, SlideScroll } from './SlideLayout';
import type { AtlasFrame } from './SlideSkinAtlas';

const FLOAT32_ULP_OF_ONE = 1.1920928955078125e-7; // 2^-23 (Float.ulpOfOne)

// Precomputed unit-circle cos/sin tables for zero-trig-per-frame WebGL2 touch rings & circles
const CIRCLE_SEGMENTS = 24;
const UNIT_COS = new Float32Array(CIRCLE_SEGMENTS + 1);
const UNIT_SIN = new Float32Array(CIRCLE_SEGMENTS + 1);
for (let i = 0; i <= CIRCLE_SEGMENTS; i++) {
  const angle = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
  UNIT_COS[i] = Math.cos(angle);
  UNIT_SIN[i] = Math.sin(angle);
}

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

  /** Append all vertices from another buffer with the same vertex layout */
  append(other: FloatVertexBuffer): void {
    if (other.count === 0) return;
    this.ensure(other.count);
    this.data.set(other.data.subarray(0, other.count), this.count);
    this.count += other.count;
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

  /** Solid ring (for WebGL2 touch feedback without a separate 2D canvas) */
  pushSolidRing(
    cx: number,
    cy: number,
    innerR: number,
    outerR: number,
    r: number,
    g: number,
    b: number,
    a: number
  ): void {
    if (outerR <= innerR || a <= 0) return;
    const r0 = Math.max(0, innerR);
    this.ensure(CIRCLE_SEGMENTS * 36);
    const d = this.data;
    let o = this.count;
    for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
      const c0 = UNIT_COS[i];
      const s0 = UNIT_SIN[i];
      const c1 = UNIT_COS[i + 1];
      const s1 = UNIT_SIN[i + 1];
      const ix0 = cx + c0 * r0;
      const iy0 = cy + s0 * r0;
      const ox0 = cx + c0 * outerR;
      const oy0 = cy + s0 * outerR;
      const ox1 = cx + c1 * outerR;
      const oy1 = cy + s1 * outerR;
      const ix1 = cx + c1 * r0;
      const iy1 = cy + s1 * r0;
      // tri 1
      d[o++] = ix0; d[o++] = iy0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = ox0; d[o++] = oy0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = ox1; d[o++] = oy1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      // tri 2
      d[o++] = ix0; d[o++] = iy0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = ox1; d[o++] = oy1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = ix1; d[o++] = iy1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    }
    this.count = o;
  }

  /** Solid filled circle (for WebGL2 hold dot without a separate 2D canvas) */
  pushSolidCircle(
    cx: number,
    cy: number,
    radius: number,
    r: number,
    g: number,
    b: number,
    a: number
  ): void {
    if (radius <= 0 || a <= 0) return;
    this.ensure(CIRCLE_SEGMENTS * 18);
    const d = this.data;
    let o = this.count;
    for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
      const x1 = cx + UNIT_COS[i] * radius;
      const y1 = cy + UNIT_SIN[i] * radius;
      const x2 = cx + UNIT_COS[i + 1] * radius;
      const y2 = cy + UNIT_SIN[i + 1] * radius;
      d[o++] = cx; d[o++] = cy; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = x1; d[o++] = y1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = x2; d[o++] = y2; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
    }
    this.count = o;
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
 * Exact 1:1 port of SlideGameView.swift :: collectSlide (zero per-segment object allocations).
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

  const ulpP = (note.maxAbsCumLen32 * FLOAT32_ULP_OF_ONE) / baseScale * 2.0 + 2.0;
  const pLow = pNow - 160 / Math.max(scale, 1e-6) - ulpP;
  const pHigh = pNow + 1200 / Math.max(scale, 1e-6) + ulpP;

  const segP = note.segP;
  const segCumLen32 = note.segCumLen32;
  const judgedSeg = note.judgedSeg;
  const judgedLen = judgedSeg.length;

  let k = 0;
  if (note.pMonotone && m > 16) {
    let lo = 0;
    let hi = m;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segP[mid] < pLow) lo = mid + 1;
      else hi = mid;
    }
    k = lo;
  }

  const cut = note.cutP > note.pStart;
  const cutLen64 = (note.cutP - note.pStart) * baseScale;
  const cutLen32 = Math.fround(cutLen64);
  let headX = (mirror ? 255 - note.x : note.x) * toLX;
  let gotHead = !cut;

  const yMin = -160.0;
  const yMax = SlidePlane.planeHeight + 160.0;
  const xClampMin = -fw * 1.5;
  const xClampMax = fw * 2.5;
  const minDenom = 0.25;
  let emitted = 0;

  while (k < m && emitted < 2400) {
    let ax: number;
    let ap: number;
    let aLen32: number;
    if (k === 0) {
      ax = (mirror ? 255 - note.x : note.x) * toLX;
      ap = note.pStart;
      aLen32 = 0;
    } else {
      const dxA = note.drawX(k - 1);
      ax = (mirror ? 255 - dxA : dxA) * toLX;
      ap = segP[k - 1];
      aLen32 = segCumLen32[k - 1];
    }

    if (note.pMonotone && ap > pHigh) break;

    const dxB = note.drawX(k);
    let bx = (mirror ? 255 - dxB : dxB) * toLX;
    const bp = segP[k];
    const bLen32 = segCumLen32[k];

    const origLenA = aLen32;
    const origLenB = bLen32;
    const dl32 = origLenB - origLenA;
    const signedDenom = Math.abs(dl32) >= minDenom ? dl32 : bp >= ap ? minDenom : -minDenom;

    if (k >= judgedLen || judgedSeg[k]) {
      if (bp <= note.cutP && note.cutP > -Infinity) {
        k += 1;
        continue;
      }
      if (ap < note.cutP && bp > ap) {
        const t = (cutLen64 - origLenA) / signedDenom;
        let cx = ax + (bx - ax) * t;
        if (Number.isNaN(cx)) cx = 0;
        else if (cx < xClampMin) cx = xClampMin;
        else if (cx > xClampMax) cx = xClampMax;
        ax = cx;
        ap = note.cutP;
        aLen32 = cutLen32;
      }
      if (!gotHead) {
        headX = ax;
        gotHead = true;
      }
    }

    const yA = (aLen32 - nowLen64) * speedFactor;
    let yB = (bLen32 - nowLen64) * speedFactor;
    k += 1;

    // Float32 quantization: short seg crushed to same Y -> horizontal explosion sliver
    if (Math.abs(yB - yA) < 1e-4) {
      const trueLen = (bp - ap) * baseScale;
      if (Math.abs(trueLen) > 1e-6 && Math.abs(bx - ax) > 1e-6) {
        let ex = ax + (bx - ax) * (trueLen / signedDenom);
        if (Number.isNaN(ex)) ex = 0;
        else if (ex < xClampMin) ex = xClampMin;
        else if (ex > xClampMax) ex = xClampMax;
        bx = ex;
        yB = yA + (trueLen >= 0 ? 1.5 : -1.5);
      } else {
        continue;
      }
    }

    if ((yA > yB ? yA : yB) < yMin || (yA < yB ? yA : yB) > yMax) continue;

    // Sort lo/hi so backward (future -> past, yB < yA) segments clamp identically to forward segments!
    const loX = yA < yB ? ax : bx;
    const loY = yA < yB ? yA : yB;
    const hiX = yA < yB ? bx : ax;
    const hiY = yA < yB ? yB : yA;
    const span = hiY - loY;
    if (span <= 1e-6) continue;

    const y0 = loY > yMin ? loY : yMin;
    const y1 = hiY < yMax ? hiY : yMax;
    let x0 = y0 === loY ? loX : loX + ((hiX - loX) * (y0 - loY)) / span;
    if (Number.isNaN(x0)) x0 = 0;
    else if (x0 < xClampMin) x0 = xClampMin;
    else if (x0 > xClampMax) x0 = xClampMax;

    let x1 = y1 === hiY ? hiX : loX + ((hiX - loX) * (y1 - loY)) / span;
    if (Number.isNaN(x1)) x1 = 0;
    else if (x1 < xClampMin) x1 = xClampMin;
    else if (x1 > xClampMax) x1 = xClampMax;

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
    let cx = headX;
    if (Number.isNaN(cx)) cx = 0;
    else if (cx < xClampMin) cx = xClampMin;
    else if (cx > xClampMax) cx = xClampMax;
    headCap = {
      cx,
      cy: SlidePlane.planeHeight - yH,
      width: bandW,
    };
  }

  return { emittedQuads: emitted, headCap };
}
