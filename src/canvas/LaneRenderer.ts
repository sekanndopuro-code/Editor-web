import { isSlideNote, isWipeNote, type Note, type NoteID } from '../core/ChartModel';
import { NoteHeightConstants, SwiftColors, rgba01 } from '../state/EditorConstants';
import type { EditorState, Ghost, LaneGeo } from '../state/EditorState';
import { PluginStore } from '../plugins/PluginStore';
import {
  DRAW_SEG_RINGS,
  DRAW_SLIDE_HEAD_BAR,
  drawBPM,
  drawEffects,
  drawHLines,
  drawLabels,
  drawPlayline,
  drawTap,
  drawVLines,
  drawWipe,
  roundedRectPath,
} from './LanePrimitives';
import { drawAudioVisuals } from './LaneAudioVisuals';
import { drawFX } from './RenderersFX';
import { previewBeatTimesForSegment } from '../core/BPMDetectModel';

const DOT_RADIUS = 11.4;

let cachedDotNormal: HTMLCanvasElement | null = null;
let cachedDotSelected: HTMLCanvasElement | null = null;

function createDotCanvas(selected: boolean): HTMLCanvasElement {

  const scale = 3;
  const r = DOT_RADIUS;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(r * 2 * scale);
  canvas.height = Math.ceil(r * 2 * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.scale(scale, scale);

  const band = (outer: number, inner: number, col: string) => {
    ctx.beginPath();
    ctx.arc(r, r, outer, 0, Math.PI * 2);
    if (inner > 0) {
      ctx.moveTo(r + inner, r);
      ctx.arc(r, r, inner, 0, Math.PI * 2);
    }
    ctx.fillStyle = col;
    ctx.fill('evenodd');
  };

  band(11.4, 7.8, selected ? SwiftColors.selDotOuter : SwiftColors.dotOuter);
  band(7.8, 4.5, selected ? SwiftColors.selDotRing : SwiftColors.dotRing);
  band(4.5, 0, selected ? SwiftColors.selDotCenter : SwiftColors.dotCenter);
  return canvas;
}

function getDotImage(selected: boolean): HTMLCanvasElement {
  if (selected) {
    if (!cachedDotSelected) cachedDotSelected = createDotCanvas(true);
    return cachedDotSelected;
  }
  if (!cachedDotNormal) cachedDotNormal = createDotCanvas(false);
  return cachedDotNormal;
}

const dotXs: number[] = [];
const dotYs: number[] = [];
const selDotXs: number[] = [];
const selDotYs: number[] = [];
const dotSeen = new Set<number>();

function stampDots(
  ctx: CanvasRenderingContext2D,
  xs: number[],
  ys: number[],
  img: HTMLCanvasElement
): void {

  const count = xs.length;
  if (count === 0) return;
  const r = DOT_RADIUS;
  const d = r * 2;
  dotSeen.clear();
  for (let i = 0; i < count; i++) {
    const px = xs[i];
    const py = ys[i];
    const gx = Math.floor(px / 3);
    const gy = Math.floor(py / 3);
    const key = (gx + 0x10000) * 0x20000 + (gy + 0x10000);
    if (dotSeen.has(key)) continue;
    dotSeen.add(key);
    ctx.drawImage(img, px - r, py - r, d, d);
  }
}

const EMPTY_SELECTED = new Set<NoteID>();

function drawNotes(
  ctx: CanvasRenderingContext2D,
  g: LaneGeo,
  notes: Note[],
  selected: Set<NoteID> = EMPTY_SELECTED,
  indices?: number[]
): void {

  const count = indices ? indices.length : notes.length;
  if (count === 0) return;
  const lo = g.beatOf(g.H) - 0.05;
  const hi = g.beatOf(0) + 0.05;
  const hasSelected = selected.size > 0;
  const hwScale = g.trackW / 510.0;
  const H = g.H;

  dotXs.length = 0;
  dotYs.length = 0;
  selDotXs.length = 0;
  selDotYs.length = 0;

  let lastRibbonStyle = '';
  for (let i = 0; i < count; i++) {
    const n = indices ? notes[indices[i]] : notes[i];
    if (!isSlideNote(n)) continue;
    const isSel = hasSelected && selected.has(n.id);
    const hw = n.w * hwScale;
    const sb = n.beat.value;
    let prevB = sb;
    let prevX = n.x;
    const y0 = g.py(sb);
    if (y0 > -24 && y0 < H + 24) {

      const x0 = g.px(prevX);
      if (isSel) {
        selDotXs.push(x0);
        selDotYs.push(y0);
      } else {
        dotXs.push(x0);
        dotYs.push(y0);
      }
    }

    const ribbonStyle = isSel ? SwiftColors.selRibbon : SwiftColors.ribbonFill;
    if (ribbonStyle !== lastRibbonStyle) {
      ctx.fillStyle = ribbonStyle;
      lastRibbonStyle = ribbonStyle;
    }
    const segs = n.segs;
    for (let si = 0; si < segs.length; si++) {
      const s = segs[si];
      const curB = sb + s.beat.value;
      const curX = n.x + s.x;
      if (Math.max(prevB, curB) >= lo && Math.min(prevB, curB) <= hi) {
        let ta = 0.0;
        let tb = 1.0;
        const db = curB - prevB;
        if (db !== 0) {
          const t1 = (lo - prevB) / db;
          const t2 = (hi - prevB) / db;
          ta = Math.max(0.0, Math.min(t1, t2));
          tb = Math.min(1.0, Math.max(t1, t2));
        }
        if (tb >= ta) {
          const pax = g.px(prevX + (curX - prevX) * ta);
          const pay = g.py(prevB + db * ta);
          const pbx = g.px(prevX + (curX - prevX) * tb);
          const pby = g.py(prevB + db * tb);
          ctx.beginPath();
          ctx.moveTo(pax - hw, pay);
          ctx.lineTo(pax + hw, pay);
          ctx.lineTo(pbx + hw, pby);
          ctx.lineTo(pbx - hw, pby);
          ctx.closePath();
          ctx.fill();
        }
      }
      const cy = g.py(curB);
      if (cy > -24 && cy < H + 24) {
        if (isSel) {
          selDotXs.push(g.px(curX));
          selDotYs.push(cy);
        } else {
          dotXs.push(g.px(curX));
          dotYs.push(cy);
        }
      }
      prevB = curB;
      prevX = curX;
    }
  }

  const tapLift = NoteHeightConstants.lift(false, g.noteScale);
  const wipeLift = NoteHeightConstants.lift(true, g.noteScale);
  const th = NoteHeightConstants.tapHeight(g.noteScale);
  const halfTh = th / 2;

  for (let i = 0; i < count; i++) {
    const n = indices ? notes[indices[i]] : notes[i];
    if (isSlideNote(n) && !DRAW_SLIDE_HEAD_BAR) continue;
    const wipe = isWipeNote(n);
    const y = g.py(n.beat.value) - (wipe ? wipeLift : tapLift);
    if (y < -24 || y > H + 24) continue;
    const hw = n.w * hwScale;
    const cx = g.px(n.x);
    const isSel = hasSelected && selected.has(n.id);
    if (wipe) {
      drawWipe(ctx, cx - hw, cx + hw, y, isSel, g.noteScale);
    } else {
      drawTap(ctx, cx - hw, y - halfTh, hw * 2, th, isSel);
    }
  }

  stampDots(ctx, dotXs, dotYs, getDotImage(false));
  stampDots(ctx, selDotXs, selDotYs, getDotImage(true));
}

function drawRange(ctx: CanvasRenderingContext2D, g: LaneGeo, s: EditorState): void {

  if (!s.rangeStart) return;
  const hiB = s.rangeEnd ?? s.rangeStart;
  const yLo = g.py(s.rangeStart.value);
  const yHi = g.py(hiB.value);
  ctx.fillStyle = 'rgba(255, 165, 0, 0.14)';
  ctx.fillRect(g.trackL, Math.min(yLo, yHi), g.trackW, Math.max(2, Math.abs(yLo - yHi)));
  ctx.strokeStyle = 'rgba(255, 165, 0, 0.9)';
  ctx.lineWidth = 2;
  for (const y of [yLo, yHi]) {
    ctx.beginPath();
    ctx.moveTo(g.trackL, y);
    ctx.lineTo(g.trackL + g.trackW, y);
    ctx.stroke();
  }
}

function drawOrder(ctx: CanvasRenderingContext2D, g: LaneGeo, state: EditorState): void {

  if (!state.editing || state.orderIDs.length === 0) return;
  const rank = new Map<NoteID, number>();
  state.orderIDs.forEach((id, k) => rank.set(id, k));
  const lo = g.beatOf(g.H) - 0.05;
  const hi = g.beatOf(0) + 0.05;
  const allNotes = state.chart.notes;

  for (const ni of state.visibleNoteIndices(g)) {
    const n = allNotes[ni];
    const k = rank.get(n.id);
    if (!isSlideNote(n) || k === undefined) continue;
    const fill = k === 0 ? rgba01(1.0, 0.24, 0.24) : rgba01(0.35, 0.78, 1.0);
    const fillRibbon = k === 0 ? rgba01(1.0, 0.24, 0.24, 0.42) : rgba01(0.35, 0.78, 1.0, 0.42);
    const fillBar = k === 0 ? rgba01(1.0, 0.24, 0.24, 0.9) : rgba01(0.35, 0.78, 1.0, 0.9);
    const hw = ((n.w / 255.0) * g.trackW) / 2.0;
    const sb = n.beat.value;
    let prevB = sb;
    let prevX = n.x;

    ctx.fillStyle = fillRibbon;
    for (const s of n.segs) {
      const curB = sb + s.beat.value;
      const curX = n.x + s.x;
      if (Math.max(prevB, curB) >= lo && Math.min(prevB, curB) <= hi) {
        let ta = 0.0;
        let tb = 1.0;
        const db = curB - prevB;
        if (db !== 0) {
          const t1 = (lo - prevB) / db;
          const t2 = (hi - prevB) / db;
          ta = Math.max(0.0, Math.min(t1, t2));
          tb = Math.min(1.0, Math.max(t1, t2));
        }
        if (tb >= ta) {
          const pax = g.px(prevX + (curX - prevX) * ta);
          const pay = g.py(prevB + db * ta);
          const pbx = g.px(prevX + (curX - prevX) * tb);
          const pby = g.py(prevB + db * tb);
          ctx.beginPath();
          ctx.moveTo(pax - hw, pay);
          ctx.lineTo(pax + hw, pay);
          ctx.lineTo(pbx + hw, pby);
          ctx.lineTo(pbx - hw, pby);
          ctx.closePath();
          ctx.fill();
        }
      }
      prevB = curB;
      prevX = curX;
    }

    const y0 = g.py(sb);
    if (y0 > -20 && y0 < g.H + 20) {

      const cx = g.px(n.x);
      roundedRectPath(ctx, cx - hw, y0 - 4, hw * 2, 8, 3);
      ctx.fillStyle = fillBar;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, y0, 12, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
      ctx.fill();
      ctx.strokeStyle = fill;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.save();
      ctx.font = `700 ${state.compactLayout ? 18 : 13}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(k + 1), cx, y0);
      ctx.restore();
    }
  }
}

function drawSprites(ctx: CanvasRenderingContext2D, g: LaneGeo, state: EditorState): void {

  if (!state.editing || state.pluginSprites.length === 0) return;
  for (const sp of state.pluginSprites) {
    if (!sp.visible) continue;
    const img = PluginStore.shared.getSpriteImage(sp.folder, sp.image, () => state.emitFrame());
    if (!img || !img.complete || img.naturalWidth <= 0) continue;
    const w = g.trackW * (sp.width / 100.0);
    const cx = g.trackL + g.trackW * (sp.x / 100.0);
    if (sp.endBeat !== null && sp.endBeat !== undefined) {
      const y1 = g.py(sp.beat);
      const y2 = g.py(sp.endBeat);
      const top = Math.min(y1, y2);
      const h = Math.max(1, Math.abs(y2 - y1));
      if (top + h < 0 || top > g.H) continue;
      ctx.drawImage(img, cx - w / 2.0, top, w, h);
    } else {
      const aspect = img.naturalWidth > 0 ? img.naturalHeight / img.naturalWidth : 1.0;
      const h = w * aspect;
      const cy = g.py(sp.beat);
      if (cy < -h || cy > g.H + h) continue;
      ctx.drawImage(img, cx - w / 2.0, cy - h / 2.0, w, h);
    }
  }
}

function drawSlideModify(ctx: CanvasRenderingContext2D, g: LaneGeo, state: EditorState): void {

  if ((state.tool !== 'slideModify' && state.tool !== 'addSegment') || state.modifySlideID === null) return;
  const ni = state.indexOfNote(state.modifySlideID);
  if (ni === null) return;
  const n = state.chart.notes[ni];
  for (let j = 0; j < n.segs.length; j++) {
    const grabbed = j === state.modifySegIndex;
    if (!grabbed && !DRAW_SEG_RINGS) continue;
    const s = n.segs[j];
    const px = g.px(n.x + s.x);
    const py = g.py(n.beat.value + s.beat.value);
    if (py < -20 || py > g.H + 20) continue;
    ctx.beginPath();
    ctx.arc(px, py, 15, 0, Math.PI * 2);
    ctx.strokeStyle = grabbed ? '#ffffff' : SwiftColors.laneCyan;
    ctx.lineWidth = grabbed ? 3 : 2;
    ctx.stroke();
  }
}

function drawSlideDraft(ctx: CanvasRenderingContext2D, g: LaneGeo, state: EditorState): void {

  const d = state.slideDraft;
  const last = state.slideDraftLastPoint();
  if (!d || !last) return;
  if (state.indexOfNote(d.noteID) === null) {
    ctx.save();
    ctx.globalAlpha = 0.8;
    drawNotes(ctx, g, [{ beat: d.beat, x: d.x, w: d.w, segs: [], extra: {}, id: d.noteID }]);
    ctx.restore();
  }
  const px = g.px(last.x);
  const py = g.py(last.beat.value);
  ctx.beginPath();
  ctx.arc(px, py, 14, 0, Math.PI * 2);
  ctx.strokeStyle = SwiftColors.laneCyan;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawGhost(ctx: CanvasRenderingContext2D, g: LaneGeo, gh: Ghost): void {

  const segs =
    gh.endBeat && gh.endX !== undefined
      ? [{ beat: gh.endBeat.sub(gh.beat), x: gh.endX - gh.x }]
      : [];
  const n: Note = {
    beat: gh.beat,
    x: gh.x,
    w: gh.w,
    type: gh.tool === 'wipe' ? 4 : undefined,
    segs,
    extra: {},
    id: 0,
  };
  ctx.save();
  ctx.globalAlpha = 0.55;
  drawNotes(ctx, g, [n]);
  ctx.restore();
}

function drawLasso(ctx: CanvasRenderingContext2D, state: EditorState): void {

  const pts = state.lassoPoints;
  const isLasso = state.bpmDetectMode ? state.bpmDetect.tool === 'lasso' : state.tool === 'lasso';
  if (!isLasso || pts.length < 2) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  ctx.lineTo(pts[0].x, pts[0].y);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([3, 4]);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.setLineDash([7, 5]);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function drawBPMDetectScene(ctx: CanvasRenderingContext2D, g: LaneGeo, state: EditorState): void {
  const x0 = g.trackL;
  const w = g.trackW;
  const loSec = g.beatOf(g.H);
  const hiSec = g.beatOf(0);

  const fontScale = state.compactLayout ? 1.55 : 1.0;

  const stepSec = g.ppb >= 90 ? 1.0 : g.ppb >= 40 ? 2.0 : 5.0;
  const sStart = Math.max(0, Math.floor(loSec / stepSec));
  const sEnd = Math.max(sStart, Math.ceil(hiSec / stepSec));
  if (sEnd - sStart <= 120) {
    ctx.save();
    const rulerPx = Math.round(9.5 * (state.compactLayout ? 1.25 : 1.0));
    ctx.font = `500 ${rulerPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = sStart; k <= sEnd; k++) {
      const s = k * stepSec;
      const y = g.py(s);
      if (y < -14 || y > g.H + 14) continue;
      ctx.fillText(`${Math.round(s)}s`, g.trackL - 3, y);
    }
    ctx.restore();
  }

  const calc = state.bpmDetect.computed();
  const activeSeg = state.bpmDetectActiveSegment();

  if (state.bpmDetect.previewClick) {
    const targetSegs =
      state.bpmDetect.selectedIDs.size > 0 && activeSeg ? [activeSeg] : calc.segments;
    ctx.save();
    ctx.fillStyle = 'rgba(80, 245, 190, 0.61)';
    for (let i = 0; i < targetSegs.length; i++) {
      const seg = targetSegs[i];
      const segLo =
        state.bpmDetect.selectedIDs.size > 0
          ? Math.max(0, loSec)
          : Math.max(0, Math.max(loSec, seg.fromMs / 1000.0));
      const segHi =
        state.bpmDetect.selectedIDs.size > 0 || i === targetSegs.length - 1
          ? Math.max(0, hiSec)
          : Math.min(Math.max(0, hiSec), seg.toMs / 1000.0);
      if (segHi < segLo) continue;
      const times = previewBeatTimesForSegment(seg, segLo, segHi);
      for (const t of times) {
        const y = g.py(t);
        if (y < -2 || y > g.H + 2) continue;
        ctx.fillRect(x0, y - 0.75, w, 1.5);
      }
    }
    ctx.restore();
  }

  for (let idx = 0; idx < calc.ordered.length; idx++) {
    const m = calc.ordered[idx];
    const y = g.py(m.timeMs / 1000.0);
    if (y < -20 || y > g.H + 20) continue;
    const isSel = state.bpmDetect.selectedIDs.has(m.id);
    if (idx === 0) {
      ctx.fillStyle = 'rgba(255, 215, 64, 0.75)';
    } else if (isSel) {
      ctx.fillStyle = 'rgba(255, 110, 110, 0.67)';
    } else {
      ctx.fillStyle = 'rgba(120, 225, 255, 0.43)';
    }
    ctx.fillRect(x0, y - 0.75, w, 1.5);

    const b = calc.beatsByID.get(m.id);
    if (b) {
      const prefix = idx === 0 ? '★' : '';
      ctx.save();
      ctx.font = `${idx === 0 ? '700' : '600'} ${Math.round(10.5 * fontScale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.lineWidth = state.compactLayout ? 3 : 2;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillStyle = idx === 0 ? 'rgba(255, 215, 64, 0.96)' : 'rgba(216, 248, 255, 0.92)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.strokeText(`${prefix}${b.label}`, x0 + 4, y - 3);
      ctx.fillText(`${prefix}${b.label}`, x0 + 4, y - 3);
      ctx.restore();
    }
  }

  for (const seg of calc.segments) {
    if (seg.bpm === null) continue;
    const midSec = (seg.fromMs + seg.toMs) * 0.0005;
    const y = g.py(midSec);
    if (y < -16 || y > g.H + 16) continue;
    const isActive = activeSeg?.toID === seg.toID;
    ctx.save();
    const bpmFontPx = Math.round((isActive ? 11.5 : 10) * fontScale);
    ctx.font = `${isActive ? '700' : '600'} ${bpmFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.lineWidth = state.compactLayout ? 3.5 : 2;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
    ctx.fillStyle = isActive ? 'rgba(100, 255, 218, 0.98)' : 'rgba(255, 255, 255, 0.80)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const label = `${seg.bpm.toFixed(3)} BPM (${seg.spanText}拍)`;
    ctx.strokeText(label, x0 + w - 6, y);
    ctx.fillText(label, x0 + w - 6, y);
    ctx.restore();
  }

  if (state.bpmDetect.rangeStartSec !== null) {
    const s0 = state.bpmDetect.rangeStartSec;
    const s1 = state.bpmDetect.rangeEndSec ?? s0;
    const yLo = g.py(s0);
    const yHi = g.py(s1);
    ctx.fillStyle = 'rgba(255, 149, 0, 0.14)';
    ctx.fillRect(x0, Math.min(yLo, yHi), w, Math.max(2, Math.abs(yLo - yHi)));
    ctx.fillStyle = 'rgba(255, 149, 0, 0.90)';
    ctx.fillRect(x0, yLo - 1, w, 2);
    ctx.fillRect(x0, yHi - 1, w, 2);
  }

  const tapLift = NoteHeightConstants.lift(false, g.noteScale);
  const th = NoteHeightConstants.tapHeight(g.noteScale);
  const halfTh = th / 2;
  const barMarginSec = g.ppb > 0 ? (tapLift + th + 24.0) / g.ppb : 0.25;
  const visLo = loSec - barMarginSec;
  const visHi = hiSec + barMarginSec;
  const drawMarkers = () => {
    for (const m of state.bpmDetect.markers) {
      const s = m.timeMs / 1000.0;
      if (s < visLo || s > visHi) continue;
      const isSel = state.bpmDetect.selectedIDs.has(m.id);
      const hw = (m.w / 255.0) * g.trackW * 0.5;
      const cx = g.px(m.x);
      const y = g.py(s) - tapLift;
      drawTap(ctx, cx - hw, y - halfTh, hw * 2, th, isSel);
    }
  };
  if (state.clipNotesToTrack) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(g.trackL, 0, g.trackW, g.H);
    ctx.clip();
    drawMarkers();
    ctx.restore();
  } else {
    drawMarkers();
  }
}

export const LaneRenderer = {
  draw(
    ctx: CanvasRenderingContext2D,
    size: { width: number; height: number },
    state: EditorState,
    skipAudioVisuals = false
  ): void {

    const g = state.geo(size.width, size.height);
    if (g.bpmDetectMode) {
      ctx.fillStyle = SwiftColors.timePanel;
      ctx.fillRect(0, 0, g.trackL, g.H);
      if (!skipAudioVisuals) drawAudioVisuals(ctx, g, state);
      drawVLines(ctx, g, state.gridLines);
      drawBPMDetectScene(ctx, g, state);
      drawLasso(ctx, state);
      drawPlayline(ctx, g);
      return;
    }
    if (g.fx) {
      drawFX(ctx, g, state, skipAudioVisuals);
      return;
    }

    ctx.fillStyle = SwiftColors.timePanel;
    ctx.fillRect(0, 0, g.trackL, g.H);
    if (!skipAudioVisuals) drawAudioVisuals(ctx, g, state);
    drawVLines(ctx, g, state.gridLines);
    drawHLines(ctx, g, state.snapDen);
    drawBPM(ctx, g, state);
    drawEffects(ctx, g, state);
    drawRange(ctx, g, state);

    const allNotes = state.chart.notes;
    const visible = state.visibleNoteIndices(g);
    const drawIndices = visible.length === allNotes.length ? undefined : visible;

    if (state.clipNotesToTrack) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(g.trackL, 0, g.trackW, g.H);
      ctx.clip();
      drawNotes(ctx, g, allNotes, state.selectedIDs, drawIndices);
      ctx.restore();
    } else {
      drawNotes(ctx, g, allNotes, state.selectedIDs, drawIndices);
    }

    drawOrder(ctx, g, state);
    drawSprites(ctx, g, state);
    drawSlideModify(ctx, g, state);
    drawSlideDraft(ctx, g, state);
    if (state.ghost) drawGhost(ctx, g, state.ghost);
    drawLasso(ctx, state);
    drawPlayline(ctx, g);
    drawLabels(ctx, g, undefined, undefined, undefined, null, state.compactLayout ? 28 : 20.5);
  },
};
