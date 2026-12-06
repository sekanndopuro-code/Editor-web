// Dedicated Web Worker running WebGL2 TestPlay rendering + SlideEngine off the main thread
// via OffscreenCanvas so iPadOS Safari / Android touch events never stall the render loop.
import { SlideChart, type SlideRawChart } from './SlideCore';
import {
  SlidePlaySession,
  type SlideFinishSummary,
  type SlideSessionSettings,
} from './SlidePlaySession';
import atlasMeta from './skinAtlas.json';
import type { AtlasFrame } from './SlideSkinAtlas';
import type { FramePerfSample } from './TestPlayDebug';

export type TestPlayWorkerInMsg =
  | {
      type: 'init';
      canvas: OffscreenCanvas;
      raw: SlideRawChart;
      skipBeforeMs: number | null;
      settings: SlideSessionSettings;
      bgDim: number;
      touchEffect: boolean;
      cssW: number;
      cssH: number;
      dpr: number;
      atlasUrl: string;
      bgUrl: string | null;
      debugPerf?: boolean;
    }
  | {
      type: 'resize';
      cssW: number;
      cssH: number;
      dpr: number;
    }
  | {
      type: 'clock';
      running: boolean;
      /** Milliseconds from message send until anchorChartSec (avoids cross-thread timeOrigin drift on Android). */
      delayMs: number;
      anchorChartSec: number;
      rate: number;
    }
  | {
      type: 'settings';
      partial: Partial<SlideSessionSettings>;
    }
  | {
      type: 'pointer';
      phase: 0 | 1 | 2;
      id: number;
      x: number;
      y: number;
      width: number;
      nowMs: number;
    }
  | {
      type: 'pointerBatch';
      moves: { id: number; x: number; y: number; width: number; nowMs: number }[];
    }
  | {
      type: 'releaseTouches';
    }
  | {
      type: 'reset';
      skipBeforeMs: number | null;
    }
  | {
      type: 'dispose';
    };

export type TestPlayWorkerOutMsg =
  | { type: 'ready' }
  | { type: 'initError'; message: string }
  | { type: 'hitSound' }
  | { type: 'finished'; summary: SlideFinishSummary }
  | { type: 'perf'; dt: number; js: number; sample: FramePerfSample };

const ATLAS_FRAMES: Record<string, AtlasFrame> = Object.fromEntries(
  Object.entries(atlasMeta.frames).map(([k, [x, y, w, h]]) => [k, { x, y, w, h }])
);

let session: SlidePlaySession | null = null;
let rafId = 0;
let cssW = 1;
let cssH = 1;
let dpr = 1;
let running = false;
let anchorWorkerMs = 0;
let anchorChartSec = 0;
let playbackRate = 1.0;
let cachedAtlasBmp: ImageBitmap | null = null;
let cachedBgBmp: ImageBitmap | null = null;
let debugPerf = false;
let lastLoopPerfMs = 0;

function workerPost(msg: TestPlayWorkerOutMsg): void {
  (self as unknown as { postMessage(m: TestPlayWorkerOutMsg): void }).postMessage(msg);
}

function currentChartMs(): number {
  if (!running) return anchorChartSec * 1000;
  const elapsedSec = Math.max(0, (performance.now() - anchorWorkerMs) / 1000);
  return (anchorChartSec + elapsedSec * playbackRate) * 1000;
}

function renderOneFrame(sample?: FramePerfSample): number {
  const wallSec = performance.now() / 1000;
  if (!session) return wallSec;
  session.renderFrame(wallSec, currentChartMs(), running, cssW, cssH, dpr, sample);
  return wallSec;
}

function loop(): void {
  rafId = 0;
  if (!session) return;
  const t0 = debugPerf ? performance.now() : 0;
  const sample: FramePerfSample | undefined = debugPerf
    ? { engMs: 0, geoMs: 0, glMs: 0, fxCount: 0, solidVerts: 0, texVerts: 0 }
    : undefined;
  const wallSec = renderOneFrame(sample);
  if (debugPerf && running && sample) {
    const t1 = performance.now();
    const dt = lastLoopPerfMs > 0 ? t0 - lastLoopPerfMs : 0;
    lastLoopPerfMs = t0;
    if (dt > 0 && dt < 1000) {
      workerPost({ type: 'perf', dt, js: t1 - t0, sample });
    }
  }
  if (running && !session.isIdleAfterFinish(wallSec)) {
    rafId = requestAnimationFrame(loop);
  }
}

