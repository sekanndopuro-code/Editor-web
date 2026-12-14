// Lazy-loaded single-request WebP sprite atlas for TestPlay skins.
import atlasMeta from './skinAtlas.json';

export interface AtlasFrame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface LoadedSkinAtlas {
  readonly image: ImageBitmap | HTMLImageElement;
  readonly width: number;
  readonly height: number;
  readonly frames: Readonly<Record<string, AtlasFrame>>;
}

const FRAMES: Record<string, AtlasFrame> = Object.fromEntries(
  Object.entries(atlasMeta.frames).map(([k, [x, y, w, h]]) => [k, { x, y, w, h }])
);

let cachedAtlas: LoadedSkinAtlas | null = null;
let loadingPromise: Promise<LoadedSkinAtlas | null> | null = null;

export function getSkinAtlasSync(): LoadedSkinAtlas | null {
  return cachedAtlas;
}

function withAtlasTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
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

export async function loadSkinAtlas(timeoutMs = 4000): Promise<LoadedSkinAtlas | null> {
  if (cachedAtlas) return cachedAtlas;
  if (loadingPromise) return loadingPromise;

  const task = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const abortTimer = controller
      ? setTimeout(() => {
          try {
            controller.abort();
          } catch {
            // ignore
          }
        }, timeoutMs)
      : null;
    try {
      const resp = await fetch('./skins/slide-skin.webp', controller ? { signal: controller.signal } : undefined);
      if (!resp.ok) return null;
      const blob = await resp.blob();

      if (typeof createImageBitmap === 'function') {
        try {
          const bmp = await withAtlasTimeout(createImageBitmap(blob), timeoutMs, null);
          if (bmp) {
            cachedAtlas = { image: bmp, width: atlasMeta.width, height: atlasMeta.height, frames: FRAMES };
            return cachedAtlas;
          }
        } catch {
          // Fallback to HTMLImageElement
        }
      }

      const url = URL.createObjectURL(blob);
      try {
        const img = await withAtlasTimeout<HTMLImageElement | null>(
          new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Failed to decode slide-skin.webp'));
            el.src = url;
          }),
          timeoutMs,
          null
        );
        if (!img) return null;
        cachedAtlas = { image: img, width: atlasMeta.width, height: atlasMeta.height, frames: FRAMES };
        return cachedAtlas;
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      return null;
    } finally {
      if (abortTimer !== null) clearTimeout(abortTimer);
      loadingPromise = null;
    }
  })();

  loadingPromise = withAtlasTimeout(task, timeoutMs + 250, null);
  return loadingPromise;
}
