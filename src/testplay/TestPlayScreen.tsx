// Fullscreen TestPlay screen powered by OffscreenCanvas + WebGL2 Web Worker
// (with automatic main-thread SlidePlaySession fallback) and pure passive PointerEvents.
// Mounted via createPortal(..., document.body) while EditorView is hidden (display: none)
// so iPadOS Safari / Android touch events never stall WebGL2 rendering.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GameAudio } from '../audio/AudioEngine';
import { KeySound } from '../audio/KeySound';
import { acquireWakeLock, releaseWakeLock } from '../utils/wakeLock';
import { SwiftColors } from '../state/EditorConstants';
import type { PlayableSlideChart } from './SlideChartBuilder';
import { SlidePlane } from './SlideLayout';
import {
  SlidePlaySession,
  type SlideFinishSummary,
  type SlideSessionSettings,
} from './SlidePlaySession';
import { getSkinAtlasSync, loadSkinAtlas } from './SlideSkinAtlas';
import type { TestPlayWorkerInMsg, TestPlayWorkerOutMsg } from './testPlayWorker';
import {
  DEFAULT_DEBUG_FLAGS,
  isTestPlayDebugEnabled,
  setDebugCleanBgListeners,
  TestPlayProfiler,
  type FramePerfSample,
  type TestPlayDebugFlags,
  type TestPlayInputMode,
} from './TestPlayDebug';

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

interface SessionSettings extends SlideSessionSettings {
  offsetMs: number;
  /** 0 = follow editor renderDprCap; >0 = TestPlay-specific DPR cap (e.g. 1.0 / 1.25 / 1.5) */
  renderScale: number;
}

const SPEED_MIN = 1;
const SPEED_MAX = 30;
const PLAYBACK_RATES = [1, 0.75, 0.5, 0.25] as const;
const RENDER_SCALE_OPTIONS = [
  { value: 1, label: '1.0x' },
  { value: 1.25, label: '1.25x' },
  { value: 1.5, label: '1.5x' },
  { value: 0, label: '標準' },
] as const;
const COUNT_IN_SEC = 0.0;

export function computeTestPlayOffsetSec(
  chartOffsetSec: number,
  userOffsetMs: number,
  playbackRate: number
): number {
  return chartOffsetSec + (userOffsetMs / 1000.0) * playbackRate;
}
const AUTO_SE_LOOKAHEAD_SEC = 0.35;
const CLOCK_SYNC_INTERVAL_MS = 100;

/**
 * Returns true on iOS/iPadOS (all browsers use WebKit) and macOS Safari.
 * WebKit's OffscreenCanvas + WebGL2-in-Worker implementation can crash the WebContent/GPU process
 * on some iPhone/iPad devices, so Safari/WebKit uses the stable main-thread WebGL2 path.
 */
function isSafariWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return true;
  return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/i.test(ua);
}

const transferredCanvases = new WeakSet<HTMLCanvasElement>();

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
    renderScale: readNum('slide.renderScale', 0, 0, 2),
  };
}

const RANK_LABELS = ['-', 'SS', 'S', 'A', 'B', 'C'] as const;

