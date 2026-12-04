// Fullscreen TestPlay screen with Canvas 2D 3D-perspective playfield, Web Audio sync,
// iOS27/iPadOS27 Safari multi-touch support, Autoplay, and Pause menu.
// Lazy-loaded via React.lazy so initial Editor startup stays lightweight.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { GameAudio } from '../audio/AudioEngine';
import { KeySound } from '../audio/KeySound';
import { SwiftColors } from '../state/EditorConstants';
import type { PlayableSlideChart } from './SlideChartBuilder';
import { SlideEngine, type SlideJudgeEvent, type SlideNote } from './SlideCore';
import {
  SlideFrame,
  SlideHitLight,
  SlideHUD,
  SlideJudgeText,
  SlidePlane,
  SlideScroll,
} from './SlideLayout';
import { getSkinAtlasSync, loadSkinAtlas, type LoadedSkinAtlas } from './SlideSkinAtlas';

export interface TestPlayLaunch {
  readonly id: number;
  readonly playable: PlayableSlideChart;
  readonly audio: GameAudio | null;
  readonly startSec: number;
  readonly skipBeforeMs: number | null;
  readonly bgUrl: string | null;
  readonly bgDim: number;
  readonly renderDprCap: number;
  readonly touchEffect: boolean;
}

interface SessionSettings {
  speedN: number;
  judgeLevel: number;
  hitSound: boolean;
  autoPlay: boolean;
  offsetMs: number;
}

const SPEED_MIN = 1;
const SPEED_MAX = 30;
const COUNT_IN_SEC = 2.0;

function readNum(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(n, min), max);
  } catch {
    return fallback;
  }
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true' || raw === '1';
  } catch {
    return fallback;
  }
}

function writeSetting(key: string, val: string | number | boolean): void {
  try {
    window.localStorage.setItem(key, String(val));
  } catch {
    // ignore storage errors
  }
}

function loadInitialSession(): SessionSettings {
  return {
    speedN: Math.round(readNum('slide.speedN', 10, SPEED_MIN, SPEED_MAX)),
    judgeLevel: Math.round(readNum('slide.judgeLevel', 2, 0, 4)),
    hitSound: readBool('slide.hitSound', true),
    autoPlay: readBool('slide.autoPlay', false),
    offsetMs: Math.round(readNum('slide.offset', 0, -300, 300)),
  };
}

interface HitFX {
  x: number; // 0..255
  born: number;
  loop: boolean;
  releasedAt: number | null;
  noteIndex: number | null;
}

interface FinishSummary {
  score: number;
  maxCombo: number;
  acc: number;
  n2: number;
  n4: number;
  n8: number;
  n1: number;
}

const RANK_LABELS = ['', 'S+', 'S', 'A', 'B', 'C'] as const;

function drawSprite(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedSkinAtlas,
  name: string,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  flipX = false
): void {
  const f = atlas.frames[name];
  if (!f || dw <= 0.1 || dh <= 0.1) return;
  if (!flipX) {
    ctx.drawImage(atlas.image, f.x, f.y, f.w, f.h, dx, dy, dw, dh);
  } else {
    ctx.save();
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(atlas.image, f.x, f.y, f.w, f.h, 0, 0, dw, dh);
    ctx.restore();
  }
}

function draw3SliceSprite(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedSkinAtlas,
  name: string,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  capPx = 21
): void {
  const f = atlas.frames[name];
  if (!f || dw <= 0.5 || dh <= 0.5) return;
  const scaleY = dh / f.h;
  const capDst = Math.min(dw * 0.45, capPx * scaleY);
  const capSrc = Math.min(f.w * 0.45, capPx);
  const midSrc = Math.max(0, f.w - capSrc * 2);
  const midDst = Math.max(0, dw - capDst * 2);

  // Left cap
  ctx.drawImage(atlas.image, f.x, f.y, capSrc, f.h, dx, dy, capDst, dh);
  // Middle stretch
  if (midSrc > 0 && midDst > 0.2) {
    ctx.drawImage(atlas.image, f.x + capSrc, f.y, midSrc, f.h, dx + capDst, dy, midDst, dh);
  }
  // Right cap
  ctx.drawImage(atlas.image, f.x + f.w - capSrc, f.y, capSrc, f.h, dx + dw - capDst, dy, capDst, dh);
}

