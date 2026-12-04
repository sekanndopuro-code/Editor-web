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

export async function loadSkinAtlas(): Promise<LoadedSkinAtlas | null> {
  if (cachedAtlas) return cachedAtlas;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      const resp = await fetch('./skins/slide-skin.webp');
      if (!resp.ok) return null;
      const blob = await resp.blob();

      if (typeof createImageBitmap === 'function') {
        try {
          const bmp = await createImageBitmap(blob);
          cachedAtlas = { image: bmp, width: atlasMeta.width, height: atlasMeta.height, frames: FRAMES };
          return cachedAtlas;
        } catch {
          // Fallback to HTMLImageElement
        }
      }

      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Failed to decode slide-skin.webp'));
          el.src = url;
        });
        cachedAtlas = { image: img, width: atlasMeta.width, height: atlasMeta.height, frames: FRAMES };
        return cachedAtlas;
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      return null;
    } finally {
      loadingPromise = null;
    }
  })();

  return loadingPromise;
}
