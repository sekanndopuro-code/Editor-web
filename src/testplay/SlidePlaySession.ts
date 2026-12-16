// Pure TypeScript TestPlay game + WebGL2 frame session (zero React/DOM dependencies).
// Runs identically inside testPlayWorker.ts (OffscreenCanvas) or main-thread fallback (HTMLCanvasElement).
import { SlideChart, SlideEngine, slideTrunc, type SlideJudgeEvent } from './SlideCore';
import { collectSlideGeometry, FloatVertexBuffer } from './SlideGeometry';
import {
  SlideFrame,
  SlideHitLight,
  SlideHUD,
  SlideJudgeText,
  SlidePlane,
  SlideScroll,
} from './SlideLayout';
import type { LoadedSkinAtlas } from './SlideSkinAtlas';
import {
  SlideWebGLRenderer,
  type BackgroundImageSource,
  type RenderCanvasTarget,
} from './SlideWebGLRenderer';

export interface SlideFinishSummary {
  readonly score: number;
  readonly maxCombo: number;
  readonly acc: number;
  readonly rank: number;
  readonly n2: number;
  readonly n4: number;
  readonly n8: number;
  readonly n1: number;
}

export interface SlideSessionSettings {
  speedN: number;
  judgeLevel: number;
  hitSound: boolean;
  autoPlay: boolean;
}

interface HitFX {
  x: number; // 0..255
  born: number; // wallSec
  loop: boolean;
  noteIndex: number | null;
}

export const MAX_LIVE_HIT_FX = 8;
export const HIT_FX_COALESCE_X = 18;
export const HIT_FX_COALESCE_SEC = 0.04;

export function shouldCoalesceHitFX(
  existingX: number,
  existingBorn: number,
  newX: number,
  newWall: number
): boolean {
  return Math.abs(existingX - newX) <= HIT_FX_COALESCE_X && newWall - existingBorn < HIT_FX_COALESCE_SEC;
}

const TOUCH_RING_DURATION_MS = 320;
const TOUCH_RING_START_R = 10;
const TOUCH_RING_END_R = 42;
const TOUCH_RING_HALF_W = 1.25;
const TOUCH_HOLD_DOT_R = 18;
const TOUCH_HOLD_BORDER_HALF_W = 0.75;

function pushGlyphIndices(
  buf: FloatVertexBuffer,
  atlas: LoadedSkinAtlas,
  indices: readonly number[],
  centerX: number,
  centerY: number,
  unit: number,
  isCombo: boolean,
  r: number,
  g: number,
  b: number
): void {
  const count = indices.length;
  if (count === 0) return;
  const font = isCombo ? SlideHUD.combo : SlideHUD.number;
  const cellW = isCombo ? 136 : 70;
  const cellH = isCombo ? 159 : 79;
  const gw = cellW * font.glyphScale * unit;
  const gh = cellH * font.glyphScale * unit;
  const prefix = isCombo ? 'combo' : 'num';

  for (let pos = 0; pos < count; pos++) {
    const frame = atlas.frames[`${prefix}${indices[pos]}`];
    if (frame) {
      const gx = centerX + SlideHUD.glyphCenterX(pos, count, font.pitch) * unit;
      buf.pushAtlasSprite(
        frame,
        atlas.width,
        atlas.height,
        gx - gw * 0.5,
        centerY - gh * 0.5,
        gx + gw * 0.5,
        centerY + gh * 0.5,
        0,
        0,
        1,
        1,
        r,
        g,
        b,
        1
      );
    }
  }
}

function getBgSize(img: BackgroundImageSource | null): { w: number; h: number } {
  if (!img) return { w: 0, h: 0 };
  if ('naturalWidth' in img) {
    return { w: img.naturalWidth, h: img.naturalHeight };
  }
  return { w: img.width, h: img.height };
}

export class SlidePlaySession {
  readonly slide: SlideChart;
  readonly engine: SlideEngine;
  readonly renderer: SlideWebGLRenderer;
  private readonly canvas: RenderCanvasTarget;

  bgDim: number;
  touchEffect: boolean;
  settings: SlideSessionSettings;

  atlas: LoadedSkinAtlas | null = null;
  bgImage: BackgroundImageSource | null = null;

  onHitSound?: () => void;
  onFinished?: (summary: SlideFinishSummary) => void;

