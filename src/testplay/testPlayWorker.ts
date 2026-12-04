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
      anchorEpochMs: number;
      anchorChartSec: number;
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
  | { type: 'finished'; summary: SlideFinishSummary };

const ATLAS_FRAMES: Record<string, AtlasFrame> = Object.fromEntries(
  Object.entries(atlasMeta.frames).map(([k, [x, y, w, h]]) => [k, { x, y, w, h }])
);

let session: SlidePlaySession | null = null;
let rafId = 0;
let cssW = 1;
let cssH = 1;
let dpr = 1;
let running = false;
let anchorEpochMs = 0;
let anchorChartSec = 0;
let cachedAtlasBmp: ImageBitmap | null = null;
let cachedBgBmp: ImageBitmap | null = null;

function workerPost(msg: TestPlayWorkerOutMsg): void {
  (self as unknown as { postMessage(m: TestPlayWorkerOutMsg): void }).postMessage(msg);
}

function nowEpochMs(): number {
  return performance.timeOrigin + performance.now();
}

function currentChartMs(): number {
  if (!running) return anchorChartSec * 1000;
  const elapsedSec = Math.max(0, (nowEpochMs() - anchorEpochMs) / 1000);
  return (anchorChartSec + elapsedSec) * 1000;
}

function loop(): void {
  if (!session) return;
  rafId = requestAnimationFrame(loop);
  session.renderFrame(performance.now() / 1000, currentChartMs(), running, cssW, cssH, dpr);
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
        workerPost({ type: 'ready' });
        rafId = requestAnimationFrame(loop);

        void loadBitmap(msg.atlasUrl).then((bmp) => {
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

        if (msg.bgUrl) {
          void loadBitmap(msg.bgUrl).then((bmp) => {
            if (!bmp) return;
            if (session !== s) {
              bmp.close();
              return;
            }
            cachedBgBmp = bmp;
            s.bgImage = bmp;
          });
        }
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
      break;

    case 'clock':
      running = msg.running;
      anchorEpochMs = msg.anchorEpochMs;
      anchorChartSec = msg.anchorChartSec;
      break;

    case 'settings':
      session?.updateSettings(msg.partial);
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
      break;

    case 'releaseTouches':
      session?.releaseTouches();
      break;

    case 'reset':
      session?.reset(msg.skipBeforeMs);
      break;

    case 'dispose':
      cleanup();
      break;
  }
};