function requestFrame(): void {
  if (!session) return;
  if (rafId === 0) {
    rafId = requestAnimationFrame(loop);
  }
}

async function loadBitmap(url: string): Promise<ImageBitmap | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise.then(
      (val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      }
    );
  });
}

function cleanup(): void {
  if (rafId !== 0) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (session) {
    try {
      session.dispose();
    } catch {
      // ignore
    }
    session = null;
  }
  if (cachedBgBmp) {
    try {
      cachedBgBmp.close();
    } catch {
      // ignore
    }
    cachedBgBmp = null;
  }
  if (cachedAtlasBmp) {
    try {
      cachedAtlasBmp.close();
    } catch {
      // ignore
    }
    cachedAtlasBmp = null;
  }
}

self.onmessage = (ev: MessageEvent<TestPlayWorkerInMsg>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'init': {
      cleanup();
      cssW = Math.max(1, msg.cssW);
      cssH = Math.max(1, msg.cssH);
      dpr = Math.max(0.5, msg.dpr);
      debugPerf = Boolean(msg.debugPerf);
      lastLoopPerfMs = 0;
      try {
        const slide = SlideChart.create(msg.raw);
        if (!slide) {
          workerPost({ type: 'initError', message: 'Failed to build SlideChart' });
          return;
        }
        const s = new SlidePlaySession(
          msg.canvas,
          slide,
          msg.skipBeforeMs,
          msg.settings,
          msg.bgDim,
          msg.touchEffect
        );
        s.onHitSound = () => workerPost({ type: 'hitSound' });
        s.onFinished = (summary) => workerPost({ type: 'finished', summary });
        session = s;

        const atlasTask = withTimeout(loadBitmap(msg.atlasUrl), 4000, null).then((bmp) => {
          if (!bmp) return;
          if (session !== s) {
            bmp.close();
            return;
          }
          cachedAtlasBmp = bmp;
          s.atlas = {
            image: bmp,
            width: atlasMeta.width,
            height: atlasMeta.height,
            frames: ATLAS_FRAMES,
          };
        });

        const bgTask = msg.bgUrl
          ? withTimeout(loadBitmap(msg.bgUrl), 2500, null).then((bmp) => {
              if (!bmp) return;
              if (session !== s) {
                bmp.close();
                return;
              }
              cachedBgBmp = bmp;
              s.bgImage = bmp;
            })
          : Promise.resolve();

        void Promise.all([atlasTask, bgTask]).then(() => {
          if (session !== s) return;
          // Warm up the first WebGL2 frame (textures + shaders) before signaling ready
          renderOneFrame();
          workerPost({ type: 'ready' });
        });
      } catch (err) {
        workerPost({
          type: 'initError',
          message: err instanceof Error ? err.message : String(err),
        });
      }
      break;
    }

    case 'resize':
      cssW = Math.max(1, msg.cssW);
      cssH = Math.max(1, msg.cssH);
      dpr = Math.max(0.5, msg.dpr);
      requestFrame();
      break;

    case 'clock':
      running = msg.running;
      anchorWorkerMs = performance.now() + msg.delayMs;
      anchorChartSec = msg.anchorChartSec;
      playbackRate = Math.max(0.05, msg.rate);
      requestFrame();
      break;

    case 'settings':
      session?.updateSettings(msg.partial);
      requestFrame();
      break;

    case 'pointer':
      session?.handlePointer(
        msg.phase,
        msg.id,
        msg.x,
        msg.y,
        msg.width,
        msg.nowMs,
        performance.now() / 1000
      );
      if (rafId === 0) requestFrame();
      break;

    case 'pointerBatch': {
      const wallSec = performance.now() / 1000;
      const moves = msg.moves;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        session?.handlePointer(1, m.id, m.x, m.y, m.width, m.nowMs, wallSec);
      }
      if (rafId === 0) requestFrame();
      break;
    }

    case 'releaseTouches':
      session?.releaseTouches();
      requestFrame();
      break;

    case 'reset':
      session?.reset(msg.skipBeforeMs);
      requestFrame();
      break;

    case 'dispose':
      cleanup();
      break;
  }
};