  // Visual effect state (matches SlideGameView.swift)
  private fxLive: HitFX[] = [];
  private holdFX = new Map<number, HitFX>();
  private judgeGrade = -1;
  private judgeBorn = 0;
  private judgeSubKind: 'fast' | 'late' | null = null;
  private drawHead = 0;
  private finishTriggered = false;
  private lastWallSec = 0;

  // Cached HUD glyph index arrays (rebuilt only when score/combo/acc changes)
  private lastScoreKey = -1;
  private scoreGlyphs: number[] = [];
  private lastComboKey = -1;
  private comboGlyphs: number[] = [];
  private lastAccCentiKey = -1;
  private accGlyphs: number[] = [];

  // Integrated WebGL2 touch feedback state
  private touchRings: { x: number; y: number; startMs: number }[] = [];
  private activeTouchPts = new Map<number, { x: number; y: number }>();

  // Cached projection & reusable per-frame containers
  private planeCache: {
    w: number;
    h: number;
    plane: SlidePlane;
    proj3D: Float32Array;
    ortho2D: Float32Array;
  } | null = null;
  private readonly holdingSet = new Set<number>();
  private readonly allFX: HitFX[] = [];

  // Reusable GPU vertex buffers
  private readonly bgBuf = new FloatVertexBuffer(64);
  private readonly flatSolidBuf = new FloatVertexBuffer(64);
  private readonly planeSolidBuf = new FloatVertexBuffer(64);
  private readonly ribbonBuf = new FloatVertexBuffer(8192);
  private readonly tapBuf = new FloatVertexBuffer(2048);
  private readonly wipeBuf = new FloatVertexBuffer(2048);
  private readonly headBuf = new FloatVertexBuffer(2048);
  private readonly planeTexBuf = new FloatVertexBuffer(8192);
  private readonly light2Buf = new FloatVertexBuffer(1024);
  private readonly hudTexBuf = new FloatVertexBuffer(2048);
  private readonly lightHexBuf = new FloatVertexBuffer(1024);

  constructor(
    canvas: RenderCanvasTarget,
    slide: SlideChart,
    skipBeforeMs: number | null,
    settings: SlideSessionSettings,
    bgDim: number,
    touchEffect: boolean
  ) {
    this.canvas = canvas;
    this.slide = slide;
    this.bgDim = bgDim;
    this.touchEffect = touchEffect;
    this.settings = { ...settings };

    this.renderer = new SlideWebGLRenderer(canvas);
    this.engine = new SlideEngine(slide, settings.judgeLevel, skipBeforeMs);
    this.engine.setAutoPlay(settings.autoPlay);

    this.engine.onHitSound = () => {
      if (this.settings.hitSound) {
        this.onHitSound?.();
      }
    };
    this.engine.onJudge = (ev: SlideJudgeEvent) => {
      const wall = this.lastWallSec;
      if (ev.kind === 'head') {
        this.judgeGrade = SlideJudgeText.frame(ev.grade);
        this.judgeBorn = wall;
        this.judgeSubKind = (ev.grade === 4 || ev.grade === 8) ? (ev.early ? 'fast' : 'late') : null;
        if (ev.grade !== 1) {
          this.spawnHitFX(ev.x, wall);
        }
      } else if (ev.kind === 'wipe') {
        this.spawnHitFX(ev.x, wall);
      }
    };
  }

  updateSettings(partial: Partial<SlideSessionSettings>): void {
    if (partial.speedN !== undefined) this.settings.speedN = partial.speedN;
    if (partial.hitSound !== undefined) this.settings.hitSound = partial.hitSound;
    if (partial.judgeLevel !== undefined) {
      this.settings.judgeLevel = partial.judgeLevel;
      this.engine.setLevel(partial.judgeLevel);
    }
    if (partial.autoPlay !== undefined) {
      this.settings.autoPlay = partial.autoPlay;
      this.engine.setAutoPlay(partial.autoPlay);
    }
  }

  releaseTouches(): void {
    this.engine.releaseAllTouches();
    this.activeTouchPts.clear();
  }

  reset(skipBeforeMs: number | null): void {
    this.engine.setLevel(this.settings.judgeLevel);
    this.engine.setAutoPlay(this.settings.autoPlay);
    this.engine.reset(skipBeforeMs);
    this.fxLive.length = 0;
    this.holdFX.clear();
    this.touchRings.length = 0;
    this.activeTouchPts.clear();
    this.judgeGrade = -1;
    this.judgeSubKind = null;
    this.drawHead = 0;
    this.finishTriggered = false;
    this.lastScoreKey = -1;
    this.lastComboKey = -1;
    this.lastAccCentiKey = -1;
  }

