// Fullscreen TestPlay screen powered by WebGL2 matching IPA's Metal SlideGameView.swift 1:1.
// Mounted via createPortal(..., document.body) outside EditorView's CSS transform so touch coordinates
// and TouchEffectLayer align pixel-perfectly under every finger on iPad Safari.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GameAudio } from '../audio/AudioEngine';
import { KeySound } from '../audio/KeySound';
import { SwiftColors } from '../state/EditorConstants';
import type { PlayableSlideChart } from './SlideChartBuilder';
import { SlideEngine, slideTrunc, type SlideJudgeEvent } from './SlideCore';
import { collectSlideGeometry, FloatVertexBuffer } from './SlideGeometry';
import {
  SlideFrame,
  SlideHitLight,
  SlideHUD,
  SlideJudgeText,
  SlidePlane,
  SlideScroll,
} from './SlideLayout';
import { getSkinAtlasSync, loadSkinAtlas, type LoadedSkinAtlas } from './SlideSkinAtlas';
import { SlideWebGLRenderer } from './SlideWebGLRenderer';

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

// Integrated WebGL2 touch feedback constants (matches TouchEffectLayer.tsx 1:1)
const TOUCH_RING_DURATION_MS = 320;
const TOUCH_RING_START_R = 10;
const TOUCH_RING_END_R = 42;
const TOUCH_RING_HALF_W = 1.25;
const TOUCH_HOLD_DOT_R = 18;
const TOUCH_HOLD_BORDER_HALF_W = 0.75;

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
  noteIndex: number | null;
}

interface FinishSummary {
  score: number;
  maxCombo: number;
  acc: number;
  rank: number;
  n2: number;
  n4: number;
  n8: number;
  n1: number;
}

const RANK_LABELS = ['-', 'SS', 'S', 'A', 'B', 'C'] as const;

function pushGlyphRow(
  buf: FloatVertexBuffer,
  atlas: LoadedSkinAtlas,
  text: string,
  centerX: number,
  centerY: number,
  unit: number,
  isCombo: boolean,
  r: number,
  g: number,
  b: number
): void {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (SlideHUD.glyphIndex(text[i]) !== null) count += 1;
  }
  if (count === 0) return;
  const font = isCombo ? SlideHUD.combo : SlideHUD.number;
  const cellW = isCombo ? 136 : 70;
  const cellH = isCombo ? 159 : 79;
  const gw = cellW * font.glyphScale * unit;
  const gh = cellH * font.glyphScale * unit;
  const prefix = isCombo ? 'combo' : 'num';

  let pos = 0;
  for (let i = 0; i < text.length; i++) {
    const idx = SlideHUD.glyphIndex(text[i]);
    if (idx === null) continue;
    const frame = atlas.frames[`${prefix}${idx}`];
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
    pos += 1;
  }
}

