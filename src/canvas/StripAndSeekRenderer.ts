// Renderers.swift :: StripRenderer / SeekRenderer / TimeLabelRenderer
import { SwiftColors, UIAdjustConstants, rgba01 } from '../state/EditorConstants';
import type { EditorState } from '../state/EditorState';
import { gcdInt, lineStyle, roundedRectPath, smallestPrime } from './LanePrimitives';

const STRIP_BEAT_COLOR = rgba01(1, 1, 1, 0.95);
const STRIP_HALF_COLOR = rgba01(0.96, 0.62, 0.04, 0.85);
const STRIP_NUMBER_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';

interface StripLineBucket {
  color: string;
  lw: number;
  x0s: number[];
  x1s: number[];
  ys: number[];
}

const stripBuckets = new Map<string, StripLineBucket>();

function stripLineStyle(rem: number, den: number): [string, number] {
  // Renderers.swift :: stripLineStyle(rem:den:)
  if (rem === 0) return [STRIP_BEAT_COLOR, 1.1]; // Renderers.swift :: stripLineStyle
  if (den / gcdInt(rem, den) === 2) return [STRIP_HALF_COLOR, 1.0]; // Renderers.swift :: stripLineStyle
  return lineStyle(rem, den);
}

// Pre-rendered glyph sprite cache for TimeLabelRenderer.
// Avoids running ctx.shadowBlur = 2.5 on 18 separate draw calls per frame (1,080 blurs/sec at 60fps on iPadOS Safari).
interface TimeGlyphCache {
  fontSize: number;
  cellW: number;
  cellH: number;
  sprites: Map<string, HTMLCanvasElement>;
}

const TIME_GLYPH_CHARS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ':', '.', '-'] as const;
const timeGlyphCaches = new Map<number, TimeGlyphCache>();