  private spawnHitFX(x: number, wall: number): void {
    const live = this.fxLive;
    for (let i = 0; i < live.length; i++) {
      const fx = live[i];
      if (shouldCoalesceHitFX(fx.x, fx.born, x, wall)) {
        fx.x = x;
        fx.born = wall;
        return;
      }
    }
    if (live.length >= MAX_LIVE_HIT_FX) {
      let oldestIdx = 0;
      let oldestBorn = live[0].born;
      for (let i = 1; i < live.length; i++) {
        if (live[i].born < oldestBorn) {
          oldestBorn = live[i].born;
          oldestIdx = i;
        }
      }
      live[oldestIdx].x = x;
      live[oldestIdx].born = wall;
      return;
    }
    live.push({ x, born: wall, loop: false, noteIndex: null });
  }

  isIdleAfterFinish(wallSec: number): boolean {
    if (!this.finishTriggered) return false;
    if (this.fxLive.length > 0 || this.holdFX.size > 0 || this.touchRings.length > 0) return false;
    return this.judgeGrade < 0 || wallSec - this.judgeBorn >= 0.35;
  }

  handlePointer(
    phase: 0 | 1 | 2,
    id: number,
    x: number,
    y: number,
    width: number,
    nowMs: number,
    wallSec: number,
    runFollow = true
  ): void {
    this.lastWallSec = wallSec;
    if (this.touchEffect) {
      if (phase === 0) {
        const existing = this.activeTouchPts.get(id);
        if (existing) {
          existing.x = x;
          existing.y = y;
        } else {
          this.activeTouchPts.set(id, { x, y });
        }
        this.touchRings.push({ x, y, startMs: wallSec * 1000 });
      } else if (phase === 1) {
        const existing = this.activeTouchPts.get(id);
        if (existing) {
          existing.x = x;
          existing.y = y;
        } else {
          this.activeTouchPts.set(id, { x, y });
        }
      } else {
        this.activeTouchPts.delete(id);
      }
    }

    if (this.engine.autoPlay) return;
    this.engine.areaWidth = width;
    this.engine.fieldWidth = width;
    if (phase === 0) {
      this.engine.touchBegan(id, x, nowMs);
    } else if (phase === 1) {
      this.engine.touchMoved(id, x, nowMs, runFollow);
    } else {
      this.engine.touchEnded(id, x, nowMs);
    }
  }

  renderFrame(
    wallSec: number,
    nowMs: number,
    running: boolean,
    cssW: number,
    cssH: number,
    dpr: number
  ): void {
    this.lastWallSec = wallSec;
    const pixelW = Math.max(1, Math.round(cssW * dpr));
    const pixelH = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
    }

    const atlas = this.atlas;
    this.renderer.syncAtlas(atlas);
    this.renderer.syncBackground(this.bgImage);

    if (running) {
      this.engine.update(nowMs);
      if (!this.finishTriggered && this.engine.isFinished(nowMs)) {
        this.finishTriggered = true;
        const sc = this.engine.score;
        this.onFinished?.({
          score: sc.total,
          maxCombo: sc.maxCombo,
          acc: sc.accPercent,
          rank: sc.rank,
          n2: sc.n2,
          n4: sc.n4,
          n8: sc.n8,
          n1: sc.n1,
        });
      }
    }

    let cached = this.planeCache;
    if (!cached || cached.w !== cssW || cached.h !== cssH) {
      const nextPlane = new SlidePlane(cssW, cssH);
      cached = {
        w: cssW,
        h: cssH,
        plane: nextPlane,
        proj3D: nextPlane.projectionMatrix3D(),
        ortho2D: nextPlane.orthoMatrix2D(),
      };
      this.planeCache = cached;
    }
    const { plane, proj3D, ortho2D } = cached;
    const u = plane.unit;
    const fw = plane.fieldWidth;
    const toLX = fw / 255.0;
    const speedN = this.settings.speedN;
    const scale = SlideScroll.planeUnitsPerP(speedN);
    const spawn = SlideScroll.spawnDistance(speedN);
    const pNow = this.slide.pNow(nowMs);