const TestPlayScreen: React.FC<{
  launch: TestPlayLaunch;
  onClose: () => void;
}> = ({ launch, onClose }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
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
  const rendererRef = useRef<SlideWebGLRenderer | null>(null);
  const engineRef = useRef<SlideEngine | null>(null);

  const runningRef = useRef(false);
  const pausedChartSecRef = useRef(launch.startSec - COUNT_IN_SEC);
  const silentStartHostRef = useRef(0);
  const silentStartChartRef = useRef(launch.startSec - COUNT_IN_SEC);

  // Visual effect state (matches SlideGameView.swift)
  const fxLiveRef = useRef<HitFX[]>([]);
  const holdFXRef = useRef<Map<number, HitFX>>(new Map());
  const judgeGradeRef = useRef(-1); // 0..3 (score0..3)
  const judgeBornRef = useRef(0);
  const drawHeadRef = useRef(0);
  const finishTriggeredRef = useRef(false);

  // Cached canvas rect & projection matrices (updated only on resize, zero per-touch layout reads)
  const canvasRectRef = useRef({ left: 0, top: 0, width: 1, height: 1 });
  const planeCacheRef = useRef<{
    w: number;
    h: number;
    plane: SlidePlane;
    proj3D: Float32Array;
    ortho2D: Float32Array;
  } | null>(null);
  const holdingSetRef = useRef<Set<number>>(new Set());
  const allFXRef = useRef<HitFX[]>([]);
  const touchRingsRef = useRef<{ x: number; y: number; startMs: number }[]>([]);
  const activeTouchPtsRef = useRef<Map<number, { x: number; y: number }>>(new Map());

  // Reusable per-frame GPU vertex buffers
  const bgBufRef = useRef(new FloatVertexBuffer(64));
  const flatSolidBufRef = useRef(new FloatVertexBuffer(64));
  const planeSolidBufRef = useRef(new FloatVertexBuffer(64));
  const ribbonBufRef = useRef(new FloatVertexBuffer(8192));
  const tapBufRef = useRef(new FloatVertexBuffer(2048));
  const wipeBufRef = useRef(new FloatVertexBuffer(2048));
  const headBufRef = useRef(new FloatVertexBuffer(2048));
  const planeTexBufRef = useRef(new FloatVertexBuffer(8192));
  const light2BufRef = useRef(new FloatVertexBuffer(1024));
  const hudTexBufRef = useRef(new FloatVertexBuffer(2048));
  const lightHexBufRef = useRef(new FloatVertexBuffer(1024));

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

  // Initialize WebGL2 renderer + handle webglcontextlost / restored cleanly
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const initGL = () => {
      try {
        rendererRef.current?.dispose();
      } catch {
        // ignore
      }
      try {
        rendererRef.current = new SlideWebGLRenderer(canvas);
      } catch {
        rendererRef.current = null;
      }
    };
    initGL();

    const onLost = (e: Event) => {
      e.preventDefault();
      rendererRef.current = null;
    };
    const onRestored = () => {
      initGL();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    return () => {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

  const nowHostSec = () => performance.now() / 1000;

  const getChartSec = useCallback(
    (hostSec: number): number => {
      const audio = launch.audio;
      if (audio && runningRef.current) {
        return audio.chartTime(hostSec);
      }
      return silentStartChartRef.current + (hostSec - silentStartHostRef.current);
    },
    [launch.audio]
  );

  const clearEffects = useCallback(() => {
    fxLiveRef.current.length = 0;
    holdFXRef.current.clear();
    touchRingsRef.current.length = 0;
    activeTouchPtsRef.current.clear();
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
    activeTouchPtsRef.current.clear();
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
        judgeGradeRef.current = SlideJudgeText.frame(ev.grade);
        judgeBornRef.current = wall;
        if (ev.grade !== 1) {
          fxLiveRef.current.push({ x: ev.x, born: wall, loop: false, noteIndex: null });
        }
      } else if (ev.kind === 'wipe') {
        fxLiveRef.current.push({ x: ev.x, born: wall, loop: false, noteIndex: null });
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

  // Multi-touch & mouse input on fullscreen canvas (cached rect, batched follow, integrated WebGL2 touch FX)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const syncRect = () => {
      const r = canvas.getBoundingClientRect();
      canvasRectRef.current = {
        left: r.left,
        top: r.top,
        width: Math.max(1, r.width),
        height: Math.max(1, r.height),
      };
    };
    syncRect();
    const ro = new ResizeObserver(syncRect);
    ro.observe(canvas);
    window.addEventListener('resize', syncRect);
    window.addEventListener('orientationchange', syncRect);

    const isPauseHit = (x: number, y: number, h: number): boolean => {
      const u = h / SlidePlane.planeHeight;
      return x >= 0 && x <= 120 * u && y >= 0 && y <= 112 * u;
    };

    const recordTouchDown = (id: number, x: number, y: number, perfMs: number) => {
      if (!launch.touchEffect) return;
      const existing = activeTouchPtsRef.current.get(id);
      if (existing) {
        existing.x = x;
        existing.y = y;
      } else {
        activeTouchPtsRef.current.set(id, { x, y });
      }
      touchRingsRef.current.push({ x, y, startMs: perfMs });
    };

    const recordTouchMove = (id: number, x: number, y: number) => {
      if (!launch.touchEffect) return;
      const existing = activeTouchPtsRef.current.get(id);
      if (existing) {
        existing.x = x;
        existing.y = y;
      } else {
        activeTouchPtsRef.current.set(id, { x, y });
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      e.preventDefault();
      if (pausedRef.current) return;
      const rect = canvasRectRef.current;
      const eng = engineRef.current;
      if (!eng) return;
      const auto = eng.autoPlay;
      const perfMs = performance.now();
      let nowMs = 0;
      if (!auto) {
        eng.areaWidth = rect.width;
        eng.fieldWidth = rect.width;
        nowMs = getChartSec(perfMs / 1000) * 1000;
      }

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const x = t.clientX - rect.left;
        const y = t.clientY - rect.top;
        if (isPauseHit(x, y, rect.height)) {
          pauseGame();
          return;
        }
        recordTouchDown(t.identifier, x, y, perfMs);
        if (!auto) eng.touchBegan(t.identifier, x, nowMs, false);
      }
      if (!auto) eng.follow(nowMs);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pausedRef.current) return;
      const rect = canvasRectRef.current;
      const eng = engineRef.current;
      if (!eng) return;
      const auto = eng.autoPlay;
      if (auto) {
        if (!launch.touchEffect) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          recordTouchMove(t.identifier, t.clientX - rect.left, t.clientY - rect.top);
        }
        return;
      }
      eng.areaWidth = rect.width;
      eng.fieldWidth = rect.width;
      const nowMs = getChartSec(nowHostSec()) * 1000;

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        const x = t.clientX - rect.left;
        const y = t.clientY - rect.top;
        recordTouchMove(t.identifier, x, y);
        eng.touchMoved(t.identifier, x, nowMs, false);
      }
      eng.follow(nowMs);
    };

    const onTouchEnd = (e: TouchEvent) => {
      const rect = canvasRectRef.current;
      const eng = engineRef.current;
      if (!eng) return;
      const auto = eng.autoPlay;
      if (auto) {
        if (launch.touchEffect) {
          for (let i = 0; i < e.changedTouches.length; i++) {
            activeTouchPtsRef.current.delete(e.changedTouches[i].identifier);
          }
        }
        return;
      }
      const nowMs = getChartSec(nowHostSec()) * 1000;

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (launch.touchEffect) activeTouchPtsRef.current.delete(t.identifier);
        eng.touchEnded(t.identifier, t.clientX - rect.left, nowMs, false);
      }
      eng.follow(nowMs);
    };

    let mouseDown = false;
    const MOUSE_ID = -100;
    const onMouseDown = (e: MouseEvent) => {
      if (pausedRef.current) return;
      const rect = canvasRectRef.current;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (isPauseHit(x, y, rect.height)) {
        pauseGame();
        return;
      }
      mouseDown = true;
      const eng = engineRef.current;
      if (!eng) return;
      const perfMs = performance.now();
      recordTouchDown(MOUSE_ID, x, y, perfMs);
      if (eng.autoPlay) return;
      eng.areaWidth = rect.width;
      eng.fieldWidth = rect.width;
      eng.touchBegan(MOUSE_ID, x, getChartSec(perfMs / 1000) * 1000);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!mouseDown || pausedRef.current) return;
      const rect = canvasRectRef.current;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      recordTouchMove(MOUSE_ID, x, y);
      const eng = engineRef.current;
      if (!eng || eng.autoPlay) return;
      eng.touchMoved(MOUSE_ID, x, getChartSec(nowHostSec()) * 1000);
    };
    const onMouseUp = (e: MouseEvent) => {
      if (!mouseDown) return;
      mouseDown = false;
      const rect = canvasRectRef.current;
      if (launch.touchEffect) activeTouchPtsRef.current.delete(MOUSE_ID);
      const eng = engineRef.current;
      if (!eng || eng.autoPlay) return;
      eng.touchEnded(MOUSE_ID, e.clientX - rect.left, getChartSec(nowHostSec()) * 1000);
    };

    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('touchend', onTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: true });
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncRect);
      window.removeEventListener('orientationchange', syncRect);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [getChartSec, launch.touchEffect, pauseGame]);

  // Main WebGL2 render loop (1:1 port of SlideGameView.swift :: updateLogicAndHUD + draw)
  useEffect(() => {
    let rafId = 0;

    const frame = () => {
      rafId = requestAnimationFrame(frame);
      const canvas = canvasRef.current;
      const renderer = rendererRef.current;
      const eng = engineRef.current;
      if (!canvas || !renderer || !eng) return;

      const dpr = Math.min(window.devicePixelRatio || 1, launch.renderDprCap);
      const cssW = canvas.clientWidth || window.innerWidth;
      const cssH = canvas.clientHeight || window.innerHeight;
      const pixelW = Math.max(1, Math.round(cssW * dpr));
      const pixelH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }

      const atlas = atlasRef.current;
      renderer.syncAtlas(atlas);
      renderer.syncBackground(bgImgRef.current);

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
            rank: sc.rank,
            n2: sc.n2,
            n4: sc.n4,
            n8: sc.n8,
            n1: sc.n1,
          });
        }
      }

      let cached = planeCacheRef.current;
      if (!cached || cached.w !== cssW || cached.h !== cssH) {
        const nextPlane = new SlidePlane(cssW, cssH);
        cached = {
          w: cssW,
          h: cssH,
          plane: nextPlane,
          proj3D: nextPlane.projectionMatrix3D(),
          ortho2D: nextPlane.orthoMatrix2D(),
        };
        planeCacheRef.current = cached;
      }
      const { plane, proj3D, ortho2D } = cached;
      const u = plane.unit;
      const fw = plane.fieldWidth;
      const toLX = fw / 255.0;
      const speedN = settingsRef.current.speedN;
      const scale = SlideScroll.planeUnitsPerP(speedN);
      const spawn = SlideScroll.spawnDistance(speedN);
      const slide = launch.playable.slide;
      const pNow = slide.pNow(nowMs);

      const bgBuf = bgBufRef.current;
      const flatSolidBuf = flatSolidBufRef.current;
      const planeSolidBuf = planeSolidBufRef.current;
      const ribbonBuf = ribbonBufRef.current;
      const planeTexBuf = planeTexBufRef.current;
      const light2Buf = light2BufRef.current;
      const hudTexBuf = hudTexBufRef.current;
      const lightHexBuf = lightHexBufRef.current;

      bgBuf.clear();
      flatSolidBuf.clear();
      planeSolidBuf.clear();
      ribbonBuf.clear();
      planeTexBuf.clear();
      light2Buf.clear();
      hudTexBuf.clear();
      lightHexBuf.clear();

      renderer.beginFrame(pixelW, pixelH);

      // 1) Background (aspect-fill + bgDim)
      const bgImg = bgImgRef.current;
      if (bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
        const imgAspect = bgImg.naturalWidth / bgImg.naturalHeight;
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
        bgBuf.pushTexturedQuad(0, 0, cssW, cssH, u0, v0, u1, v1, 1, 1, 1, 1);
        renderer.drawTextured(bgBuf, ortho2D, true, false);
        if (launch.bgDim > 0.001) {
          flatSolidBuf.pushSolidRect(0, 0, cssW, cssH, 0, 0, 0, launch.bgDim);
          renderer.drawSolid(flatSolidBuf, ortho2D);
        }
      }

      // 2a) 3D Field dark backdrop (#09090C, a = 217/255)
      planeSolidBuf.pushSolidRect(0, 0, fw, 1200, 9 / 255, 9 / 255, 12 / 255, 217 / 255);
      renderer.drawSolid(planeSolidBuf, proj3D);

      // 2b) 3D Left & Right Borders (bar0 texture, right border horizontally flipped)
      if (atlas && atlas.frames.bar0) {
        const barW = SlideFrame.barWidth;
        const inset = SlideFrame.barInset;
        planeTexBuf.pushAtlasSprite(atlas.frames.bar0, atlas.width, atlas.height, inset - barW, 0, inset, 1080, 0, 0, 1, 1);
        planeTexBuf.pushAtlasSprite(atlas.frames.bar0, atlas.width, atlas.height, fw - inset, 0, fw - inset + barW, 1080, 1, 0, 0, 1);
        renderer.drawTextured(planeTexBuf, proj3D, false, false);
        planeTexBuf.clear();
      }

      // 2c) Collect slides, taps, wipes, and slide heads (exact SlideGameView.swift :: updateLogicAndHUD)
      const holding = holdingSetRef.current;
      holding.clear();
      const notes = slide.notes;
      let i = drawHeadRef.current;

      const note0Frame = atlas?.frames.note0;
      const note1Frame = atlas?.frames.note1;
      const note3Frame = atlas?.frames.note3;

      const tapBuf = tapBufRef.current;
      const wipeBuf = wipeBufRef.current;
      const headBuf = headBufRef.current;
      tapBuf.clear();
      wipeBuf.clear();
      headBuf.clear();

      while (i < notes.length) {
        const note = notes[i];
        const dist = note.pStart - pNow;
        if (!(note.startMs <= nowMs + 170 || dist <= spawn)) break;
        i += 1;
        if (note.skipped) {
          if (i - 1 === drawHeadRef.current) drawHeadRef.current += 1;
          continue;
        }
        const endPassed = note.isSlide ? note.endMs < nowMs : note.startMs < nowMs;
        if (endPassed && note.pEnd < pNow - 1000) {
          if (i - 1 === drawHeadRef.current) drawHeadRef.current += 1;
          continue;
        }
        if (note.isSlide) {
          const { headCap } = collectSlideGeometry(
            note,
            pNow,
            speedN,
            fw,
            eng.mirror,
            ribbonBuf,
            holding
          );
          if (headCap && atlas && note3Frame) {
            headBuf.pushAtlas3SliceNote(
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
            if (i - 1 === drawHeadRef.current && note.judged) drawHeadRef.current += 1;
            continue;
          }
          const rawY = dist * scale;
          const y = !settingsRef.current.autoPlay && rawY < 0 && eng.isTouchCovering(note) ? 0.0 : rawY;
          if (y >= -80 && y <= 1080 + 80 && atlas && note1Frame) {
            wipeBuf.pushAtlas3SliceNote(
              note1Frame,
              atlas.width,
              atlas.height,
              eng.displayX(note.x) * toLX,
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
            if (i - 1 === drawHeadRef.current && note.judged) drawHeadRef.current += 1;
            continue;
          }
          const y = dist * scale;
          if (y >= -80 && y <= 1080 + 80 && atlas && note0Frame) {
            tapBuf.pushAtlas3SliceNote(
              note0Frame,
              atlas.width,
              atlas.height,
              eng.displayX(note.x) * toLX,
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

      // Update holdFX (exact SlideGameView.swift :: updateHold)
      for (const idx of holdFXRef.current.keys()) {
        if (!holding.has(idx)) {
          holdFXRef.current.delete(idx);
        }
      }
      for (let j = drawHeadRef.current; j < notes.length; j++) {
        const note = notes[j];
        if (note.startMs > nowMs + 200) break;
        if (!note.isSlide || !holding.has(note.index)) continue;
        const hx = eng.displayX(note.trajectoryX(slideTrunc(nowMs)));
        const existing = holdFXRef.current.get(note.index);
        if (existing) {
          existing.x = hx;
        } else {
          holdFXRef.current.set(note.index, { x: hx, born: wall, loop: true, noteIndex: note.index });
        }
      }

      // Prune expired fxLive in-place (zero array allocation)
      const fxLive = fxLiveRef.current;
      if (fxLive.length > 0) {
        const maxAge = Math.max(
          SlideHitLight.frameMs2 * SlideHitLight.count2,
          SlideHitLight.frameMs * (SlideHitLight.count - 1)
        );
        let keep = 0;
        for (let f = 0; f < fxLive.length; f++) {
          const fx = fxLive[f];
          if ((wall - fx.born) * 1000 < maxAge) {
            fxLive[keep++] = fx;
          }
        }
        fxLive.length = keep;
      }

      // Draw slide ribbons (1 GPU draw call, zero seams)
      renderer.drawSolid(ribbonBuf, proj3D);

      // 2d-2f) Batch Judge line + Notes (tap / wipe / slide head) + Judge text into 1 single 3D draw call
      planeTexBuf.clear();
      if (atlas && atlas.frames.judge) {
        planeTexBuf.pushAtlasSprite(atlas.frames.judge, atlas.width, atlas.height, 0, 1080 - 14, fw, 1080 + 14);
      }
      planeTexBuf.append(tapBuf);
      planeTexBuf.append(wipeBuf);
      planeTexBuf.append(headBuf);
      if (judgeGradeRef.current >= 0 && atlas) {
        const jFrame = atlas.frames[`score${judgeGradeRef.current}`];
        if (jFrame) {
          const age = Math.max(0, wall - judgeBornRef.current);
          const hold = 0.165;
          const fade = 0.165;
          const alpha = age < hold ? 1.0 : Math.max(0.0, 1.0 - (age - hold) / fade);
          if (alpha > 0.001) {
            const pop = age < hold ? 1.0 + 0.15 * (1.0 - age / hold) : 1.0;
            const jw = SlideJudgeText.size.w * pop;
            const jh = SlideJudgeText.size.h * pop;
            const jx = fw * 0.5;
            const jy = 1080.0 - SlideJudgeText.centerY;
            planeTexBuf.pushAtlasSprite(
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
          }
        }
      }
      renderer.drawTextured(planeTexBuf, proj3D, false, false);

      // 3) Hit light light2 (3D plane, Screen blend, behind HUD)
      const allFX = allFXRef.current;
      allFX.length = 0;
      for (let f = 0; f < fxLive.length; f++) allFX.push(fxLive[f]);
      for (const hfx of holdFXRef.current.values()) allFX.push(hfx);
      if (atlas && allFX.length > 0) {
        const wLight2 = SlideHitLight.size2.w;
        const hLight2 = SlideHitLight.size2.h;
        const lyJudge = SlidePlane.planeHeight;
        for (const fx of allFX) {
          const age = Math.max(0, (wall - fx.born) * 1000);
          let f2 = Math.floor(age / SlideHitLight.frameMs2);
          if (fx.loop) f2 %= SlideHitLight.count2;
          if (f2 >= SlideHitLight.count2) continue;
          const frame = atlas.frames[`light2_${f2}`];
          if (!frame) continue;
          const lx = fx.x * toLX;
          light2Buf.pushAtlasSprite(
            frame,
            atlas.width,
            atlas.height,
            lx - wLight2 * 0.5,
            lyJudge - hLight2 * 0.5,
            lx + wLight2 * 0.5,
            lyJudge + hLight2 * 0.5
          );
        }
        renderer.drawTextured(light2Buf, proj3D, false, true);
      }

      // 4) 2D HUD (Pause button, HP bar, Score #6ECAEE, Combo #FFFFFF, Acc #C24954)
      if (atlas) {
        if (atlas.frames.pause) {
          hudTexBuf.pushAtlasSprite(atlas.frames.pause, atlas.width, atlas.height, 0, 8 * u, 120 * u, 108 * u);
        }
        if (atlas.frames.hp0) {
          const fwHP = 538 * u;
          const fhHP = 54 * u;
          const cx = cssW - fwHP * 0.5;
          const cy = 37 * u;
          hudTexBuf.pushAtlasSprite(
            atlas.frames.hp0,
            atlas.width,
            atlas.height,
            cx - fwHP * 0.5,
            cy - fhHP * 0.5,
            cx + fwHP * 0.5,
            cy + fhHP * 0.5
          );
        }
        const hpRatio = Math.min(Math.max(eng.score.gaugeB, 0), 1);
        if (hpRatio > 0.001 && atlas.frames.hp1) {
          const full = 469 * u;
          const barW = full * hpRatio;
          const barH = 28 * u;
          const right = cssW - 18 * u;
          const cy = 37 * u;
          hudTexBuf.pushAtlasSprite(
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

        const sc = eng.score;
        pushGlyphRow(hudTexBuf, atlas, String(sc.total), cssW * 0.5, SlideHUD.scoreY * u, u, false, 0x6e / 255, 0xca / 255, 0xee / 255);
        if (sc.combo > 0) {
          pushGlyphRow(hudTexBuf, atlas, String(sc.combo), cssW * 0.5, SlideHUD.comboY * u, u, true, 1, 1, 1);
        }
        pushGlyphRow(hudTexBuf, atlas, `${sc.accPercent.toFixed(2)}%`, cssW * 0.5, SlideHUD.accY * u, u, false, 0xc2 / 255, 0x49 / 255, 0x54 / 255);
        renderer.drawTextured(hudTexBuf, ortho2D, false, false);
      }

      // 5) 2D Hex Hit lights (light1..15, Screen blend, on top of HUD)
      if (atlas && allFX.length > 0) {
        const k = SlideHitLight.visualScale;
        const wHex = SlideHitLight.size.w * k * u;
        const hHex = SlideHitLight.size.h * k * u;
        const yOffHex = SlideHitLight.offsetY2D * u;
        for (const fx of allFX) {
          const age = Math.max(0, (wall - fx.born) * 1000);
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
          lightHexBuf.pushAtlasSprite(
            frame,
            atlas.width,
            atlas.height,
            px - wHex * 0.5,
            py - hHex * 0.5,
            px + wHex * 0.5,
            py + hHex * 0.5
          );
        }
        renderer.drawTextured(lightHexBuf, ortho2D, false, true);
      }

      // 6) Integrated 2D Touch feedback (drawn in WebGL2 — zero extra 2D canvas or compositor layer)
      if (launch.touchEffect) {
        const rings = touchRingsRef.current;
        const activePts = activeTouchPtsRef.current;
        if (rings.length > 0 || activePts.size > 0) {
          flatSolidBuf.clear();
          const nowPerfMs = wall * 1000;
          let keep = 0;
          for (let rIdx = 0; rIdx < rings.length; rIdx++) {
            const ring = rings[rIdx];
            const elapsed = nowPerfMs - ring.startMs;
            if (elapsed >= TOUCH_RING_DURATION_MS) continue;
            rings[keep++] = ring;
            const t = elapsed <= 0 ? 0 : elapsed / TOUCH_RING_DURATION_MS;
            const ease = 1 - (1 - t) * (1 - t);
            const radius = TOUCH_RING_START_R + (TOUCH_RING_END_R - TOUCH_RING_START_R) * ease;
            const alpha = 0.9 * (1 - t);
            flatSolidBuf.pushSolidRing(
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
          rings.length = keep;

          for (const pt of activePts.values()) {
            flatSolidBuf.pushSolidCircle(pt.x, pt.y, TOUCH_HOLD_DOT_R, 1, 59 / 255, 48 / 255, 0.45);
            flatSolidBuf.pushSolidRing(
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
          renderer.drawSolid(flatSolidBuf, ortho2D);
        }
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [getChartSec, launch, skinReady]);

  const screenNode = (
    <div
      ref={containerRef}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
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
            zIndex: 105,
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
              FINISH &nbsp; RANK {RANK_LABELS[Math.min(Math.max(finished.rank, 0), 5)]}
            </div>
            <div style={{ fontSize: 30, fontWeight: 700, color: SwiftColors.panelBlue }}>
              {finished.score.toLocaleString()}
            </div>
            <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.85)' }}>
              ACC {finished.acc.toFixed(2)}% &nbsp; MAX COMBO {finished.maxCombo}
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
            zIndex: 110,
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

  return typeof document !== 'undefined' ? createPortal(screenNode, document.body) : screenNode;
};

export default TestPlayScreen;