const TestPlayScreen: React.FC<{
  launch: TestPlayLaunch;
  onClose: () => void;
}> = ({ launch, onClose }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [pauseMenuHidden, setPauseMenuHidden] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [loadingSlow, setLoadingSlow] = useState(false);
  const [finished, setFinished] = useState<SlideFinishSummary | null>(null);
  const [settings, setSettings] = useState<SessionSettings>(loadInitialSession);
  const [forceFallback, setForceFallback] = useState(false);
  const [compactPause, setCompactPause] = useState(
    () => typeof window !== 'undefined' && window.innerHeight <= 500 && window.innerWidth > window.innerHeight
  );

  // ?debug=1 performance diagnostic state (completely dormant in normal mode)
  const debugEnabled = isTestPlayDebugEnabled();
  const [debugFlags, setDebugFlags] = useState<TestPlayDebugFlags>(DEFAULT_DEBUG_FLAGS);
  const [debugForceWorker, setDebugForceWorker] = useState<boolean>(() => {
    if (!debugEnabled || typeof window === 'undefined') return false;
    try {
      const w = new URLSearchParams(window.location.search).get('worker');
      return w === '1' || w === 'true';
    } catch {
      return false;
    }
  });
  const [debugPanelOpen, setDebugPanelOpen] = useState(false);
  const [debugCopyMsg, setDebugCopyMsg] = useState('');
  const [debugSnapCount, setDebugSnapCount] = useState(0);
  const [debugModalReport, setDebugModalReport] = useState<string | null>(null);
  const debugFlagsRef = useRef<TestPlayDebugFlags>(debugFlags);
  debugFlagsRef.current = debugFlags;
  const profilerRef = useRef<TestPlayProfiler | null>(debugEnabled ? new TestPlayProfiler() : null);
  const hudPreRef = useRef<HTMLPreElement | null>(null);
  const debugActiveTouchesRef = useRef(0);
  const debugLastTouchMsRef = useRef(0);
  const queuedMovesForTickRef = useRef<
    Map<number, { id: number; x: number; y: number; width: number; nowMs: number }>
  >(new Map());

  useEffect(() => {
    if (!debugEnabled) return;
    const rawActive = new Set<number>();
    const onRawTS = (e: TouchEvent) => {
      if (e.target instanceof Element && e.target.closest('button, input, label, [data-tp-debug]')) return;
      const p = profilerRef.current;
      if (p) p.rawTouchStarts += e.changedTouches.length;
      for (let i = 0; i < e.changedTouches.length; i++) rawActive.add(e.changedTouches[i].identifier);
      debugActiveTouchesRef.current = Math.max(debugActiveTouchesRef.current, rawActive.size);
      debugLastTouchMsRef.current = performance.now();
    };
    const onRawTM = (e: TouchEvent) => {
      if (rawActive.size === 0) return;
      const p = profilerRef.current;
      if (p) p.rawTouchMoves += e.changedTouches.length;
      debugLastTouchMsRef.current = performance.now();
    };
    const onRawTE = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) rawActive.delete(e.changedTouches[i].identifier);
      if (rawActive.size === 0) debugActiveTouchesRef.current = 0;
      debugLastTouchMsRef.current = performance.now();
    };
    const onRawPD = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('button, input, label, [data-tp-debug]')) return;
      const p = profilerRef.current;
      if (p) p.rawPointerDowns += 1;
      debugLastTouchMsRef.current = performance.now();
    };
    const onRawPM = () => {
      if (debugActiveTouchesRef.current === 0 && rawActive.size === 0) return;
      const p = profilerRef.current;
      if (p) p.rawPointerMoves += 1;
      debugLastTouchMsRef.current = performance.now();
    };
    window.addEventListener('touchstart', onRawTS, { capture: true, passive: true });
    window.addEventListener('touchmove', onRawTM, { capture: true, passive: true });
    window.addEventListener('touchend', onRawTE, { capture: true, passive: true });
    window.addEventListener('touchcancel', onRawTE, { capture: true, passive: true });
    window.addEventListener('pointerdown', onRawPD, { capture: true, passive: true });
    window.addEventListener('pointermove', onRawPM, { capture: true, passive: true });
    return () => {
      window.removeEventListener('touchstart', onRawTS, { capture: true });
      window.removeEventListener('touchmove', onRawTM, { capture: true });
      window.removeEventListener('touchend', onRawTE, { capture: true });
      window.removeEventListener('touchcancel', onRawTE, { capture: true });
      window.removeEventListener('pointerdown', onRawPD, { capture: true });
      window.removeEventListener('pointermove', onRawPM, { capture: true });
      setDebugCleanBgListeners(false);
    };
  }, [debugEnabled]);

  useEffect(() => {
    setForceFallback(false);
    setLoading(true);
    setLoadingSlow(false);
  }, [launch.id]);

  // Show an escape-hatch button if loading takes longer than 1.5s so users are never stuck on black.
  useEffect(() => {
    if (!loading) {
      setLoadingSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setLoadingSlow(true), 1500);
    return () => window.clearTimeout(timer);
  }, [loading]);

  // Keep screen awake during active TestPlay (especially AutoPlay / long songs)
  useEffect(() => {
    if (!paused && !finished) {
      acquireWakeLock('testplay');
    } else {
      releaseWakeLock('testplay');
    }
    return () => {
      releaseWakeLock('testplay');
    };
  }, [paused, finished]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const pauseMenuHiddenRef = useRef(pauseMenuHidden);
  pauseMenuHiddenRef.current = pauseMenuHidden;
  const finishedRef = useRef(finished);
  finishedRef.current = finished;
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;

  // Worker or main-thread fallback session
  const workerRef = useRef<Worker | null>(null);
  const fallbackSessionRef = useRef<SlidePlaySession | null>(null);
  const fallbackRafRef = useRef(0);
  const requestFallbackFrameRef = useRef<(() => void) | null>(null);

  // Audio / silent clock state on main thread
  const runningRef = useRef(false);
  const pausedChartSecRef = useRef(launch.startSec - COUNT_IN_SEC);
  const silentStartHostRef = useRef(0);
  const silentStartChartRef = useRef(launch.startSec - COUNT_IN_SEC);

  // Sample-accurate AutoPlay SE lookahead state (decoupled from visual FPS & Worker IPC)
  const autoKeyTimesRef = useRef<number[]>([]);
  const autoKeyDoneRef = useRef(-Infinity);
  const lastAudioLaunchSeqRef = useRef(-1);

  // Cached canvas rect (updated only on resize, zero per-pointer layout reads)
  const canvasRectRef = useRef({ left: 0, top: 0, width: 1, height: 1 });

  const nowHostSec = () => performance.now() / 1000;

  const getChartSec = useCallback(
    (hostSec: number): number => {
      const audio = launch.audio;
      if (audio && runningRef.current) {
        return audio.chartTime(hostSec);
      }
      return silentStartChartRef.current + (hostSec - silentStartHostRef.current) * playbackRateRef.current;
    },
    [launch.audio]
  );

  const postToWorker = useCallback((msg: TestPlayWorkerInMsg) => {
    workerRef.current?.postMessage(msg);
  }, []);

  const syncWorkerClock = useCallback(
    (isRunning: boolean, chartSecOverride?: number) => {
      const hostSec = nowHostSec();
      const audio = launch.audio;
      const rate = playbackRateRef.current;
      if (isRunning && audio) {
        const snap = audio.clockAnchorForHost(hostSec);
        postToWorker({
          type: 'clock',
          running: snap.active,
          delayMs: (snap.anchorHostSec - hostSec) * 1000,
          anchorChartSec: snap.anchorChartSec,
          rate,
        });
        return;
      }
      const chartSec = chartSecOverride !== undefined ? chartSecOverride : getChartSec(hostSec);
      postToWorker({
        type: 'clock',
        running: isRunning,
        delayMs: 0,
        anchorChartSec: chartSec,
        rate,
      });
    },
    [getChartSec, launch.audio, postToWorker]
  );

  const resetAutoKeyScheduler = useCallback((fromChartSec: number) => {
    KeySound.shared.cancelScheduled();
    autoKeyDoneRef.current = fromChartSec - 0.000001;
    lastAudioLaunchSeqRef.current = launch.audio ? launch.audio.launchSeq : -1;
  }, [launch.audio]);

  const scheduleAutoPlayKeySounds = useCallback(() => {
    if (!runningRef.current || !settingsRef.current.autoPlay || !settingsRef.current.hitSound) {
      return;
    }
    const keyTimes = autoKeyTimesRef.current;
    if (keyTimes.length === 0) return;

    const audio = launch.audio;
    if (audio) {
      if (audio.launchSeq !== lastAudioLaunchSeqRef.current) {
        lastAudioLaunchSeqRef.current = audio.launchSeq;
        KeySound.shared.cancelScheduled();
        autoKeyDoneRef.current = audio.anchorChartSec - 0.000001;
      }
      const nowCtx = audio.currentAudioTime;
      const horizon = audio.chartTimeAtCtx(nowCtx + AUTO_SE_LOOKAHEAD_SEC);
      if (horizon <= autoKeyDoneRef.current) return;

      let lo = 0;
      let hi = keyTimes.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (keyTimes[mid] <= autoKeyDoneRef.current) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < keyTimes.length && keyTimes[i] <= horizon; i++) {
        const whenCtx = audio.ctxTimeForChartTime(keyTimes[i]);
        if (whenCtx > nowCtx - 0.05) {
          KeySound.shared.playAtCtxTime(whenCtx);
        }
      }
      autoKeyDoneRef.current = horizon;
      return;
    }

    // Silent (no BGM) fallback: schedule against performance clock + AudioContext currentTime
    const hostSec = nowHostSec();
    const rate = playbackRateRef.current;
    const curChart = silentStartChartRef.current + (hostSec - silentStartHostRef.current) * rate;
    const horizon = curChart + AUTO_SE_LOOKAHEAD_SEC * rate;
    if (horizon <= autoKeyDoneRef.current) return;
    let lo = 0;
    let hi = keyTimes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keyTimes[mid] <= autoKeyDoneRef.current) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < keyTimes.length && keyTimes[i] <= horizon; i++) {
      const dtWall = (keyTimes[i] - curChart) / rate;
      if (dtWall >= -0.05) {
        const ctxNow = KeySound.shared.currentAudioTime();
        if (ctxNow !== null) {
          KeySound.shared.playAtCtxTime(ctxNow + Math.max(0, dtWall));
        } else {
          KeySound.shared.playNow();
        }
      }
    }
    autoKeyDoneRef.current = horizon;
  }, [launch.audio]);

  const updateSetting = useCallback(
    <K extends keyof SessionSettings>(key: K, value: SessionSettings[K]) => {
      setSettings((prev) => {
        const next = { ...prev, [key]: value };
        settingsRef.current = next;
        const storeKey = key === 'offsetMs' ? 'slide.offset' : `slide.${key}`;
        writeSetting(storeKey, value);
        if (key === 'renderScale') {
          const rect = canvasRectRef.current;
          const cap = (value as number) > 0 ? (value as number) : launch.renderDprCap;
          const dpr = Math.min(window.devicePixelRatio || 1, cap);
          postToWorker({
            type: 'resize',
            cssW: rect.width,
            cssH: rect.height,
            dpr,
          });
          requestFallbackFrameRef.current?.();
        } else if (key !== 'offsetMs') {
          const partial: Partial<SlideSessionSettings> = { [key]: value };
          postToWorker({ type: 'settings', partial });
          fallbackSessionRef.current?.updateSettings(partial);
          requestFallbackFrameRef.current?.();
          if (key === 'autoPlay' || key === 'hitSound') {
            KeySound.shared.cancelScheduled();
            autoKeyDoneRef.current = getChartSec(nowHostSec()) - 0.000001;
          }
        }
        return next;
      });
    },
    [getChartSec, launch.renderDprCap, postToWorker]
  );

  const beginAt = useCallback(
    (chartSec: number) => {
      KeySound.shared.prepare();
      const audio = launch.audio;
      const offsetTotal = computeTestPlayOffsetSec(launch.playable.offsetSec, settingsRef.current.offsetMs, playbackRateRef.current);
      if (audio) {
        audio.setRate(playbackRateRef.current);
        audio.begin(chartSec, offsetTotal);
      }
      silentStartHostRef.current = nowHostSec();
      silentStartChartRef.current = chartSec;
      runningRef.current = true;
      pausedRef.current = false;
      pauseMenuHiddenRef.current = false;
      setPaused(false);
      setPauseMenuHidden(false);
      resetAutoKeyScheduler(chartSec);
      syncWorkerClock(true, chartSec);
      requestFallbackFrameRef.current?.();
      scheduleAutoPlayKeySounds();
    },
    [launch.audio, launch.playable.offsetSec, resetAutoKeyScheduler, scheduleAutoPlayKeySounds, syncWorkerClock]
  );

  const pauseGame = useCallback(() => {
    if (!runningRef.current) return;
    const curSec = getChartSec(nowHostSec());
    pausedChartSecRef.current = curSec;
    runningRef.current = false;
    launch.audio?.halt();
    KeySound.shared.cancelScheduled();
    postToWorker({ type: 'releaseTouches' });
    fallbackSessionRef.current?.releaseTouches();
    syncWorkerClock(false, curSec);
    requestFallbackFrameRef.current?.();
    pauseMenuHiddenRef.current = false;
    setPauseMenuHidden(false);
    pausedRef.current = true;
    setPaused(true);
  }, [getChartSec, launch.audio, postToWorker, syncWorkerClock]);

  const selectPlaybackRate = useCallback(
    (rate: number) => {
      playbackRateRef.current = rate;
      setPlaybackRate(rate);
      launch.audio?.setRate(rate);
      if (rate < 0.999) {
        launch.audio?.prewarmStretchWorker();
      }
    },
    [launch.audio]
  );

  const hidePauseMenu = useCallback(() => {
    pauseMenuHiddenRef.current = true;
    setPauseMenuHidden(true);
  }, []);

  const showPauseMenu = useCallback(() => {
    pauseMenuHiddenRef.current = false;
    setPauseMenuHidden(false);
  }, []);

  const resumeGame = useCallback(() => {
    if (runningRef.current) return;
    const partial: Partial<SlideSessionSettings> = {
      judgeLevel: settingsRef.current.judgeLevel,
      autoPlay: settingsRef.current.autoPlay,
      speedN: settingsRef.current.speedN,
      hitSound: settingsRef.current.hitSound,
    };
    postToWorker({ type: 'settings', partial });
    fallbackSessionRef.current?.updateSettings(partial);
    beginAt(pausedChartSecRef.current);
  }, [beginAt, postToWorker]);

  const retryGame = useCallback(() => {
    launch.audio?.halt();
    const partial: Partial<SlideSessionSettings> = {
      judgeLevel: settingsRef.current.judgeLevel,
      autoPlay: settingsRef.current.autoPlay,
      speedN: settingsRef.current.speedN,
      hitSound: settingsRef.current.hitSound,
    };
    postToWorker({ type: 'settings', partial });
    postToWorker({ type: 'reset', skipBeforeMs: launch.skipBeforeMs });
    fallbackSessionRef.current?.updateSettings(partial);
    fallbackSessionRef.current?.reset(launch.skipBeforeMs);
    setFinished(null);
    beginAt(launch.startSec - COUNT_IN_SEC);
  }, [beginAt, launch.audio, launch.skipBeforeMs, launch.startSec, postToWorker]);

  const quitGame = useCallback(() => {
    runningRef.current = false;
    pauseMenuHiddenRef.current = false;
    setPauseMenuHidden(false);
    launch.audio?.halt();
    KeySound.shared.cancelScheduled();
    onClose();
  }, [launch.audio, onClose]);

  // Initialize OffscreenCanvas WebGL2 Worker (with automatic main-thread fallback) + audio clock sync
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let alive = true;
    let clockTimer = 0;
    let rendererReady = false;
    let audioReady = false;
    let playbackStarted = false;
    setLoading(true);
    loadingRef.current = true;

    const tryStartPlayback = () => {
      if (!alive || playbackStarted || !rendererReady || !audioReady) return;
      playbackStarted = true;
      setFinished(null);
      setLoading(false);
      loadingRef.current = false;
      beginAt(launch.startSec - COUNT_IN_SEC);
      clockTimer = window.setInterval(() => {
        if (!runningRef.current) return;
        launch.audio?.refreshAnchor();
        if (workerRef.current) {
          syncWorkerClock(true);
        }
        scheduleAutoPlayKeySounds();
      }, CLOCK_SYNC_INTERVAL_MS);
    };

    // Precompute deduplicated note hit times (sec) for sample-accurate AutoPlay SE scheduling
    const rawTimes: number[] = [];
    const skipBefore = launch.skipBeforeMs;
    for (const n of launch.playable.slide.notes) {
      if (skipBefore !== null && n.startMs < skipBefore) continue;
      rawTimes.push(n.startMs / 1000.0);
    }
    rawTimes.sort((a, b) => a - b);
    const uniqTimes: number[] = [];
    for (const t of rawTimes) {
      if (uniqTimes.length > 0 && t - uniqTimes[uniqTimes.length - 1] < 0.001) continue;
      uniqTimes.push(t);
    }
    autoKeyTimesRef.current = uniqTimes;
    KeySound.shared.prepare();

    const getViewport = () => {
      const r = canvas.getBoundingClientRect();
      const cssW = Math.max(1, r.width || window.innerWidth);
      const cssH = Math.max(1, r.height || window.innerHeight);
      canvasRectRef.current = { left: r.left, top: r.top, width: cssW, height: cssH };
      const cap = settingsRef.current.renderScale > 0 ? settingsRef.current.renderScale : launch.renderDprCap;
      const dpr = Math.min(window.devicePixelRatio || 1, cap);
      return { cssW, cssH, dpr };
    };

    const startFallback = () => {
      if (!alive || fallbackSessionRef.current) return;
      try {
        const s = new SlidePlaySession(
          canvas,
          launch.playable.slide,
          launch.skipBeforeMs,
          {
            speedN: settingsRef.current.speedN,
            judgeLevel: settingsRef.current.judgeLevel,
            hitSound: settingsRef.current.hitSound,
            autoPlay: settingsRef.current.autoPlay,
          },
          launch.bgDim,
          launch.touchEffect
        );
        s.atlas = getSkinAtlasSync();
        s.onHitSound = () => {
          if (debugEnabled && debugFlagsRef.current.noAudioOnTouch) return;
          if (settingsRef.current.hitSound && !settingsRef.current.autoPlay) {
            KeySound.shared.playNow();
          }
        };
        s.onFinished = (summary) => {
          if (alive) setFinished(summary);
        };
        fallbackSessionRef.current = s;

        let lastRafPerfMs = 0;
        let lastHudUpdateMs = 0;
        const perfSample: FramePerfSample = {
          engMs: 0,
          geoMs: 0,
          glMs: 0,
          fxCount: 0,
          solidVerts: 0,
          texVerts: 0,
        };

        const tick = () => {
          fallbackRafRef.current = 0;
          if (!alive || fallbackSessionRef.current !== s) return;
          const profiler = profilerRef.current;
          const tFrameStart = profiler ? performance.now() : 0;
          const wall = nowHostSec();

          if (debugEnabled) {
            const df = debugFlagsRef.current;
            s.debugNoHitLight = df.noHitLight;
            s.debugNoTouchFx = df.noTouchFx;
            s.debugNoWebGLDraw = df.noWebGLDraw;
            if (df.inputMode === 'no-move-raf' && queuedMovesForTickRef.current.size > 0) {
              for (const m of queuedMovesForTickRef.current.values()) {
                s.handlePointer(1, m.id, m.x, m.y, m.width, m.nowMs, wall);
              }
              queuedMovesForTickRef.current.clear();
            }
          }

          const chartSec = runningRef.current ? getChartSec(wall) : pausedChartSecRef.current;
          const rect = canvasRectRef.current;
          const cap = settingsRef.current.renderScale > 0 ? settingsRef.current.renderScale : launch.renderDprCap;
          const dpr = Math.min(window.devicePixelRatio || 1, cap);
          s.renderFrame(
            wall,
            chartSec * 1000,
            runningRef.current,
            rect.width,
            rect.height,
            dpr,
            profiler ? perfSample : undefined
          );

          if (profiler && runningRef.current) {
            const tFrameEnd = performance.now();
            const rafDelta = lastRafPerfMs > 0 ? tFrameStart - lastRafPerfMs : 0;
            lastRafPerfMs = tFrameStart;
            profiler.onFrame(
              tFrameStart,
              rafDelta,
              tFrameEnd - tFrameStart,
              debugActiveTouchesRef.current,
              debugLastTouchMsRef.current,
              perfSample
            );
            if (hudPreRef.current && tFrameEnd - lastHudUpdateMs >= 250) {
              lastHudUpdateMs = tFrameEnd;
              hudPreRef.current.textContent = profiler.formatCompactHud(
                debugActiveTouchesRef.current,
                debugFlagsRef.current
              );
            }
          }

          if (runningRef.current && !s.isIdleAfterFinish(wall)) {
            fallbackRafRef.current = requestAnimationFrame(tick);
          }
        };
        const requestFallbackFrame = () => {
          if (!alive || fallbackSessionRef.current !== s) return;
          if (fallbackRafRef.current === 0) {
            fallbackRafRef.current = requestAnimationFrame(tick);
          }
        };
        requestFallbackFrameRef.current = requestFallbackFrame;

        // Render an initial frame immediately so the WebGL context is warmed even before assets settle.
        requestFallbackFrame();

        const atlasPromise = s.atlas
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              let settled = false;
              const done = () => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timer);
                resolve();
              };
              const timer = window.setTimeout(done, 4000);
              void loadSkinAtlas(3800)
                .then((atlas) => {
                  if (alive && fallbackSessionRef.current === s && atlas) {
                    s.atlas = atlas;
                  }
                })
                .catch(() => {})
                .finally(done);
            });

        const bgPromise = launch.bgUrl
          ? new Promise<void>((resolve) => {
              const img = new Image();
              const done = () => resolve();
              const timer = window.setTimeout(done, 2500);
              img.onload = () => {
                window.clearTimeout(timer);
                if (alive && fallbackSessionRef.current === s) {
                  s.bgImage = img;
                }
                done();
              };
              img.onerror = () => {
                window.clearTimeout(timer);
                done();
              };
              img.src = launch.bgUrl!;
            })
          : Promise.resolve();

        void Promise.all([atlasPromise, bgPromise]).then(() => {
          if (!alive || fallbackSessionRef.current !== s) return;
          requestFallbackFrame();
          rendererReady = true;
          tryStartPlayback();
        });
      } catch {
        // WebGL2 unavailable
        rendererReady = true;
        tryStartPlayback();
      }
    };

    const vp = getViewport();
    const canTransfer =
      !forceFallback &&
      (!isSafariWebKit() || (debugEnabled && debugForceWorker)) &&
      typeof canvas.transferControlToOffscreen === 'function' &&
      typeof Worker === 'function' &&
      !transferredCanvases.has(canvas);

    let worker: Worker | null = null;
    let workerHudLastMs = 0;
    let workerInitTimer = 0;
    const clearWorkerInitTimer = () => {
      if (workerInitTimer !== 0) {
        window.clearTimeout(workerInitTimer);
        workerInitTimer = 0;
      }
    };
    const fallbackFromWorker = () => {
      clearWorkerInitTimer();
      if (!alive || rendererReady) return;
      try {
        worker?.terminate();
      } catch {
        // ignore
      }
      worker = null;
      workerRef.current = null;
      setForceFallback(true);
    };

    if (canTransfer) {
      try {
        const offscreen = canvas.transferControlToOffscreen();
        transferredCanvases.add(canvas);
        worker = new Worker(new URL('./testPlayWorker.ts', import.meta.url), { type: 'module' });
        workerRef.current = worker;

        worker.onerror = () => {
          fallbackFromWorker();
        };
        worker.onmessageerror = () => {
          fallbackFromWorker();
        };
        // Watchdog: if the OffscreenCanvas WebGL2 Worker stalls on mobile GPUs, fall back to main thread.
        workerInitTimer = window.setTimeout(() => {
          fallbackFromWorker();
        }, 5000);

        worker.onmessage = (ev: MessageEvent<TestPlayWorkerOutMsg>) => {
          if (!alive) return;
          const msg = ev.data;
          if (msg.type === 'ready') {
            clearWorkerInitTimer();
            rendererReady = true;
            tryStartPlayback();
          } else if (msg.type === 'hitSound') {
            if (settingsRef.current.hitSound && !settingsRef.current.autoPlay) {
              KeySound.shared.playNow();
            }
          } else if (msg.type === 'finished') {
            setFinished(msg.summary);
          } else if (msg.type === 'perf') {
            const profiler = profilerRef.current;
            if (profiler && runningRef.current) {
              const nowMs = performance.now();
              profiler.onFrame(
                nowMs,
                msg.dt,
                msg.js,
                debugActiveTouchesRef.current,
                debugLastTouchMsRef.current,
                msg.sample
              );
              if (hudPreRef.current && nowMs - workerHudLastMs >= 250) {
                workerHudLastMs = nowMs;
                hudPreRef.current.textContent =
                  '[Worker WebGL2]\n' +
                  profiler.formatCompactHud(debugActiveTouchesRef.current, debugFlagsRef.current);
              }
            }
          } else if (msg.type === 'initError') {
            fallbackFromWorker();
          }
        };

        const atlasUrl = new URL('./skins/slide-skin.webp', window.location.href).href;
        const bgUrl = launch.bgUrl ? new URL(launch.bgUrl, window.location.href).href : null;
        const initMsg: TestPlayWorkerInMsg = {
          type: 'init',
          canvas: offscreen,
          raw: launch.playable.raw,
          skipBeforeMs: launch.skipBeforeMs,
          settings: {
            speedN: settingsRef.current.speedN,
            judgeLevel: settingsRef.current.judgeLevel,
            hitSound: settingsRef.current.hitSound,
            autoPlay: settingsRef.current.autoPlay,
          },
          bgDim: launch.bgDim,
          touchEffect: launch.touchEffect,
          cssW: vp.cssW,
          cssH: vp.cssH,
          dpr: vp.dpr,
          atlasUrl,
          bgUrl,
          debugPerf: debugEnabled,
        };
        worker.postMessage(initMsg, [offscreen]);
      } catch {
        clearWorkerInitTimer();
        worker?.terminate();
        worker = null;
        workerRef.current = null;
        startFallback();
      }
    } else {
      startFallback();
    }

    let orientRaf = 0;
    const syncResize = () => {
      const next = getViewport();
      setCompactPause(next.cssH <= 500 && next.cssW > next.cssH);
      workerRef.current?.postMessage({
        type: 'resize',
        cssW: next.cssW,
        cssH: next.cssH,
        dpr: next.dpr,
      } satisfies TestPlayWorkerInMsg);
      requestFallbackFrameRef.current?.();
    };
    const onOrientationChange = () => {
      syncResize();
      if (orientRaf !== 0) cancelAnimationFrame(orientRaf);
      orientRaf = requestAnimationFrame(() => {
        orientRaf = 0;
        syncResize();
      });
    };
    const ro = new ResizeObserver(syncResize);
    ro.observe(canvas);
    window.addEventListener('resize', syncResize);
    window.addEventListener('orientationchange', onOrientationChange);
    const screenOrient = typeof screen !== 'undefined' ? screen.orientation : undefined;
    screenOrient?.addEventListener?.('change', onOrientationChange);

    const audio = launch.audio;
    const onClockRebase = () => {
      if (!alive || !runningRef.current) return;
      if (workerRef.current) {
        syncWorkerClock(true);
      }
      scheduleAutoPlayKeySounds();
      requestFallbackFrameRef.current?.();
    };
    if (audio) {
      audio.onClockRebase = onClockRebase;
    }

    // Prewarm AudioContext + SongPCM buffer in parallel with Worker/WebGL2 initialization,
    // then start BGM and chart clock together once both are ready.
    const audioPrewarm = audio ? audio.prewarmForStart(350) : Promise.resolve();
    void audioPrewarm
      .catch(() => {})
      .finally(() => {
        if (!alive) return;
        audioReady = true;
        tryStartPlayback();
      });

    const onVisibility = () => {
      if (document.hidden && runningRef.current) {
        pauseGame();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      alive = false;
      clearWorkerInitTimer();
      window.clearInterval(clockTimer);
      if (orientRaf !== 0) cancelAnimationFrame(orientRaf);
      ro.disconnect();
      window.removeEventListener('resize', syncResize);
      window.removeEventListener('orientationchange', onOrientationChange);
      screenOrient?.removeEventListener?.('change', onOrientationChange);
      document.removeEventListener('visibilitychange', onVisibility);
      runningRef.current = false;
      if (audio && audio.onClockRebase === onClockRebase) {
        audio.onClockRebase = null;
      }
      launch.audio?.halt();
      KeySound.shared.cancelScheduled();

      if (workerRef.current) {
        try {
          workerRef.current.postMessage({ type: 'dispose' } satisfies TestPlayWorkerInMsg);
        } catch {
          // ignore
        }
        workerRef.current.terminate();
        workerRef.current = null;
      }
      if (fallbackRafRef.current !== 0) {
        cancelAnimationFrame(fallbackRafRef.current);
        fallbackRafRef.current = 0;
      }
      requestFallbackFrameRef.current = null;
      fallbackSessionRef.current?.dispose();
      fallbackSessionRef.current = null;
    };
  }, [launch, forceFallback, debugEnabled, debugForceWorker, beginAt, getChartSec, pauseGame, scheduleAutoPlayKeySounds, syncWorkerClock]);

  // Pure passive PointerEvents (zero non-passive touchstart/touchmove listeners to avoid Safari UIProcess sync stalls).
  // Attached to containerRef (clamping x to [0, canvasWidth]) so taps in phone notch/safe-area margins are never dropped.
  // In ?debug=1 mode, also supports switching input modes & profiling handler/Safari input lag.
  const activeInputMode: TestPlayInputMode = debugEnabled ? debugFlags.inputMode : 'pointer';
  useEffect(() => {
    const target: HTMLElement | null =
      activeInputMode === 'canvas-only'
        ? canvasRef.current
        : containerRef.current ?? canvasRef.current;
    if (!target) return;

    const activeIds = new Set<number>();
    const pendingMoves = new Map<number, { id: number; x: number; y: number; width: number; nowMs: number }>();
    let moveFlushRaf = 0;

    const clampCoord = (v: number, max: number): number => (v < 0 ? 0 : v > max ? max : v);

    const isPauseHit = (x: number, y: number, h: number): boolean => {
      const u = h / SlidePlane.planeHeight;
      return x >= 0 && x <= 120 * u && y >= 0 && y <= 112 * u;
    };

    const isIgnoredTarget = (evTarget: EventTarget | null): boolean =>
      evTarget instanceof Element && evTarget.closest('button, input, label, [data-tp-debug]') !== null;

    const flushPendingMoves = () => {
      moveFlushRaf = 0;
      if (pendingMoves.size === 0) return;
      const worker = workerRef.current;
      if (worker) {
        const moves = Array.from(pendingMoves.values());
        pendingMoves.clear();
        worker.postMessage({ type: 'pointerBatch', moves } satisfies TestPlayWorkerInMsg);
      } else {
        const wall = nowHostSec();
        const fb = fallbackSessionRef.current;
        for (const m of pendingMoves.values()) {
          fb?.handlePointer(1, m.id, m.x, m.y, m.width, m.nowMs, wall);
        }
        pendingMoves.clear();
      }
    };

    const dispatchImmediate = (phase: 0 | 2, id: number, x: number, y: number, width: number) => {
      const auto = settingsRef.current.autoPlay;
      if (auto && !launch.touchEffect) return;
      const wall = nowHostSec();
      const moveMap = activeInputMode === 'no-move-raf' ? queuedMovesForTickRef.current : pendingMoves;
      // Preserve any queued move right before pointerup so fast flicks/wipes are not lost on 60Hz screens
      if (phase === 2) {
        const queued = moveMap.get(id);
        if (queued) {
          moveMap.delete(id);
          if (workerRef.current) {
            workerRef.current.postMessage({
              type: 'pointer',
              phase: 1,
              id: queued.id,
              x: queued.x,
              y: queued.y,
              width: queued.width,
              nowMs: queued.nowMs,
            } satisfies TestPlayWorkerInMsg);
          } else {
            fallbackSessionRef.current?.handlePointer(1, queued.id, queued.x, queued.y, queued.width, queued.nowMs, wall);
          }
        }
      } else {
        moveMap.delete(id);
      }
      const nowMs = auto ? 0 : getChartSec(wall) * 1000;
      if (workerRef.current) {
        workerRef.current.postMessage({
          type: 'pointer',
          phase,
          id,
          x,
          y,
          width,
          nowMs,
        } satisfies TestPlayWorkerInMsg);
      } else {
        fallbackSessionRef.current?.handlePointer(phase, id, x, y, width, nowMs, wall);
      }
    };

    const handleDownPoint = (id: number, clientX: number, clientY: number, evTimeStamp: number, evTarget: EventTarget | null) => {
      if (isIgnoredTarget(evTarget)) return;
      const profiler = profilerRef.current;
      const t0 = profiler ? performance.now() : 0;
      if (profiler) {
        debugLastTouchMsRef.current = t0;
      }
      if (loadingRef.current) {
        if (!(debugEnabled && debugFlagsRef.current.noAudioOnTouch)) {
          launch.audio?.nudgeFromUserGesture();
        }
        return;
      }
      if (finishedRef.current) return;
      const rect = canvasRectRef.current;
      const rawX = clientX - rect.left;
      const rawY = clientY - rect.top;
      if (pausedRef.current) {
        if (pauseMenuHiddenRef.current && isPauseHit(rawX, rawY, rect.height)) {
          showPauseMenu();
        }
        return;
      }
      if (isPauseHit(rawX, rawY, rect.height)) {
        pauseGame();
        return;
      }
      activeIds.add(id);
      debugActiveTouchesRef.current = activeIds.size;
      if (debugEnabled && debugFlagsRef.current.skipPointerJs) {
        if (profiler) {
          profiler.onPointerEvent('down', performance.now() - t0, t0 - evTimeStamp, t0);
        }
        return;
      }
      if (!(debugEnabled && debugFlagsRef.current.noAudioOnTouch)) {
        launch.audio?.nudgeFromUserGesture();
      }
      const x = clampCoord(rawX, rect.width);
      const y = clampCoord(rawY, rect.height);
      dispatchImmediate(0, id, x, y, rect.width);
      if (profiler) {
        profiler.onPointerEvent('down', performance.now() - t0, t0 - evTimeStamp, t0);
      }
    };

    const handleMovePoint = (id: number, clientX: number, clientY: number, evTimeStamp: number) => {
      if (pausedRef.current || !activeIds.has(id)) return;
      const profiler = profilerRef.current;
      const t0 = profiler ? performance.now() : 0;
      if (profiler) {
        debugLastTouchMsRef.current = t0;
      }
      if (debugEnabled && debugFlagsRef.current.skipPointerJs) {
        if (profiler) {
          profiler.onPointerEvent('move', performance.now() - t0, t0 - evTimeStamp, t0);
        }
        return;
      }
      const auto = settingsRef.current.autoPlay;
      if (auto && !launch.touchEffect) return;
      const rect = canvasRectRef.current;
      const nowMs = auto ? 0 : getChartSec(nowHostSec()) * 1000;
      const item = {
        id,
        x: clampCoord(clientX - rect.left, rect.width),
        y: clampCoord(clientY - rect.top, rect.height),
        width: rect.width,
        nowMs,
      };
      if (activeInputMode === 'no-move-raf') {
        queuedMovesForTickRef.current.set(id, item);
      } else {
        pendingMoves.set(id, item);
        if (moveFlushRaf === 0) {
          moveFlushRaf = requestAnimationFrame(flushPendingMoves);
        }
      }
      if (profiler) {
        profiler.onPointerEvent('move', performance.now() - t0, t0 - evTimeStamp, t0);
      }
    };

    const handleEndPoint = (id: number, clientX: number, clientY: number, evTimeStamp: number) => {
      if (!activeIds.delete(id)) return;
      debugActiveTouchesRef.current = activeIds.size;
      const profiler = profilerRef.current;
      const t0 = profiler ? performance.now() : 0;
      if (profiler) {
        debugLastTouchMsRef.current = t0;
      }
      if (debugEnabled && debugFlagsRef.current.skipPointerJs) {
        if (profiler) {
          profiler.onPointerEvent('up', performance.now() - t0, t0 - evTimeStamp, t0);
        }
        return;
      }
      const rect = canvasRectRef.current;
      dispatchImmediate(
        2,
        id,
        clampCoord(clientX - rect.left, rect.width),
        clampCoord(clientY - rect.top, rect.height),
        rect.width
      );
      if (profiler) {
        profiler.onPointerEvent('up', performance.now() - t0, t0 - evTimeStamp, t0);
      }
    };

    if (activeInputMode === 'touch-pd') {
      const onTouchStart = (e: TouchEvent) => {
        if (isIgnoredTarget(e.target)) return;
        if (e.cancelable) e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          handleDownPoint(t.identifier, t.clientX, t.clientY, e.timeStamp, e.target);
        }
      };
      const onTouchMove = (e: TouchEvent) => {
        if (isIgnoredTarget(e.target)) return;
        if (e.cancelable) e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          handleMovePoint(t.identifier, t.clientX, t.clientY, e.timeStamp);
        }
      };
      const onTouchEnd = (e: TouchEvent) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          handleEndPoint(t.identifier, t.clientX, t.clientY, e.timeStamp);
        }
      };
      target.addEventListener('touchstart', onTouchStart, { passive: false });
      target.addEventListener('touchmove', onTouchMove, { passive: false });
      target.addEventListener('touchend', onTouchEnd, { passive: true });
      target.addEventListener('touchcancel', onTouchEnd, { passive: true });
      return () => {
        if (moveFlushRaf !== 0) {
          cancelAnimationFrame(moveFlushRaf);
          moveFlushRaf = 0;
        }
        pendingMoves.clear();
        queuedMovesForTickRef.current.clear();
        activeIds.clear();
        debugActiveTouchesRef.current = 0;
        target.removeEventListener('touchstart', onTouchStart);
        target.removeEventListener('touchmove', onTouchMove);
        target.removeEventListener('touchend', onTouchEnd);
        target.removeEventListener('touchcancel', onTouchEnd);
      };
    }

    const onPointerDown = (e: PointerEvent) => {
      if (activeInputMode === 'canvas-only' && !isIgnoredTarget(e.target)) {
        try {
          target.setPointerCapture(e.pointerId);
        } catch {
          // ignore capture failure
        }
      }
      handleDownPoint(e.pointerId, e.clientX, e.clientY, e.timeStamp, e.target);
    };

    const onPointerMove = (e: PointerEvent) => {
      handleMovePoint(e.pointerId, e.clientX, e.clientY, e.timeStamp);
    };

    const onPointerEnd = (e: PointerEvent) => {
      handleEndPoint(e.pointerId, e.clientX, e.clientY, e.timeStamp);
    };

    if (activeInputMode === 'canvas-only') {
      target.addEventListener('pointerdown', onPointerDown, { passive: true });
      target.addEventListener('pointermove', onPointerMove, { passive: true });
      target.addEventListener('pointerup', onPointerEnd, { passive: true });
      target.addEventListener('pointercancel', onPointerEnd, { passive: true });
      return () => {
        if (moveFlushRaf !== 0) {
          cancelAnimationFrame(moveFlushRaf);
          moveFlushRaf = 0;
        }
        pendingMoves.clear();
        queuedMovesForTickRef.current.clear();
        activeIds.clear();
        debugActiveTouchesRef.current = 0;
        target.removeEventListener('pointerdown', onPointerDown);
        target.removeEventListener('pointermove', onPointerMove);
        target.removeEventListener('pointerup', onPointerEnd);
        target.removeEventListener('pointercancel', onPointerEnd);
      };
    }

    target.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onPointerEnd, { passive: true });

    return () => {
      if (moveFlushRaf !== 0) {
        cancelAnimationFrame(moveFlushRaf);
        moveFlushRaf = 0;
      }
      pendingMoves.clear();
      queuedMovesForTickRef.current.clear();
      activeIds.clear();
      debugActiveTouchesRef.current = 0;
      target.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };
  }, [activeInputMode, debugEnabled, getChartSec, launch.audio, launch.touchEffect, pauseGame, showPauseMenu]);

  const screenNode = (
    <div
      ref={containerRef}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        boxSizing: 'border-box',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
        paddingBottom: 0,
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        backgroundColor: '#000000',
        touchAction: 'none',
        overscrollBehavior: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        overflow: 'hidden',
        contain: debugEnabled && debugFlags.noContainStrict ? undefined : 'strict',
      }}
    >
      <canvas
        key={`${launch.id}-${forceFallback ? 'fb' : debugForceWorker ? 'wk' : 'w'}`}
        ref={canvasRef}
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          touchAction: 'none',
          outline: 'none',
        }}
      />

      {/* Finish Result Banner */}
      {finished && !paused && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 105,
            boxSizing: 'border-box',
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            paddingTop: 'max(20px, env(safe-area-inset-top, 0px))',
            paddingRight: 'max(20px, env(safe-area-inset-right, 0px))',
            paddingBottom: 'max(20px, env(safe-area-inset-bottom, 0px))',
            paddingLeft: 'max(20px, env(safe-area-inset-left, 0px))',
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
      {paused && !pauseMenuHidden && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 110,
            boxSizing: 'border-box',
            backgroundColor: 'rgba(0, 0, 0, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            paddingTop: compactPause ? 'max(8px, env(safe-area-inset-top, 0px))' : 'max(16px, env(safe-area-inset-top, 0px))',
            paddingRight: compactPause ? 'max(12px, env(safe-area-inset-right, 0px))' : 'max(16px, env(safe-area-inset-right, 0px))',
            paddingBottom: compactPause ? 'max(8px, env(safe-area-inset-bottom, 0px))' : 'max(16px, env(safe-area-inset-bottom, 0px))',
            paddingLeft: compactPause ? 'max(12px, env(safe-area-inset-left, 0px))' : 'max(16px, env(safe-area-inset-left, 0px))',
            overflow: compactPause ? 'hidden' : 'auto',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: compactPause ? 720 : 460,
              backgroundColor: '#212124',
              borderRadius: compactPause ? 16 : 20,
              padding: compactPause ? '12px 16px' : 24,
              color: '#ffffff',
              fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
              display: 'flex',
              flexDirection: 'column',
              gap: compactPause ? 10 : 16,
              boxSizing: 'border-box',
            }}
          >
            {compactPause ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ fontSize: 18, fontWeight: 700 }}>PAUSE</div>
                <button
                  type="button"
                  onClick={hidePauseMenu}
                  style={{
                    height: 30,
                    padding: '0 12px',
                    borderRadius: 8,
                    border: '1.5px solid rgba(255,255,255,0.35)',
                    background: 'rgba(255,255,255,0.08)',
                    color: '#ffffff',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  ウィンドウを非表示
                </button>
              </div>
            ) : (
              <div style={{ fontSize: 24, fontWeight: 700, textAlign: 'center' }}>PAUSE</div>
            )}

            <div
              style={
                compactPause
                  ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'start' }
                  : { display: 'flex', flexDirection: 'column', gap: 16 }
              }
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: compactPause ? 10 : 16 }}>
                <div
                  style={
                    compactPause
                      ? { display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }
                      : { display: 'flex', flexDirection: 'column', gap: 16 }
                  }
                >
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: compactPause ? 14 : 17, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.hitSound}
                      onChange={(e) => updateSetting('hitSound', e.target.checked)}
                      style={{ width: compactPause ? 18 : 22, height: compactPause ? 18 : 22, accentColor: SwiftColors.panelBlue }}
                    />
                    <span>ヒット音</span>
                  </label>

                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: compactPause ? 14 : 17, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.autoPlay}
                      onChange={(e) => updateSetting('autoPlay', e.target.checked)}
                      style={{ width: compactPause ? 18 : 22, height: compactPause ? 18 : 22, accentColor: SwiftColors.panelBlue }}
                    />
                    <span>オートプレイ</span>
                  </label>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: compactPause ? 4 : 6 }}>
                  <div style={{ fontSize: compactPause ? 13 : 15 }}>再生速度 (倍速)</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {PLAYBACK_RATES.map((rate) => {
                      const active = playbackRate === rate;
                      return (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => selectPlaybackRate(rate)}
                          style={{
                            flex: 1,
                            height: compactPause ? 30 : 36,
                            borderRadius: 8,
                            border: `1.5px solid ${active ? SwiftColors.panelBlue : 'rgba(255,255,255,0.3)'}`,
                            background: active ? 'rgba(0, 165, 224, 0.2)' : 'transparent',
                            color: active ? SwiftColors.panelBlue : '#ffffff',
                            fontSize: compactPause ? 13 : 15,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {rate}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: compactPause ? 4 : 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: compactPause ? 13 : 15 }}>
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

                <div style={{ display: 'flex', flexDirection: 'column', gap: compactPause ? 4 : 6 }}>
                  <div style={{ fontSize: compactPause ? 13 : 15 }}>描画解像度 (軽量化)</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {RENDER_SCALE_OPTIONS.map((opt) => {
                      const active = Math.abs(settings.renderScale - opt.value) < 0.01;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => updateSetting('renderScale', opt.value)}
                          style={{
                            flex: 1,
                            height: compactPause ? 30 : 34,
                            borderRadius: 8,
                            border: `1.5px solid ${active ? SwiftColors.panelBlue : 'rgba(255,255,255,0.3)'}`,
                            background: active ? 'rgba(0, 165, 224, 0.2)' : 'transparent',
                            color: active ? SwiftColors.panelBlue : '#ffffff',
                            fontSize: compactPause ? 12 : 14,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: compactPause ? 10 : 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: compactPause ? 4 : 6 }}>
                  <div style={{ fontSize: compactPause ? 13 : 15 }}>判定レベル</div>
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
                            height: compactPause ? 30 : 36,
                            borderRadius: 8,
                            border: `1.5px solid ${active ? SwiftColors.panelBlue : 'rgba(255,255,255,0.3)'}`,
                            background: active ? 'rgba(0, 165, 224, 0.2)' : 'transparent',
                            color: active ? SwiftColors.panelBlue : '#ffffff',
                            fontSize: compactPause ? 13 : 15,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {lv}
                        </button>
                      );
                    })}
                  </div>
                  {!compactPause && (
                    <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)' }}>
                      0 = ゆるい (×0.78) 〜 2 = 標準 〜 4 = きびしい (×1.20)
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: compactPause ? 4 : 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: compactPause ? 13 : 15 }}>
                    <span>オフセット (ms)</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="number"
                        min={-300}
                        max={300}
                        step={1}
                        value={settings.offsetMs}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) {
                            updateSetting('offsetMs', Math.min(Math.max(Math.round(v), -300), 300));
                          }
                        }}
                        style={{
                          width: compactPause ? 66 : 78,
                          height: compactPause ? 26 : 30,
                          borderRadius: 6,
                          border: '1px solid rgba(255,255,255,0.3)',
                          background: 'rgba(255,255,255,0.08)',
                          color: SwiftColors.panelBlue,
                          fontFamily: 'ui-monospace, Menlo, monospace',
                          fontSize: compactPause ? 13 : 15,
                          fontWeight: 600,
                          textAlign: 'right',
                          padding: '0 6px',
                        }}
                      />
                      <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)' }}>ms</span>
                    </div>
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
                  <div style={{ display: 'flex', gap: 6 }}>
                    {([-5, -1, 1, 5] as const).map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() =>
                          updateSetting('offsetMs', Math.min(Math.max(settings.offsetMs + delta, -300), 300))
                        }
                        style={{
                          flex: 1,
                          height: compactPause ? 28 : 32,
                          borderRadius: 7,
                          border: '1px solid rgba(255,255,255,0.3)',
                          background: 'rgba(255,255,255,0.08)',
                          color: '#ffffff',
                          fontFamily: 'ui-monospace, Menlo, monospace',
                          fontSize: compactPause ? 13 : 14,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {delta > 0 ? `+${delta}` : delta}
                      </button>
                    ))}
                  </div>
                  {!compactPause && (
                    <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)' }}>
                      ＋で音に対してノーツが早く、−で遅くなります (±300)
                    </div>
                  )}
                </div>
              </div>
            </div>

            {!compactPause && (
              <button
                type="button"
                onClick={hidePauseMenu}
                style={{
                  width: '100%',
                  height: 40,
                  borderRadius: 10,
                  border: '1.5px solid rgba(255,255,255,0.35)',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#ffffff',
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                ウィンドウを非表示
              </button>
            )}

            <div style={{ display: 'flex', gap: 10, marginTop: compactPause ? 0 : 2 }}>
              <button
                type="button"
                onClick={quitGame}
                style={{
                  flex: 1,
                  height: compactPause ? 38 : 44,
                  borderRadius: 10,
                  border: '1.5px solid #ff5c5c',
                  background: 'rgba(255, 92, 92, 0.14)',
                  color: '#ff7b7b',
                  fontSize: compactPause ? 14 : 15,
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
                  height: compactPause ? 38 : 44,
                  borderRadius: 10,
                  border: 'none',
                  background: SwiftColors.panelBlue,
                  color: '#000000',
                  fontSize: compactPause ? 14 : 15,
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
                  height: compactPause ? 38 : 44,
                  borderRadius: 10,
                  border: '1.5px solid rgba(255,255,255,0.4)',
                  background: 'rgba(255,255,255,0.1)',
                  color: '#ffffff',
                  fontSize: compactPause ? 14 : 15,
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

      {/* ?debug=1 Performance HUD & A/B Isolation Controls (never mounted in normal mode) */}
      {debugEnabled && !loading && (
        <div
          data-tp-debug="1"
          style={{
            position: 'fixed',
            top: 'max(42px, calc(env(safe-area-inset-top, 0px) + 34px))',
            right: 'max(8px, env(safe-area-inset-right, 0px))',
            zIndex: 130,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: 6,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            color: '#e5f7ff',
            pointerEvents: 'none',
          }}
        >
          <pre
            ref={hudPreRef}
            style={{
              margin: 0,
              padding: '6px 10px',
              borderRadius: 8,
              backgroundColor: 'rgba(0, 0, 0, 0.78)',
              border: '1px solid rgba(0, 165, 224, 0.65)',
              fontSize: 12,
              lineHeight: 1.4,
              whiteSpace: 'pre',
              pointerEvents: 'none',
            }}
          >
            計測中… 画面を触ってみてください
          </pre>

          <div
            data-tp-debug="1"
            style={{
              display: 'flex',
              gap: 6,
              pointerEvents: 'auto',
            }}
          >
            <button
              type="button"
              data-tp-debug="1"
              onClick={() => {
                const profiler = profilerRef.current;
                if (profiler && (profiler.touchFrames > 0 || profiler.idleFrames > 15)) {
                  profiler.saveSnapshot(
                    debugForceWorker ? 'WorkerWebGL2' : 'MainWebGL2',
                    debugFlagsRef.current
                  );
                  setDebugSnapCount(profiler.snapshots.length);
                  profiler.reset();
                }
                setForceFallback(false);
                setDebugForceWorker((v) => !v);
              }}
              style={{
                height: 36,
                padding: '0 12px',
                borderRadius: 8,
                border: `1.5px solid ${debugForceWorker ? '#34d399' : 'rgba(255, 255, 255, 0.4)'}`,
                backgroundColor: debugForceWorker ? 'rgba(16, 185, 129, 0.35)' : 'rgba(0, 0, 0, 0.82)',
                color: debugForceWorker ? '#6ee7b7' : '#ffffff',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {debugForceWorker ? '★ Worker ON' : 'Worker OFF'}
            </button>
            <button
              type="button"
              data-tp-debug="1"
              onClick={() => setDebugPanelOpen((v) => !v)}
              style={{
                height: 36,
                padding: '0 12px',
                borderRadius: 8,
                border: '1.5px solid rgba(0, 165, 224, 0.85)',
                backgroundColor: debugPanelOpen ? 'rgba(0, 165, 224, 0.35)' : 'rgba(0, 0, 0, 0.82)',
                color: '#ffffff',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {debugPanelOpen ? '切替 ▲' : '切替 ▼'}
            </button>
            <button
              type="button"
              data-tp-debug="1"
              onClick={() => {
                const profiler = profilerRef.current;
                if (!profiler) return;
                const rect = canvasRectRef.current;
                const cap = settingsRef.current.renderScale > 0 ? settingsRef.current.renderScale : launch.renderDprCap;
                const dpr = Math.min(window.devicePixelRatio || 1, cap);
                const report = profiler.buildReport(debugFlagsRef.current, {
                  backend: workerRef.current ? 'worker-webgl2' : 'main-webgl2',
                  cssW: rect.width,
                  cssH: rect.height,
                  pixelW: canvasRef.current?.width ?? Math.round(rect.width * dpr),
                  pixelH: canvasRef.current?.height ?? Math.round(rect.height * dpr),
                  dpr,
                  autoPlay: settingsRef.current.autoPlay,
                  hitSound: settingsRef.current.hitSound,
                  touchEffect: launch.touchEffect,
                  renderScale: settingsRef.current.renderScale,
                });
                const summaryBadge = `コピー済(T:${profiler.touchFrames}f)`;
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard
                    .writeText(report)
                    .then(() => {
                      setDebugCopyMsg(summaryBadge);
                      window.setTimeout(() => setDebugCopyMsg(''), 2200);
                    })
                    .catch(() => {
                      setDebugModalReport(report);
                    });
                } else {
                  setDebugModalReport(report);
                }
              }}
              style={{
                height: 36,
                padding: '0 14px',
                borderRadius: 8,
                border: 'none',
                backgroundColor: SwiftColors.panelBlue,
                color: '#000000',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {debugCopyMsg || `結果をコピー${debugSnapCount > 0 ? `(${debugSnapCount}件)` : ''}`}
            </button>
          </div>

          {debugPanelOpen && (
            <div
              data-tp-debug="1"
              style={{
                width: 280,
                padding: 10,
                borderRadius: 10,
                backgroundColor: 'rgba(18, 18, 22, 0.94)',
                border: '1px solid rgba(0, 165, 224, 0.65)',
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
                fontSize: 12,
                color: '#ffffff',
                pointerEvents: 'auto',
              }}
            >
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.75)' }}>
                ボタンを押すと今の計測を自動保存して切替えます
              </div>
              {(
                [
                  ['① 通常 (今のまま)', DEFAULT_DEBUG_FLAGS],
                  ['② JSタッチ停止', { ...DEFAULT_DEBUG_FLAGS, skipPointerJs: true }],
                  ['③ 裏Editor解除', { ...DEFAULT_DEBUG_FLAGS, cleanBgListeners: true }],
                  ['④ touch+PD方式', { ...DEFAULT_DEBUG_FLAGS, inputMode: 'touch-pd' as TestPlayInputMode }],
                  ['⑤ 単一rAF方式', { ...DEFAULT_DEBUG_FLAGS, inputMode: 'no-move-raf' as TestPlayInputMode }],
                  ['⑥ WebGL描画OFF', { ...DEFAULT_DEBUG_FLAGS, noWebGLDraw: true }],
                ] as const
              ).map(([label, preset]) => {
                const isCur =
                  debugFlags.inputMode === preset.inputMode &&
                  debugFlags.skipPointerJs === preset.skipPointerJs &&
                  debugFlags.cleanBgListeners === preset.cleanBgListeners &&
                  debugFlags.noWebGLDraw === preset.noWebGLDraw;
                return (
                  <button
                    key={label}
                    type="button"
                    data-tp-debug="1"
                    onClick={() => {
                      const profiler = profilerRef.current;
                      if (profiler && (profiler.touchFrames > 0 || profiler.idleFrames > 15)) {
                        profiler.saveSnapshot(`Auto#${profiler.snapshots.length + 1}`, debugFlagsRef.current);
                        setDebugSnapCount(profiler.snapshots.length);
                        profiler.reset();
                      }
                      setDebugFlags(preset);
                      debugFlagsRef.current = preset;
                      setDebugCleanBgListeners(preset.cleanBgListeners);
                    }}
                    style={{
                      height: 36,
                      padding: '0 10px',
                      borderRadius: 8,
                      textAlign: 'left',
                      border: `1.5px solid ${isCur ? SwiftColors.panelBlue : 'rgba(255,255,255,0.28)'}`,
                      backgroundColor: isCur ? 'rgba(0,165,224,0.28)' : 'rgba(255,255,255,0.06)',
                      color: isCur ? SwiftColors.panelBlue : '#ffffff',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {isCur ? `● ${label}` : label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {debugEnabled && debugModalReport !== null && (
        <div
          data-tp-debug="1"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 140,
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            data-tp-debug="1"
            style={{
              width: '100%',
              maxWidth: 560,
              backgroundColor: '#1c1c20',
              borderRadius: 14,
              border: '1px solid rgba(255,255,255,0.28)',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              color: '#ffffff',
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 700 }}>
              デバッグ結果（全選択してコピーしてください）
            </div>
            <textarea
              readOnly
              value={debugModalReport}
              onFocus={(e) => e.currentTarget.select()}
              style={{
                width: '100%',
                height: 220,
                backgroundColor: '#0e0e11',
                color: '#d9f4ff',
                border: '1px solid rgba(255,255,255,0.25)',
                borderRadius: 8,
                padding: 8,
                fontFamily: 'ui-monospace, Menlo, monospace',
                fontSize: 11,
                userSelect: 'text',
                WebkitUserSelect: 'text',
              }}
            />
            <button
              type="button"
              data-tp-debug="1"
              onClick={() => setDebugModalReport(null)}
              style={{
                height: 36,
                borderRadius: 8,
                border: 'none',
                backgroundColor: SwiftColors.panelBlue,
                color: '#000000',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              閉じる
            </button>
          </div>
        </div>
      )}

      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 50,
            backgroundColor: '#000000',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 18,
            color: '#ffffff',
            fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
            fontSize: 22,
            fontWeight: 500,
            letterSpacing: '0.06em',
            pointerEvents: 'auto',
          }}
        >
          <div>loading…</div>
          {loadingSlow && (
            <button
              type="button"
              onClick={quitGame}
              style={{
                height: 38,
                padding: '0 20px',
                borderRadius: 10,
                border: '1px solid rgba(255, 255, 255, 0.35)',
                background: 'rgba(255, 255, 255, 0.1)',
                color: '#ffffff',
                fontSize: 14,
                fontWeight: 600,
                letterSpacing: 'normal',
                cursor: 'pointer',
              }}
            >
              エディタへ戻る
            </button>
          )}
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(screenNode, document.body) : screenNode;
};

export default TestPlayScreen;