    this.bgBuf.clear();
    this.flatSolidBuf.clear();
    this.planeSolidBuf.clear();
    this.ribbonBuf.clear();
    this.planeTexBuf.clear();
    this.light2Buf.clear();
    this.hudTexBuf.clear();
    this.lightHexBuf.clear();

    this.renderer.beginFrame(pixelW, pixelH);

    // 1) Background (aspect-fill + bgDim)
    const bgSize = getBgSize(this.bgImage);
    if (bgSize.w > 0 && bgSize.h > 0) {
      const imgAspect = bgSize.w / bgSize.h;
      const viewAspect = cssW / cssH;
      let u0 = 0, v0 = 0, u1 = 1, v1 = 1;
      if (imgAspect > viewAspect) {
        const keep = viewAspect / imgAspect;
        u0 = (1 - keep) * 0.5;
        u1 = 1 - u0;
      } else {
        const keep = imgAspect / viewAspect;
        v0 = (1 - keep) * 0.5;
        v1 = 1 - v0;
      }
      // Apply bgDim directly via vertex tint in a single opaque pass (saves 1 full-screen alpha-blend pass)
      const bgShade = Math.max(0, Math.min(1, 1 - this.bgDim));
      this.bgBuf.pushTexturedQuad(0, 0, cssW, cssH, u0, v0, u1, v1, bgShade, bgShade, bgShade, 1);
      this.renderer.drawTextured(this.bgBuf, ortho2D, true, false, true);
    }

    // 2a) 3D Field dark backdrop (#09090C, a = 217/255)
    this.planeSolidBuf.pushSolidRect(0, 0, fw, 1200, 9 / 255, 9 / 255, 12 / 255, 217 / 255);
    this.renderer.drawSolid(this.planeSolidBuf, proj3D);

    // 2b) 3D Left & Right Borders (bar0 texture, right border horizontally flipped)
    if (atlas && atlas.frames.bar0) {
      const barW = SlideFrame.barWidth;
      const inset = SlideFrame.barInset;
      this.planeTexBuf.pushAtlasSprite(atlas.frames.bar0, atlas.width, atlas.height, inset - barW, 0, inset, 1080, 0, 0, 1, 1);
      this.planeTexBuf.pushAtlasSprite(atlas.frames.bar0, atlas.width, atlas.height, fw - inset, 0, fw - inset + barW, 1080, 1, 0, 0, 1);
      this.renderer.drawTextured(this.planeTexBuf, proj3D, false, false);
      this.planeTexBuf.clear();
    }

    // 2c) Collect slides, taps, wipes, and slide heads
    const holding = this.holdingSet;
    holding.clear();
    const notes = this.slide.notes;
    let i = this.drawHead;

    const note0Frame = atlas?.frames.note0;
    const note1Frame = atlas?.frames.note1;
    const note3Frame = atlas?.frames.note3;

    this.tapBuf.clear();
    this.wipeBuf.clear();
    this.headBuf.clear();