function drawGlyphRow(
  ctx: CanvasRenderingContext2D,
  atlas: LoadedSkinAtlas,
  text: string,
  centerX: number,
  centerY: number,
  unit: number,
  isCombo: boolean,
  tintColor?: string
): void {
  const indices = SlideHUD.indices(text);
  if (indices.length === 0) return;
  const font = isCombo ? SlideHUD.combo : SlideHUD.number;
  const cellW = isCombo ? 136 : 70;
  const cellH = isCombo ? 159 : 79;
  const gw = cellW * font.glyphScale * unit;
  const gh = cellH * font.glyphScale * unit;
  const prefix = isCombo ? 'combo' : 'num';

  // Canvas 2D fast path: draw directly (sprites are crisp white/light; subtle shadow keeps contrast high)
  ctx.save();
  if (tintColor) {
    ctx.shadowColor = tintColor;
    ctx.shadowBlur = Math.max(1, 3 * unit);
  }
  for (let i = 0; i < indices.length; i++) {
    const gx = centerX + SlideHUD.glyphCenterX(i, indices.length, font.pitch) * unit;
    drawSprite(ctx, atlas, `${prefix}${indices[i]}`, gx - gw * 0.5, centerY - gh * 0.5, gw, gh);
  }
  ctx.restore();
}