function getTimeGlyphCache(
  fontSize: number,
  dotSize: number,
  upperDotY: number,
  lowerDotY: number
): TimeGlyphCache | null {
  if (typeof document === 'undefined') return null;
  const key = Math.round(fontSize * 10);
  const existing = timeGlyphCaches.get(key);
  if (existing) return existing;

  const scale = 2; // Crisp at Retina DPR up to 2x without bloated textures
  const cellW = Math.ceil(fontSize * 1.1 + 12);
  const cellH = Math.ceil(fontSize * 1.4 + 12);
  const sprites = new Map<string, HTMLCanvasElement>();

  for (const ch of TIME_GLYPH_CHARS) {
    const c = document.createElement('canvas');
    c.width = cellW * scale;
    c.height = cellH * scale;
    const gctx = c.getContext('2d');
    if (gctx) {
      gctx.setTransform(scale, 0, 0, scale, 0, 0);
      gctx.translate(cellW / 2, cellH / 2);
      gctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
      gctx.shadowBlur = 2.5;
      gctx.fillStyle = '#ffffff';
      if (ch === ':') {
        gctx.fillRect(-dotSize / 2, upperDotY - dotSize / 2, dotSize, dotSize);
        gctx.fillRect(-dotSize / 2, lowerDotY - dotSize / 2, dotSize, dotSize);
      } else if (ch === '.') {
        gctx.fillRect(-dotSize / 2, lowerDotY - dotSize / 2, dotSize, dotSize);
      } else {
        gctx.font = `300 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
        gctx.textBaseline = 'middle';
        gctx.textAlign = 'center';
        gctx.fillText(ch, 0, 0.25);
      }
    }
    sprites.set(ch, c);
  }

  const cache: TimeGlyphCache = { fontSize, cellW, cellH, sprites };
  timeGlyphCaches.set(key, cache);
  return cache;
}

export const StripRenderer = {
  faceInset: 1.5, // Renderers.swift :: StripRenderer.faceInset
  faceTop: 2, // Renderers.swift :: StripRenderer.faceTop
  faceBottomInset: 2.5, // Renderers.swift :: StripRenderer.faceBottomInset
  faceColor: SwiftColors.stripFace, // Renderers.swift :: StripRenderer.faceColor

  draw(
    ctx: CanvasRenderingContext2D,
    size: { width: number; height: number },
    state: EditorState
  ): void {
    // Renderers.swift :: StripRenderer.draw
    const H = size.height;
    const W = size.width;
    const faceW = W - this.faceInset;
    const k = W / UIAdjustConstants.stripWidthDefault; // Renderers.swift :: StripRenderer.draw
    const faceH = Math.max(1, H - this.faceTop - this.faceBottomInset);

    ctx.fillStyle = this.faceColor;
    ctx.fillRect(0, this.faceTop, faceW, faceH); // Renderers.swift :: StripRenderer.draw

    const isBPMDetect = state.bpmDetectMode;
    const beats = isBPMDetect ? Math.max(0.05, state.bpmDetect.visibleSec) : state.stripBeats;
    const ppb = H / beats;
    const center = H * 0.5;
    const vb = isBPMDetect ? state.currentSec() : state.currentBeat();
    const y = (b: number) => center - (b - vb) * ppb;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, this.faceTop, faceW, faceH);
    ctx.clip();

    const b0 = vb - center / ppb;
    const b1 = vb + (H - center) / ppb;
    let d: number;
    if (isBPMDetect) {
      if (ppb >= 120) d = 10;
      else if (ppb >= 50) d = 4;
      else if (ppb >= 24) d = 2;
      else d = 1;
    } else {
      d = Math.max(1, state.snapDen);
      while (d > 1 && ppb / d < 6) d = Math.trunc(d / smallestPrime(d)); // Renderers.swift :: StripRenderer.draw
    }
    const t0 = Math.floor(b0 * d);
    const t1 = Math.ceil(b1 * d);
    if (t1 >= t0 && t1 - t0 < 1500) {
      // Batch horizontal tick lines by style (reduces ~150 strokes/frame to <= 7)
      for (const bucket of stripBuckets.values()) {
        bucket.x0s.length = 0;
        bucket.x1s.length = 0;
        bucket.ys.length = 0;
      }
      const xBeat0 = 6.5 * k;
      const xBeat1 = faceW - 0.5;
      const xSub0 = 9 * k;
      const xSub1 = 36 * k;

      for (let t = t0; t <= t1; t++) {
        if (t < 0) continue;
        const b = t / d;
        const yy = y(b);
        const rem = ((t % d) + d) % d;
        const [col, lw] = stripLineStyle(rem, d);
        const key = `${col}|${lw}`;
        let bucket = stripBuckets.get(key);
        if (!bucket) {
          bucket = { color: col, lw, x0s: [], x1s: [], ys: [] };
          stripBuckets.set(key, bucket);
        }
        bucket.x0s.push(rem === 0 ? xBeat0 : xSub0);
        bucket.x1s.push(rem === 0 ? xBeat1 : xSub1);
        bucket.ys.push(yy);
      }

      for (const bucket of stripBuckets.values()) {
        const len = bucket.ys.length;
        if (len === 0) continue;
        ctx.beginPath();
        for (let i = 0; i < len; i++) {
          const yy = bucket.ys[i];
          ctx.moveTo(bucket.x0s[i], yy);
          ctx.lineTo(bucket.x1s[i], yy);
        }
        ctx.strokeStyle = bucket.color;
        ctx.lineWidth = bucket.lw;
        ctx.stroke();
      }
    }

    let step = 1;
    while (ppb * step < (state.compactLayout ? 34 : 28) * k) step *= 2; // Renderers.swift :: StripRenderer.draw
    const lb0 = Math.max(0, Math.floor(b0) - 1);
    const lb1 = Math.ceil(b1);
    if (lb1 >= lb0 && lb1 - lb0 < 2000) {
      const numSize = (state.compactLayout ? 42 : 34.7) * k; // Renderers.swift :: StripRenderer.draw
      const scaleX = 0.78;
      const xScaled = (faceW * 0.53) / scaleX;
      ctx.save();
      ctx.scale(scaleX, 1);
      ctx.font = `400 ${numSize}px ${STRIP_NUMBER_FONT_FAMILY}`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      for (let b = lb0; b <= lb1; b++) {
        if (b % step !== 0) continue;
        ctx.fillText(isBPMDetect ? `${b}s` : String(b), xScaled, y(b + step / 2.0));
      }
      ctx.restore();
    }
    ctx.restore();

    // Borders
    ctx.beginPath();
    ctx.moveTo(0, this.faceTop);
    ctx.lineTo(faceW, this.faceTop);
    ctx.moveTo(0, H - this.faceBottomInset);
    ctx.lineTo(faceW, H - this.faceBottomInset);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.57)'; // Renderers.swift :: StripRenderer.draw
    ctx.lineWidth = 1.3; // Renderers.swift :: StripRenderer.draw
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0.4, this.faceTop);
    ctx.lineTo(0.4, H - this.faceBottomInset);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.60)'; // Renderers.swift :: StripRenderer.draw
    ctx.lineWidth = 0.8; // Renderers.swift :: StripRenderer.draw
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(faceW - 0.3, this.faceTop);
    ctx.lineTo(faceW - 0.3, H - this.faceBottomInset);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)'; // Renderers.swift :: StripRenderer.draw
    ctx.lineWidth = 0.8; // Renderers.swift :: StripRenderer.draw
    ctx.stroke();

    // Playhead marker
    ctx.beginPath();
    ctx.moveTo(0, center);
    ctx.lineTo(W, center);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3; // Renderers.swift :: StripRenderer.draw
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, center);
    ctx.lineTo(9 * k, center - 7 * k); // Renderers.swift :: StripRenderer.draw
    ctx.lineTo(9 * k, center + 7 * k); // Renderers.swift :: StripRenderer.draw
    ctx.closePath();
    ctx.fillStyle = '#ff9500'; // Renderers.swift :: StripRenderer.draw (Color.orange)
    ctx.fill();
  },
};

export const SeekRenderer = {
  regionScale: 821.3 / 820.0, // Renderers.swift :: SeekRenderer.regionScale
  touchTopPad: 12,
  touchBottomPad: 22,
  showViewWindow: false, // Renderers.swift :: SeekRenderer.showViewWindow
  barColor: SwiftColors.seekBar, // Renderers.swift :: SeekRenderer.barColor
  barMaxW: 67.4, // Renderers.swift :: SeekRenderer.barMaxW
  barHeightRatio: 0.789, // Renderers.swift :: SeekRenderer.barHeightRatio
  barTopRatio: 0.02, // Renderers.swift :: SeekRenderer.barTopRatio
  playLineH: 2.3, // Renderers.swift :: SeekRenderer.playLineH
  capW: 6, // Renderers.swift :: SeekRenderer.capW
  capRightW: 5.2, // Renderers.swift :: SeekRenderer.capRightW
  capH: 12.3, // Renderers.swift :: SeekRenderer.capH
  capColor: SwiftColors.seekCap, // Renderers.swift :: SeekRenderer.capColor

  draw(
    ctx: CanvasRenderingContext2D,
    size: { width: number; height: number },
    state: EditorState
  ): void {
    // Renderers.swift :: SeekRenderer.draw
    const H = size.height;
    const W = size.width;
    const top = StripRenderer.faceTop;
    const bottom = H - StripRenderer.faceBottomInset;

    ctx.fillStyle = StripRenderer.faceColor;
    ctx.fillRect(0, top, W, Math.max(1, bottom - top)); // Renderers.swift :: SeekRenderer.draw

    const ox = -StripRenderer.faceInset;
    const sideW = 10.5; // Renderers.swift :: SeekRenderer.draw
    const drawSidePath = () => {
      ctx.beginPath();
      ctx.moveTo(ox, top);
      ctx.lineTo(ox + sideW, top + sideW);
      ctx.lineTo(ox + sideW, bottom - sideW);
      ctx.lineTo(ox, bottom);
      ctx.closePath();
    };

    drawSidePath();
    ctx.fillStyle = SwiftColors.seekBevel; // Renderers.swift :: SeekRenderer.draw
    ctx.fill();

    const minSec = state.minSec;
    const span = Math.max(1.0, state.totalSec - minSec);
    const regionTop = this.touchTopPad;
    const regionBottom = Math.max(regionTop + 1, H - this.touchBottomPad);
    const regionH = regionBottom - regionTop;
    const yOf = (sec: number) => regionBottom - ((sec - minSec) / span) * regionH;
    const x0 = ox + sideW;
    const right = W - 0.5; // Renderers.swift :: SeekRenderer.draw
    const underSide: { x: number; y: number; w: number; h: number }[] = [];

    if (this.showViewWindow) {
      const lane = state.geo(100, H);
      const yTop = yOf(state.timeMap.secAtBeat(Math.max(state.minBeat, lane.beatOf(0))));
      const yBot = yOf(state.timeMap.secAtBeat(Math.max(state.minBeat, lane.beatOf(H))));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'; // Renderers.swift :: SeekRenderer.draw
      ctx.fillRect(x0, yTop, W - x0, Math.max(2, yBot - yTop));
    }

    const ratios = state.seekDensityRatios();
    const n = ratios.length;
    if (n > 0) {
      const pitch = regionH / n;
      ctx.fillStyle = this.barColor;
      for (let j = 0; j < n; j++) {
        const r = ratios[j];
        if (r <= 0) continue;
        const len = this.barMaxW * r;
        const yy = regionTop + (n - 1 - j) * pitch + pitch * this.barTopRatio;
        const rx = right - len;
        const rh = pitch * this.barHeightRatio;
        ctx.fillRect(rx, yy, len, rh);
        if (rx < x0) {
          underSide.push({ x: rx, y: yy, w: len, h: rh });
        }
      }
    }

    const yp = yOf(state.currentSec());
    const lineRect = { x: ox, y: yp - this.playLineH / 2, w: right - ox, h: this.playLineH };
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(lineRect.x, lineRect.y, lineRect.w, lineRect.h);
    underSide.push(lineRect);

    const leftCap = { x: ox - 0.2, y: yp - this.capH / 2, w: this.capW, h: this.capH }; // Renderers.swift :: SeekRenderer.draw
    const rightCap = { x: right - this.capRightW, y: yp - this.capH / 2, w: this.capRightW, h: this.capH }; // Renderers.swift :: SeekRenderer.draw
    ctx.fillStyle = this.capColor;
    roundedRectPath(ctx, leftCap.x, leftCap.y, leftCap.w, leftCap.h, 2.5); // Renderers.swift :: SeekRenderer.draw
    ctx.fill();
    roundedRectPath(ctx, rightCap.x, rightCap.y, rightCap.w, rightCap.h, 2.5); // Renderers.swift :: SeekRenderer.draw
    ctx.fill();
    underSide.push(leftCap);

    // Side shadow pass (single fill of merged rects clipped to bevel path)
    ctx.save();
    drawSidePath();
    ctx.clip();
    ctx.beginPath();
    for (const r of underSide) {
      const w = Math.min(r.x + r.w, x0) - r.x;
      if (w > 0) ctx.rect(r.x, r.y, w, r.h);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)'; // Renderers.swift :: SeekRenderer.draw
    ctx.fill();
    ctx.restore();

    // Bevel edge stroke
    ctx.beginPath();
    ctx.moveTo(ox, top);
    ctx.lineTo(ox + sideW, top + sideW);
    ctx.lineTo(ox + sideW, bottom - sideW);
    ctx.lineTo(ox, bottom);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'; // Renderers.swift :: SeekRenderer.draw
    ctx.lineWidth = 0.9; // Renderers.swift :: SeekRenderer.draw
    ctx.stroke();

    // Right border
    ctx.beginPath();
    ctx.moveTo(W - 0.5, 0);
    ctx.lineTo(W - 0.5, H);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.60)'; // Renderers.swift :: SeekRenderer.draw
    ctx.lineWidth = 1; // Renderers.swift :: SeekRenderer.draw
    ctx.stroke();
  },
};

export const TimeLabelRenderer = {
  pitch: 20.25, // Renderers.swift :: TimeLabelRenderer.pitch
  centerX: 27.25, // Renderers.swift :: TimeLabelRenderer.centerX
  edgeInset: 113.5, // Renderers.swift :: TimeLabelRenderer.edgeInset
  fontSize: 25.5, // Renderers.swift :: TimeLabelRenderer.fontSize
  dotSize: 3, // Renderers.swift :: TimeLabelRenderer.dotSize
  upperDotY: -0.75, // Renderers.swift :: TimeLabelRenderer.upperDotY
  lowerDotY: 7.75, // Renderers.swift :: TimeLabelRenderer.lowerDotY

  draw(
    ctx: CanvasRenderingContext2D,
    size: { width: number; height: number },
    state: EditorState
  ): void {
    // Renderers.swift :: TimeLabelRenderer.draw
    ctx.fillStyle = SwiftColors.timePanel;
    ctx.fillRect(0, 0, size.width, size.height);

    const fs = state.compactLayout ? 30 : this.fontSize; // Renderers.swift :: TimeLabelRenderer.draw
    const pt = (this.pitch * fs) / this.fontSize;
    // On phones, center within the 38pt column (instead of 27.25) so enlarged rotated digits never clip horizontally.
    const cx = state.compactLayout ? size.width * 0.5 + 1 : this.centerX;
    const insetFor = (s: string) => {
      const halfSpan = ((Math.max(1, s.length) - 1) * pt + fs) * 0.5;
      return Math.max(this.edgeInset, halfSpan + 10);
    };
    const topText = state.timeString(state.totalSec);
    const botText = state.timeString(state.currentSec());
    this.vtext(ctx, topText, cx, insetFor(topText), fs, pt);
    this.vtext(ctx, botText, cx, size.height - insetFor(botText), fs, pt);
  },

  dot(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillRect(x - this.dotSize / 2, y - this.dotSize / 2, this.dotSize, this.dotSize);
  },

  vtext(
    ctx: CanvasRenderingContext2D,
    s: string,
    centerX: number,
    centerY: number,
    fontSize: number,
    pitch: number
  ): void {
    // Renderers.swift :: TimeLabelRenderer.vtext
    const cache = getTimeGlyphCache(fontSize, this.dotSize, this.upperDotY, this.lowerDotY);

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(-Math.PI / 2); // Renderers.swift :: TimeLabelRenderer.vtext (-90 degrees)

    const mid = (s.length - 1) / 2;
    if (cache) {
      const halfW = cache.cellW / 2;
      const halfH = cache.cellH / 2;
      for (let i = 0; i < s.length; i++) {
        const sprite = cache.sprites.get(s[i]);
        if (!sprite) continue;
        const x = (i - mid) * pitch;
        ctx.drawImage(sprite, x - halfW, -halfH, cache.cellW, cache.cellH);
      }
      ctx.restore();
      return;
    }

    // Fallback (non-DOM test environment)
    ctx.fillStyle = '#ffffff';
    ctx.font = `300 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const x = (i - mid) * pitch;
      if (ch === ':') {
        this.dot(ctx, x, this.upperDotY);
        this.dot(ctx, x, this.lowerDotY);
      } else if (ch === '.') {
        this.dot(ctx, x, this.lowerDotY);
      } else {
        ctx.fillText(ch, x, 0.25);
      }
    }
    ctx.restore();
  },
};