    while (i < notes.length) {
      const note = notes[i];
      const dist = note.pStart - pNow;
      if (!(note.startMs <= nowMs + 170 || dist <= spawn)) {
        if (!this.engine.chart.hasNonMonotonePStart) break;
        i += 1;
        continue;
      }
      i += 1;
      if (note.skipped) {
        if (i - 1 === this.drawHead) this.drawHead += 1;
        continue;
      }
      const endPassed = note.isSlide ? note.endMs < nowMs : note.startMs < nowMs;
      if (endPassed && note.pEnd < pNow - 1000) {
        if (i - 1 === this.drawHead) this.drawHead += 1;
        continue;
      }
      if (note.isSlide) {
        const { headCap } = collectSlideGeometry(
          note,
          pNow,
          speedN,
          fw,
          this.engine.mirror,
          this.ribbonBuf,
          holding
        );
        if (headCap && atlas && note3Frame) {
          this.headBuf.pushAtlas3SliceNote(
            note3Frame,
            atlas.width,
            atlas.height,
            headCap.cx,
            headCap.cy,
            headCap.width,
            24.0,
            89.0 / 205.0,
            128.0 / 205.0,
            (89.0 * 24.0) / 56.0,
            (77.0 * 24.0) / 56.0
          );
        }
      } else if (note.isType4) {
        if (note.hit) {
          if (i - 1 === this.drawHead && note.judged) this.drawHead += 1;
          continue;
        }
        const y = dist * scale;
        if (y >= -80 && y <= 1080 + 80 && atlas && note1Frame) {
          this.wipeBuf.pushAtlas3SliceNote(
            note1Frame,
            atlas.width,
            atlas.height,
            this.engine.displayX(note.x) * toLX,
            1080.0 - y,
            note.w * toLX,
            SlideFrame.wipeHeight,
            21.0 / 46.0,
            25.0 / 46.0,
            (21.0 * SlideFrame.wipeHeight) / SlideFrame.wipeImagePx,
            (21.0 * SlideFrame.wipeHeight) / SlideFrame.wipeImagePx
          );
        }
      } else {
        if (note.hit) {
          if (i - 1 === this.drawHead && note.judged) this.drawHead += 1;
          continue;
        }
        const y = dist * scale;
        if (y >= -80 && y <= 1080 + 80 && atlas && note0Frame) {
          this.tapBuf.pushAtlas3SliceNote(
            note0Frame,
            atlas.width,
            atlas.height,
            this.engine.displayX(note.x) * toLX,
            1080.0 - y,
            note.w * toLX,
            24.0,
            80.0 / 243.0,
            166.0 / 243.0,
            (80.0 * 24.0) / 56.0,
            (77.0 * 24.0) / 56.0
          );
        }
      }
    }

    // Update holdFX
    for (const idx of this.holdFX.keys()) {
      if (!holding.has(idx)) {
        this.holdFX.delete(idx);
      }
    }
    for (let j = this.drawHead; j < notes.length; j++) {
      const note = notes[j];
      if (note.startMs > nowMs + 200) break;
      if (!note.isSlide || !holding.has(note.index)) continue;
      const hx = this.engine.displayX(note.trajectoryX(slideTrunc(nowMs)));
      const existing = this.holdFX.get(note.index);
      if (existing) {
        existing.x = hx;
      } else {
        this.holdFX.set(note.index, { x: hx, born: wallSec, loop: true, noteIndex: note.index });
      }
    }

    // Prune expired fxLive in-place
    if (this.fxLive.length > 0) {
      const maxAge = Math.max(
        SlideHitLight.frameMs2 * SlideHitLight.count2,
        SlideHitLight.frameMs * (SlideHitLight.count - 1)
      );
      let keep = 0;
      for (let f = 0; f < this.fxLive.length; f++) {
        const fx = this.fxLive[f];
        if ((wallSec - fx.born) * 1000 < maxAge) {
          this.fxLive[keep++] = fx;
        }
      }
      this.fxLive.length = keep;
    }

    // Draw slide ribbons (1 GPU draw call, zero seams)
    this.renderer.drawSolid(this.ribbonBuf, proj3D);

    // 2d-2f) Batch Judge line + Notes (tap / wipe / slide head) + Judge text into 1 single 3D draw call
    this.planeTexBuf.clear();
    if (atlas && atlas.frames.judge) {
      this.planeTexBuf.pushAtlasSprite(atlas.frames.judge, atlas.width, atlas.height, 0, 1080 - 14, fw, 1080 + 14);
    }
    this.planeTexBuf.append(this.tapBuf);
    this.planeTexBuf.append(this.wipeBuf);
    this.planeTexBuf.append(this.headBuf);
    if (this.judgeGrade >= 0 && atlas) {
      const jFrame = atlas.frames[`score${this.judgeGrade}`];
      if (jFrame) {
        const age = Math.max(0, wallSec - this.judgeBorn);
        const hold = 0.165;
        const fade = 0.165;
        const alpha = age < hold ? 1.0 : Math.max(0.0, 1.0 - (age - hold) / fade);
        if (alpha > 0.001) {
          const pop = age < hold ? 1.0 + 0.15 * (1.0 - age / hold) : 1.0;
          const jw = SlideJudgeText.size.w * pop;
          const jh = SlideJudgeText.size.h * pop;
          const jx = fw * 0.5;
          const jy = 1080.0 - SlideJudgeText.centerY;
          this.planeTexBuf.pushAtlasSprite(
            jFrame,
            atlas.width,
            atlas.height,
            jx - jw * 0.5,
            jy - jh * 0.5,
            jx + jw * 0.5,
            jy + jh * 0.5,
            0,
            0,
            1,
            1,
            1,
            1,
            1,
            alpha
          );
          if (this.judgeSubKind) {
            const subFrame = atlas.frames[this.judgeSubKind];
            if (subFrame) {
              const jwSub = 190 * pop;
              const jhSub = 52 * pop;
              const jySub = jy - jh * 0.62;
              this.planeTexBuf.pushAtlasSprite(
                subFrame,
                atlas.width,
                atlas.height,
                jx - jwSub * 0.5,
                jySub - jhSub * 0.5,
                jx + jwSub * 0.5,
                jySub + jhSub * 0.5,
                0,
                0,
                1,
                1,
                1,
                1,
                1,
                alpha
              );
            }
          }
        }
      }
    }
    this.renderer.drawTextured(this.planeTexBuf, proj3D, false, false);