const TestPlayScreen: React.FC<{
  launch: TestPlayLaunch;
  onClose: () => void;
}> = ({ launch, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [skinReady, setSkinReady] = useState(() => getSkinAtlasSync() !== null);
  const [finished, setFinished] = useState<FinishSummary | null>(null);
  const [settings, setSettings] = useState<SessionSettings>(loadInitialSession);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const atlasRef = useRef<LoadedSkinAtlas | null>(getSkinAtlasSync());
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const engineRef = useRef<SlideEngine | null>(null);
  const runningRef = useRef(false);
  const pausedChartSecRef = useRef(launch.startSec - COUNT_IN_SEC);
  const silentStartHostRef = useRef(0);
  const silentStartChartRef = useRef(launch.startSec - COUNT_IN_SEC);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());

  // Visual effect state
  const fxLiveRef = useRef<HitFX[]>([]);
  const holdFXRef = useRef<Map<number, HitFX>>(new Map());
  const judgeGradeRef = useRef(-1);
  const judgeBornRef = useRef(0);
  const drawHeadRef = useRef(0);
  const finishTriggeredRef = useRef(false);

  const updateSetting = useCallback(<K extends keyof SessionSettings>(key: K, value: SessionSettings[K]) => {
    setSettings((prev) => {
      const next = { ...prev, [key]: value };
      settingsRef.current = next;
      const storeKey = key === 'offsetMs' ? 'slide.offset' : `slide.${key}`;
      writeSetting(storeKey, value);
      if (key === 'autoPlay' && engineRef.current) {
        engineRef.current.setAutoPlay(value as boolean);
      }
      if (key === 'judgeLevel' && engineRef.current) {
        engineRef.current.setLevel(value as number);
      }
      return next;
    });
  }, []);

  // Load WebP skin atlas lazily
  useEffect(() => {
    let alive = true;
    if (!atlasRef.current) {
      void loadSkinAtlas().then((atlas) => {
        if (!alive) return;
        atlasRef.current = atlas;
        setSkinReady(true);
      });
    }
    return () => {
      alive = false;
    };
  }, []);

  // Load optional background image
  useEffect(() => {
    if (!launch.bgUrl) {
      bgImgRef.current = null;
      return;
    }
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (alive) bgImgRef.current = img;
    };
    img.src = launch.bgUrl;
    return () => {
      alive = false;
      bgImgRef.current = null;
    };
  }, [launch.bgUrl]);

  const nowHostSec = () => performance.now() / 1000;

  const getChartSec = useCallback((hostSec: number): number => {
    const audio = launch.audio;
    if (audio && runningRef.current) {
      return audio.chartTime(hostSec);
    }
    return silentStartChartRef.current + (hostSec - silentStartHostRef.current);
  }, [launch.audio]);

  const clearEffects = useCallback(() => {
    fxLiveRef.current = [];
    holdFXRef.current.clear();
    judgeGradeRef.current = -1;
    drawHeadRef.current = 0;
    finishTriggeredRef.current = false;
    setFinished(null);
  }, []);

  const beginAt = useCallback(
    (chartSec: number) => {
      const audio = launch.audio;
      const offsetTotal = launch.playable.offsetSec + settingsRef.current.offsetMs / 1000.0;
      if (audio) {
        audio.setRate(1.0);
        audio.begin(chartSec, offsetTotal);
      }
      silentStartHostRef.current = nowHostSec();
      silentStartChartRef.current = chartSec;
      runningRef.current = true;
      pausedRef.current = false;
      setPaused(false);
    },
    [launch.audio, launch.playable.offsetSec]
  );

  const pauseGame = useCallback(() => {
    if (!runningRef.current) return;
    pausedChartSecRef.current = getChartSec(nowHostSec());
    runningRef.current = false;
    launch.audio?.halt();
    engineRef.current?.releaseAllTouches();
    activePointersRef.current.clear();
    pausedRef.current = true;
    setPaused(true);
  }, [getChartSec, launch.audio]);

  const resumeGame = useCallback(() => {
    if (runningRef.current) return;
    const eng = engineRef.current;
    if (eng) {
      eng.setLevel(settingsRef.current.judgeLevel);
      eng.setAutoPlay(settingsRef.current.autoPlay);
    }
    beginAt(pausedChartSecRef.current);
  }, [beginAt]);

  const retryGame = useCallback(() => {
    launch.audio?.halt();
    const eng = engineRef.current;
    if (eng) {
      eng.setLevel(settingsRef.current.judgeLevel);
      eng.setAutoPlay(settingsRef.current.autoPlay);
      eng.reset(launch.skipBeforeMs);
    }
    clearEffects();
    activePointersRef.current.clear();
    beginAt(launch.startSec - COUNT_IN_SEC);
  }, [beginAt, clearEffects, launch.audio, launch.skipBeforeMs, launch.startSec]);

  const quitGame = useCallback(() => {
    runningRef.current = false;
    launch.audio?.halt();
    onClose();
  }, [launch.audio, onClose]);

  // Initialize SlideEngine and start game
  useEffect(() => {
    const eng = new SlideEngine(launch.playable.slide, settingsRef.current.judgeLevel, launch.skipBeforeMs);
    eng.setAutoPlay(settingsRef.current.autoPlay);
    eng.onHitSound = () => {
      if (settingsRef.current.hitSound) {
        KeySound.shared.playNow();
      }
    };
    eng.onJudge = (ev: SlideJudgeEvent) => {
      const wall = nowHostSec();
      if (ev.kind === 'head') {
        judgeGradeRef.current = ev.grade;
        judgeBornRef.current = wall;
        if (ev.grade !== 1) {
          fxLiveRef.current.push({
            x: ev.x,
            born: wall,
            loop: false,
            releasedAt: null,
            noteIndex: null,
          });
        }
      } else if (ev.kind === 'wipe') {
        fxLiveRef.current.push({
          x: ev.x,
          born: wall,
          loop: false,
          releasedAt: null,
          noteIndex: null,
        });
      }
    };
    engineRef.current = eng;
    clearEffects();
    beginAt(launch.startSec - COUNT_IN_SEC);

    const onVisibility = () => {
      if (document.hidden && runningRef.current) {
        pauseGame();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      runningRef.current = false;
      launch.audio?.halt();
      engineRef.current = null;
    };
  }, [launch, beginAt, clearEffects, pauseGame]);

  // Multi-touch & mouse input on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const getCanvasX = (clientX: number): number => {
      const rect = canvas.getBoundingClientRect();
      return clientX - rect.left;
    };
    const getCanvasY = (clientY: number): number => {
      const rect = canvas.getBoundingClientRect();
      return clientY - rect.top;
    };

    const isPauseHit = (x: number, y: number, rect: DOMRect): boolean => {
      const u = rect.height / SlidePlane.planeHeight;
      return x >= 0 && x <= 120 * u && y >= 0 && y <= 112 * u;
    };

    const onTouchStart = (e: TouchEvent) => {
      e.preventDefault();
      if (pausedRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const eng = engineRef.current;
      if (!eng) return;
      eng.areaWidth = rect.width;
      eng.fieldWidth = rect.width;
      const nowMs = getChartSec(nowHostSec()) * 1000;

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const x = getCanvasX(t.clientX);
        const y = getCanvasY(t.clientY);
        if (isPauseHit(x, y, rect)) {
          pauseGame();
          return;
        }
        activePointersRef.current.set(t.identifier, { x, y });
        eng.touchBegan(t.identifier, x, nowMs);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      if (pausedRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const eng = engineRef.current;
      if (!eng) return;
      eng.areaWidth = rect.width;
      eng.fieldWidth = rect.width;
      const nowMs = getChartSec(nowHostSec()) * 1000;

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const x = getCanvasX(t.clientX);
        const y = getCanvasY(t.clientY);
        activePointersRef.current.set(t.identifier, { x, y });
        eng.touchMoved(t.identifier, x, nowMs);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      e.preventDefault();
      const eng = engineRef.current;
      if (!eng) return;
      const nowMs = getChartSec(nowHostSec()) * 1000;

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const x = getCanvasX(t.clientX);
        activePointersRef.current.delete(t.identifier);
        eng.touchEnded(t.identifier, x, nowMs);
      }
    };

    // Mouse fallback for desktop testing
    let mouseDown = false;
    const MOUSE_ID = -100;
    const onMouseDown = (e: MouseEvent) => {
      if (pausedRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const x = getCanvasX(e.clientX);
      const y = getCanvasY(e.clientY);
      if (isPauseHit(x, y, rect)) {
        pauseGame();
        return;
      }
      mouseDown = true;
      const eng = engineRef.current;
      if (!eng) return;
      eng.areaWidth = rect.width;
      eng.fieldWidth = rect.width;
      activePointersRef.current.set(MOUSE_ID, { x, y });
      eng.touchBegan(MOUSE_ID, x, getChartSec(nowHostSec()) * 1000);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!mouseDown || pausedRef.current) return;
      const eng = engineRef.current;
      if (!eng) return;
      const x = getCanvasX(e.clientX);
      const y = getCanvasY(e.clientY);
      activePointersRef.current.set(MOUSE_ID, { x, y });
      eng.touchMoved(MOUSE_ID, x, getChartSec(nowHostSec()) * 1000);
    };
    const onMouseUp = (e: MouseEvent) => {
      if (!mouseDown) return;
      mouseDown = false;
      activePointersRef.current.delete(MOUSE_ID);
      engineRef.current?.touchEnded(MOUSE_ID, getCanvasX(e.clientX), getChartSec(nowHostSec()) * 1000);
    };

    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd, { passive: false });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: false });
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    return () => {
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [getChartSec, pauseGame]);

  // Main render loop (requestAnimationFrame)
  useEffect(() => {
    let rafId = 0;

    const frame = () => {
      rafId = requestAnimationFrame(frame);
      const canvas = canvasRef.current;
      const eng = engineRef.current;
      if (!canvas || !eng) return;

      const dpr = Math.min(window.devicePixelRatio || 1, launch.renderDprCap);
      const cssW = canvas.clientWidth || window.innerWidth;
      const cssH = canvas.clientHeight || window.innerHeight;
      const targetW = Math.max(1, Math.round(cssW * dpr));
      const targetH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const wall = nowHostSec();
      const chartSec = runningRef.current ? getChartSec(wall) : pausedChartSecRef.current;
      const nowMs = chartSec * 1000;

      if (runningRef.current) {
        eng.update(nowMs);
        if (!finishTriggeredRef.current && eng.isFinished(nowMs)) {
          finishTriggeredRef.current = true;
          const sc = eng.score;
          setFinished({
            score: sc.total,
            maxCombo: sc.maxCombo,
            acc: sc.accPercent,
            n2: sc.n2,
            n4: sc.n4,
            n8: sc.n8,
            n1: sc.n1,
          });
        }
      }

      const plane = new SlidePlane(cssW, cssH);
      const u = plane.unit;
      const fw = plane.fieldWidth;
      const toLX = fw / 255.0;
      const speedN = settingsRef.current.speedN;
      const pps = SlideScroll.planeUnitsPerP(speedN);
      const spawnDist = SlideScroll.spawnDistance(speedN);
      const slide = launch.playable.slide;
      const pNow = slide.pNow(nowMs);

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1) Background
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, cssW, cssH);
      const bgImg = bgImgRef.current;
      if (bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
        const s = Math.max(cssW / bgImg.naturalWidth, cssH / bgImg.naturalHeight);
        const bw = bgImg.naturalWidth * s;
        const bh = bgImg.naturalHeight * s;
        ctx.drawImage(bgImg, (cssW - bw) * 0.5, (cssH - bh) * 0.5, bw, bh);
        if (launch.bgDim > 0.001) {
          ctx.fillStyle = `rgba(0, 0, 0, ${launch.bgDim})`;
          ctx.fillRect(0, 0, cssW, cssH);
        }
      }

      // 2a) 3D Field dark trapezoid (#09090C 85%)
      const tl = plane.screen(0, SlidePlane.planeHeight);
      const tr = plane.screen(fw, SlidePlane.planeHeight);
      const br = plane.screen(fw, -120);
      const bl = plane.screen(0, -120);
      ctx.fillStyle = 'rgba(9, 9, 12, 0.85)';
      ctx.beginPath();
      ctx.moveTo(tl.x, tl.y);
      ctx.lineTo(tr.x, tr.y);
      ctx.lineTo(br.x, br.y);
      ctx.lineTo(bl.x, bl.y);
      ctx.closePath();
      ctx.fill();

      // 2b) Lane borders (bar0)
      const atlas = atlasRef.current;
      const inset = SlideFrame.barInset;
      const barW = SlideFrame.barWidth;
      const drawBorderEdge = (xInner: number, xOuter: number) => {
        const p0 = plane.screen(xInner, SlidePlane.planeHeight);
        const p1 = plane.screen(xOuter, SlidePlane.planeHeight);
        const p2 = plane.screen(xOuter, -80);
        const p3 = plane.screen(xInner, -80);
        ctx.fillStyle = 'rgba(200, 225, 255, 0.22)';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p3.x, p3.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(130, 215, 255, 0.55)';
        ctx.lineWidth = Math.max(1.5, 2.5 * u);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p3.x, p3.y);
        ctx.stroke();
      };
      drawBorderEdge(inset, inset - barW * 0.22);
      drawBorderEdge(fw - inset, fw - inset + barW * 0.22);

      // 2c) Update drawHead & collect visible notes + holdFX
      const notes = eng.notes;
      while (drawHeadRef.current < notes.length) {
        const n = notes[drawHeadRef.current];
        if (n.skipped || (n.isSlide ? n.completed && n.endMs < nowMs - 200 : n.hit || n.startMs < nowMs - 300)) {
          drawHeadRef.current += 1;
        } else {
          break;
        }
      }

      const activeHoldIndices = new Set<number>();
      const visibleTaps: SlideNote[] = [];
      const visibleWipes: SlideNote[] = [];
      const visibleHeads: SlideNote[] = [];

      // Draw slide ribbons first (below judge line & heads)
      for (let i = drawHeadRef.current; i < notes.length; i++) {
        const n = notes[i];
        if (n.skipped) continue;
        const dpStart = n.pStart - pNow;
        if (dpStart > spawnDist * 1.15 && n.pMonotone) break;

        if (n.isSlide) {
          if (n.completed && n.endMs < nowMs - 150) continue;
          if (n.holding) {
            if (pNow > n.cutP) n.cutP = pNow;
            activeHoldIndices.add(n.index);
            const hx = eng.displayX(n.trajectoryX(Math.trunc(nowMs)));
            const existing = holdFXRef.current.get(n.index);
            if (existing) {
              existing.x = hx;
            } else {
              holdFXRef.current.set(n.index, {
                x: hx,
                born: wall,
                loop: true,
                releasedAt: null,
                noteIndex: n.index,
              });
            }
          }

          // Project slide ribbon segments
          const halfW = Math.max(12, n.w * 0.5) * toLX;
          const isHolding = n.holding;
          ctx.fillStyle = isHolding ? 'rgba(130, 235, 255, 0.72)' : 'rgba(90, 200, 245, 0.52)';
          ctx.strokeStyle = isHolding ? 'rgba(220, 252, 255, 0.9)' : 'rgba(170, 235, 255, 0.75)';
          ctx.lineWidth = Math.max(1, 2 * u);

          let prevX = eng.displayX(n.x) * toLX;
          let prevP = n.pStart;
          for (let j = 0; j < n.segP.length; j++) {
            const curX = eng.displayX(n.drawX(j)) * toLX;
            const curP = n.segP[j];
            let p0 = prevP;
            let x0 = prevX;
            let p1 = curP;
            let x1 = curX;

            if (n.judgedSeg[j] && n.cutP > -Infinity) {
              if (p1 <= n.cutP && p0 <= n.cutP) {
                prevX = curX;
                prevP = curP;
                continue;
              }
              if (p0 < n.cutP && p1 > n.cutP) {
                const frac = (n.cutP - p0) / (p1 - p0);
                x0 = x0 + (x1 - x0) * frac;
                p0 = n.cutP;
              }
            }

            let y0 = (p0 - pNow) * pps;
            let y1 = (p1 - pNow) * pps;
            if ((y0 < -120 && y1 < -120) || (y0 > SlidePlane.planeHeight + 80 && y1 > SlidePlane.planeHeight + 80)) {
              prevX = curX;
              prevP = curP;
              continue;
            }
            // Clamp to visible plane range [-120, 1080]
            if (y0 < -120 && y1 > -120) {
              const f = (-120 - y0) / (y1 - y0);
              x0 = x0 + (x1 - x0) * f;
              y0 = -120;
            }
            if (y1 > SlidePlane.planeHeight && y0 < SlidePlane.planeHeight) {
              const f = (SlidePlane.planeHeight - y0) / (y1 - y0);
              x1 = x0 + (x1 - x0) * f;
              y1 = SlidePlane.planeHeight;
            }

            const aL = plane.screen(x0 - halfW, y0);
            const aR = plane.screen(x0 + halfW, y0);
            const bR = plane.screen(x1 + halfW, y1);
            const bL = plane.screen(x1 - halfW, y1);

            ctx.beginPath();
            ctx.moveTo(aL.x, aL.y);
            ctx.lineTo(aR.x, aR.y);
            ctx.lineTo(bR.x, bR.y);
            ctx.lineTo(bL.x, bL.y);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            prevX = curX;
            prevP = curP;
          }

          if (!n.hit && !n.judged) {
            const yHead = (n.pStart - pNow) * pps;
            if (yHead >= -120 && yHead <= SlidePlane.planeHeight) {
              visibleHeads.push(n);
            }
          }
        } else if (!n.hit) {
          const y = (n.pStart - pNow) * pps;
          if (y >= -120 && y <= SlidePlane.planeHeight) {
            if (n.isType4) visibleWipes.push(n);
            else visibleTaps.push(n);
          }
        }
      }

      // Release finished holdFX into fxLive
      for (const [idx, fx] of holdFXRef.current.entries()) {
        if (!activeHoldIndices.has(idx)) {
          fx.loop = false;
          fx.releasedAt = wall;
          fxLiveRef.current.push(fx);
          holdFXRef.current.delete(idx);
        }
      }

      // 2d) Judge line (judge)
      const jTop = plane.screen(0, 14);
      const jBot = plane.screen(fw, -14);
      if (atlas) {
        drawSprite(ctx, atlas, 'judge', jTop.x, jTop.y, jBot.x - jTop.x, Math.max(4, jBot.y - jTop.y));
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.fillRect(jTop.x, (jTop.y + jBot.y) * 0.5 - 2, jBot.x - jTop.x, 4);
      }

      // 2e) Notes (tap / wipe / slide head)
      const drawNoteList = (list: SlideNote[], spriteName: string, planeH: number, fallbackColor: string) => {
        for (const n of list) {
          const y = (n.pStart - pNow) * pps;
          const cxPlane = eng.displayX(n.x) * toLX;
          const halfWPlane = Math.max(12, n.w * 0.5) * toLX;
          const pTop = plane.screen(cxPlane - halfWPlane, y + planeH * 0.5);
          const pBot = plane.screen(cxPlane + halfWPlane, y - planeH * 0.5);
          const dx = pTop.x;
          const dy = pTop.y;
          const dw = pBot.x - pTop.x;
          const dh = Math.max(4, pBot.y - pTop.y);
          if (atlas) {
            draw3SliceSprite(ctx, atlas, spriteName, dx, dy, dw, dh, 21);
          } else {
            ctx.fillStyle = fallbackColor;
            ctx.fillRect(dx, dy, dw, dh);
          }
        }
      };
      drawNoteList(visibleTaps, 'note0', 30, '#44d6ff');
      drawNoteList(visibleWipes, 'note1', SlideFrame.wipeHeight, '#ff77aa');
      drawNoteList(visibleHeads, 'note3', 32, '#88eeff');

      // 2f) Judge text (score0..3)
      if (judgeGradeRef.current >= 0 && atlas) {
        const age = Math.max(0, wall - judgeBornRef.current);
        const hold = 0.165;
        const fade = 0.165;
        const alpha = age < hold ? 1 : Math.max(0, 1 - (age - hold) / fade);
        if (alpha > 0.005) {
          const pop = age < hold ? 1 + 0.15 * (1 - age / hold) : 1;
          const jc = plane.screen(fw * 0.5, SlideJudgeText.centerY);
          const hScale = plane.horizontalScale(SlideJudgeText.centerY);
          const jw = SlideJudgeText.size.w * pop * hScale;
          const jh = SlideJudgeText.size.h * pop * hScale;
          ctx.save();
          ctx.globalAlpha = alpha;
          drawSprite(
            ctx,
            atlas,
            `score${SlideJudgeText.frame(judgeGradeRef.current)}`,
            jc.x - jw * 0.5,
            jc.y - jh * 0.5,
            jw,
            jh
          );
          ctx.restore();
        }
      }

      // 3) Hit lights (screen blend)
      if (atlas && (fxLiveRef.current.length > 0 || holdFXRef.current.size > 0)) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const allFX = [...fxLiveRef.current, ...holdFXRef.current.values()];
        const hScaleJudge = plane.horizontalScale(0);
        const wHex = SlideHitLight.size.w * SlideHitLight.visualScale * u;
        const hHex = SlideHitLight.size.h * SlideHitLight.visualScale * u;
        const yOffHex = SlideHitLight.offsetY2D * u;

        for (const fx of allFX) {
          const elapsedMs = Math.max(0, (wall - fx.born) * 1000);
          const p = plane.screen(fx.x * toLX, 0);

          // light2 (horizontal flash)
          const idx2 = Math.floor(elapsedMs / SlideHitLight.frameMs2);
          if (idx2 < SlideHitLight.count2) {
            const w2 = SlideHitLight.size2.w * hScaleJudge;
            const h2 = SlideHitLight.size2.h * hScaleJudge;
            drawSprite(ctx, atlas, `light2_${idx2}`, p.x - w2 * 0.5, p.y - h2 * 0.5, w2, h2);
          }

          // light (2D hex)
          let idxHex = Math.floor(elapsedMs / SlideHitLight.frameMs);
          if (fx.loop && idxHex >= SlideHitLight.count) {
            const loopSpan = SlideHitLight.count - SlideHitLight.holdLoopFrom;
            idxHex = SlideHitLight.holdLoopFrom + ((idxHex - SlideHitLight.holdLoopFrom) % loopSpan);
          }
          if (idxHex < SlideHitLight.count) {
            drawSprite(ctx, atlas, `light${idxHex}`, p.x - wHex * 0.5, p.y + yOffHex - hHex * 0.5, wHex, hHex);
          }
        }
        ctx.restore();

        // Prune expired fxLive
        const maxMs = Math.max(
          SlideHitLight.count * SlideHitLight.frameMs,
          SlideHitLight.count2 * SlideHitLight.frameMs2
        );
        fxLiveRef.current = fxLiveRef.current.filter((fx) => {
          const refTime = fx.releasedAt ?? fx.born;
          return (wall - refTime) * 1000 < maxMs;
        });
      }

      // 4) HUD: HP bar + Score / Combo / Acc + Pause button
      if (atlas) {
        // Pause button (top-left)
        drawSprite(ctx, atlas, 'pause', 0, 8 * u, 120 * u, 100 * u);

        // HP bar (top-right)
        const fwHP = 538 * u;
        const fhHP = 54 * u;
        const cxHP = cssW - fwHP * 0.5;
        const cyHP = 37 * u;
        drawSprite(ctx, atlas, 'hp0', cxHP - fwHP * 0.5, cyHP - fhHP * 0.5, fwHP, fhHP);
        const hpRatio = Math.min(Math.max(eng.score.gaugeB, 0), 1);
        const hp1 = atlas.frames.hp1;
        if (hpRatio > 0.001 && hp1) {
          const full = 469 * u;
          const bW = full * hpRatio;
          const bH = 28 * u;
          const right = cssW - 18 * u;
          const sx = hp1.x + hp1.w * (1 - hpRatio);
          const sw = hp1.w * hpRatio;
          ctx.drawImage(atlas.image, sx, hp1.y, sw, hp1.h, right - bW, cyHP - bH * 0.5, bW, bH);
        }

        // Score / Combo / Acc
        const sc = eng.score;
        drawGlyphRow(ctx, atlas, String(sc.total), cssW * 0.5, SlideHUD.scoreY * u, u, false, '#6ecaee');
        if (sc.combo > 0) {
          drawGlyphRow(ctx, atlas, String(sc.combo), cssW * 0.5, SlideHUD.comboY * u, u, true);
        }
        drawGlyphRow(
          ctx,
          atlas,
          `${sc.accPercent.toFixed(2)}%`,
          cssW * 0.5,
          SlideHUD.accY * u,
          u,
          false,
          '#c24954'
        );
      } else {
        // Fallback minimal HUD while atlas loads
        ctx.fillStyle = '#ffffff';
        ctx.font = `600 ${Math.round(20 * u)}px -apple-system, sans-serif`;
        ctx.fillText('PAUSE', 16, 32);
      }

      // 5) Optional touch effect markers
      if (launch.touchEffect && activePointersRef.current.size > 0) {
        ctx.save();
        for (const pt of activePointersRef.current.values()) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 26, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 60, 60, 0.35)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [getChartSec, launch, skinReady]);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        backgroundColor: '#000000',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        overflow: 'hidden',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          touchAction: 'none',
        }}
      />

      {/* Finish Result Banner */}
      {finished && !paused && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 420,
              backgroundColor: 'rgba(28, 28, 32, 0.96)',
              border: '1.5px solid rgba(255, 255, 255, 0.25)',
              borderRadius: 18,
              padding: 24,
              color: '#ffffff',
              fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 24, fontWeight: 700 }}>
              RESULT {engineRef.current && RANK_LABELS[engineRef.current.score.rank] ? `(${RANK_LABELS[engineRef.current.score.rank]})` : ''}
            </div>
            <div style={{ fontSize: 30, fontWeight: 700, color: SwiftColors.panelBlue }}>
              {finished.score.toLocaleString()}
            </div>
            <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.85)' }}>
              Acc {finished.acc.toFixed(2)}% / Max Combo {finished.maxCombo}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-around', fontSize: 14, color: 'rgba(255,255,255,0.75)' }}>
              <span>BEST: {finished.n2}</span>
              <span>COOL: {finished.n4}</span>
              <span>GOOD: {finished.n8}</span>
              <span>MISS: {finished.n1}</span>
            </div>
            <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
              <button
                type="button"
                onClick={retryGame}
                style={{
                  flex: 1,
                  height: 44,
                  background: 'rgba(255,255,255,0.12)',
                  border: '1px solid rgba(255,255,255,0.35)',
                  borderRadius: 10,
                  color: '#ffffff',
                  fontSize: 16,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                リトライ
              </button>
              <button
                type="button"
                onClick={quitGame}
                style={{
                  flex: 1,
                  height: 44,
                  background: SwiftColors.panelBlue,
                  border: 'none',
                  borderRadius: 10,
                  color: '#000000',
                  fontSize: 16,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                エディタへ戻る
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pause Overlay (TestPlay.swift :: PauseOverlay) */}
      {paused && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            overflowY: 'auto',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 460,
              backgroundColor: '#212124',
              borderRadius: 20,
              padding: 24,
              color: '#ffffff',
              fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
              boxSizing: 'border-box',
            }}
          >
            <div style={{ fontSize: 24, fontWeight: 700, textAlign: 'center' }}>PAUSE</div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 17, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.hitSound}
                onChange={(e) => updateSetting('hitSound', e.target.checked)}
                style={{ width: 22, height: 22, accentColor: SwiftColors.panelBlue }}
              />
              <span>ヒット音</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 17, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.autoPlay}
                onChange={(e) => updateSetting('autoPlay', e.target.checked)}
                style={{ width: 22, height: 22, accentColor: SwiftColors.panelBlue }}
              />
              <span>オートプレイ</span>
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15 }}>
                <span>スクロール速度</span>
                <span style={{ fontFamily: 'ui-monospace, Menlo, monospace', color: SwiftColors.panelBlue }}>
                  {settings.speedN} (×{Math.exp(settings.speedN * 0.05).toFixed(2)})
                </span>
              </div>
              <input
                type="range"
                min={SPEED_MIN}
                max={SPEED_MAX}
                step={1}
                value={settings.speedN}
                onChange={(e) => updateSetting('speedN', Number(e.target.value))}
                style={{ width: '100%', accentColor: SwiftColors.panelBlue }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 15 }}>判定レベル</div>
              <div style={{ display: 'flex', gap: 6 }}>
                {[0, 1, 2, 3, 4].map((lv) => {
                  const active = settings.judgeLevel === lv;
                  return (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => updateSetting('judgeLevel', lv)}
                      style={{
                        flex: 1,
                        height: 36,
                        borderRadius: 8,
                        border: `1.5px solid ${active ? SwiftColors.panelBlue : 'rgba(255,255,255,0.3)'}`,
                        background: active ? 'rgba(0, 165, 224, 0.2)' : 'transparent',
                        color: active ? SwiftColors.panelBlue : '#ffffff',
                        fontSize: 15,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {lv}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)' }}>
                0 = ゆるい (×0.78) 〜 2 = 標準 〜 4 = きびしい (×1.20)
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 15 }}>
                <span>オフセット (ms)</span>
                <span style={{ fontFamily: 'ui-monospace, Menlo, monospace', color: SwiftColors.panelBlue }}>
                  {settings.offsetMs > 0 ? `+${settings.offsetMs}` : settings.offsetMs} ms
                </span>
              </div>
              <input
                type="range"
                min={-300}
                max={300}
                step={1}
                value={settings.offsetMs}
                onChange={(e) => updateSetting('offsetMs', Number(e.target.value))}
                style={{ width: '100%', accentColor: SwiftColors.panelBlue }}
              />
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)' }}>
                ＋で音に対してノーツが遅く、−で早くなります (±300)
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
              <button
                type="button"
                onClick={quitGame}
                style={{
                  flex: 1,
                  height: 44,
                  borderRadius: 10,
                  border: '1.5px solid #ff5c5c',
                  background: 'rgba(255, 92, 92, 0.14)',
                  color: '#ff7b7b',
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                終了
              </button>
              <button
                type="button"
                onClick={resumeGame}
                style={{
                  flex: 1.3,
                  height: 44,
                  borderRadius: 10,
                  border: 'none',
                  background: SwiftColors.panelBlue,
                  color: '#000000',
                  fontSize: 15,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                コンティニュー
              </button>
              <button
                type="button"
                onClick={retryGame}
                style={{
                  flex: 1,
                  height: 44,
                  borderRadius: 10,
                  border: '1.5px solid rgba(255,255,255,0.4)',
                  background: 'rgba(255,255,255,0.1)',
                  color: '#ffffff',
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                リトライ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TestPlayScreen;