    // 3) Hit light light2 (3D plane, Screen blend, behind HUD)
    const allFX = this.allFX;
    allFX.length = 0;
    for (let f = 0; f < this.fxLive.length; f++) allFX.push(this.fxLive[f]);
    for (const hfx of this.holdFX.values()) allFX.push(hfx);
    if (atlas && allFX.length > 0) {
      const wLight2 = SlideHitLight.size2.w;
      const hLight2 = SlideHitLight.size2.h;
      const lyJudge = SlidePlane.planeHeight;
      for (let f = 0; f < allFX.length; f++) {
        const fx = allFX[f];
        const age = Math.max(0, (wallSec - fx.born) * 1000);
        let f2 = Math.floor(age / SlideHitLight.frameMs2);
        if (fx.loop) f2 %= SlideHitLight.count2;
        if (f2 >= SlideHitLight.count2) continue;
        const frame = atlas.frames[`light2_${f2}`];
        if (!frame) continue;
        const lx = fx.x * toLX;
        this.light2Buf.pushAtlasSprite(
          frame,
          atlas.width,
          atlas.height,
          lx - wLight2 * 0.5,
          lyJudge - hLight2 * 0.5,
          lx + wLight2 * 0.5,
          lyJudge + hLight2 * 0.5
        );
      }
      this.renderer.drawTextured(this.light2Buf, proj3D, false, true);
    }

    // 4) 2D HUD (Pause button, HP bar, Score #6ECAEE, Combo #FFFFFF, Acc #C24954)
    if (atlas) {
      if (atlas.frames.pause) {
        this.hudTexBuf.pushAtlasSprite(atlas.frames.pause, atlas.width, atlas.height, 0, 8 * u, 120 * u, 108 * u);
      }
      if (atlas.frames.hp0) {
        const fwHP = 538 * u;
        const fhHP = 54 * u;
        const cx = cssW - fwHP * 0.5;
        const cy = 37 * u;
        this.hudTexBuf.pushAtlasSprite(
          atlas.frames.hp0,
          atlas.width,
          atlas.height,
          cx - fwHP * 0.5,
          cy - fhHP * 0.5,
          cx + fwHP * 0.5,
          cy + fhHP * 0.5
        );
      }
      const hpRatio = Math.min(Math.max(this.engine.score.gaugeB, 0), 1);
      if (hpRatio > 0.001 && atlas.frames.hp1) {
        const full = 469 * u;
        const barW = full * hpRatio;
        const barH = 28 * u;
        const right = cssW - 18 * u;
        const cy = 37 * u;
        this.hudTexBuf.pushAtlasSprite(
          atlas.frames.hp1,
          atlas.width,
          atlas.height,
          right - barW,
          cy - barH * 0.5,
          right,
          cy + barH * 0.5,
          1 - hpRatio,
          0,
          1,
          1
        );
      }

      const sc = this.engine.score;
      if (sc.total !== this.lastScoreKey) {
        this.lastScoreKey = sc.total;
        this.scoreGlyphs = SlideHUD.indices(String(sc.total));
      }
      if (sc.combo !== this.lastComboKey) {
        this.lastComboKey = sc.combo;
        this.comboGlyphs = sc.combo > 0 ? SlideHUD.indices(String(sc.combo)) : [];
      }
      const accCenti = Math.max(0, Math.round(sc.accPercent * 100));
      if (accCenti !== this.lastAccCentiKey) {
        this.lastAccCentiKey = accCenti;
        const whole = Math.floor(accCenti / 100);
        const frac = accCenti % 100;
        this.accGlyphs = SlideHUD.indices(`${whole}.${frac < 10 ? '0' : ''}${frac}%`);
      }
      pushGlyphIndices(this.hudTexBuf, atlas, this.scoreGlyphs, cssW * 0.5, SlideHUD.scoreY * u, u, false, 0x6e / 255, 0xca / 255, 0xee / 255);
      if (this.comboGlyphs.length > 0) {
        pushGlyphIndices(this.hudTexBuf, atlas, this.comboGlyphs, cssW * 0.5, SlideHUD.comboY * u, u, true, 1, 1, 1);
      }
      pushGlyphIndices(this.hudTexBuf, atlas, this.accGlyphs, cssW * 0.5, SlideHUD.accY * u, u, false, 0xc2 / 255, 0x49 / 255, 0x54 / 255);
      this.renderer.drawTextured(this.hudTexBuf, ortho2D, false, false);
    }

    // 5) 2D Hex Hit lights (light1..15, Screen blend, on top of HUD)
    if (atlas && allFX.length > 0) {
      const k = SlideHitLight.visualScale;
      const wHex = SlideHitLight.size.w * k * u;
      const hHex = SlideHitLight.size.h * k * u;
      const yOffHex = SlideHitLight.offsetY2D * u;
      for (let f = 0; f < allFX.length; f++) {
        const fx = allFX[f];
        const age = Math.max(0, (wallSec - fx.born) * 1000);
        let f1: number;
        if (fx.loop) {
          const span = SlideHitLight.count - SlideHitLight.holdLoopFrom;
          f1 = SlideHitLight.holdLoopFrom + (Math.floor(age / SlideHitLight.frameMs) % span);
        } else {
          f1 = 1 + Math.floor(age / SlideHitLight.frameMs);
        }
        if (f1 >= SlideHitLight.count) continue;
        const frame = atlas.frames[`light${f1}`];
        if (!frame) continue;
        const p = plane.screen(fx.x * toLX, 0);
        const px = p.x;
        const py = p.y + yOffHex;
        this.lightHexBuf.pushAtlasSprite(
          frame,
          atlas.width,
          atlas.height,
          px - wHex * 0.5,
          py - hHex * 0.5,
          px + wHex * 0.5,
          py + hHex * 0.5
        );
      }
      this.renderer.drawTextured(this.lightHexBuf, ortho2D, false, true);
    }

    // 6) Integrated 2D Touch feedback (WebGL2 — zero extra 2D canvas or compositor layer)
    if (this.touchEffect && (this.touchRings.length > 0 || this.activeTouchPts.size > 0)) {
      this.flatSolidBuf.clear();
      const nowPerfMs = wallSec * 1000;
      let keep = 0;
      for (let rIdx = 0; rIdx < this.touchRings.length; rIdx++) {
        const ring = this.touchRings[rIdx];
        const elapsed = nowPerfMs - ring.startMs;
        if (elapsed >= TOUCH_RING_DURATION_MS) continue;
        this.touchRings[keep++] = ring;
        const t = elapsed <= 0 ? 0 : elapsed / TOUCH_RING_DURATION_MS;
        const ease = 1 - (1 - t) * (1 - t);
        const radius = TOUCH_RING_START_R + (TOUCH_RING_END_R - TOUCH_RING_START_R) * ease;
        const alpha = 0.9 * (1 - t);
        this.flatSolidBuf.pushSolidRing(
          ring.x,
          ring.y,
          radius - TOUCH_RING_HALF_W,
          radius + TOUCH_RING_HALF_W,
          1,
          1,
          1,
          alpha
        );
      }
      this.touchRings.length = keep;

      for (const pt of this.activeTouchPts.values()) {
        this.flatSolidBuf.pushSolidCircle(pt.x, pt.y, TOUCH_HOLD_DOT_R, 1, 59 / 255, 48 / 255, 0.45);
        this.flatSolidBuf.pushSolidRing(
          pt.x,
          pt.y,
          TOUCH_HOLD_DOT_R - TOUCH_HOLD_BORDER_HALF_W,
          TOUCH_HOLD_DOT_R + TOUCH_HOLD_BORDER_HALF_W,
          1,
          110 / 255,
          100 / 255,
          0.72
        );
      }
      this.renderer.drawSolid(this.flatSolidBuf, ortho2D);
    }

    this.renderer.flushFrame();
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
