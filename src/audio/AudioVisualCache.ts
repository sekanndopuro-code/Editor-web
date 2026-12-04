// Manages precomputed waveform mipmaps and composite-key LRU cached spectrogram tiles (RG8 -> GPU ImageBitmap).
// Ported from Sources/Audio/AudioVisuals.swift with Web Worker coalescing and ImageBitmap memory cleanup.
import type { SongPCM } from './AudioEngine';
import {
  renderRGToRGBA,
  spectrogramDisplayParamsKey,
  spectrogramOptionsKey,
  spectrogramOptionsLabel,
  type SpectrogramDisplayParams,
  type SpectrogramOptions,
} from './SpectrogramDSP';
import type {
  AudioVisualWorkerInMessage,
  AudioVisualWorkerOutMessage,
  SpectrogramRGTileTransfer,
} from './audioVisualWorker';

export interface WaveformLevel {
  rate: number;
  peaks: Uint8Array;
}

export interface WaveformData {
  duration: number;
  levels: WaveformLevel[];
}

export interface SpectrogramTile {
  t0: number;
  t1: number;
  width: number;
  height: number;
  rg: Uint8Array;
  image: ImageBitmap | HTMLCanvasElement | null;
}

export interface SpectrogramData {
  options: SpectrogramOptions;
  duration: number;
  width: number;
  rowsPerSec: number;
  tiles: SpectrogramTile[];
  renderedParamsKey: string;
}

const MAX_CACHED_SPECTROGRAMS = 3;

function isImageBitmap(img: ImageBitmap | HTMLCanvasElement | null): img is ImageBitmap {
  return img !== null && typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap;
}

function closeTileImage(tile: SpectrogramTile): void {
  const img = tile.image;
  tile.image = null;
  if (isImageBitmap(img)) {
    try {
      img.close();
    } catch {
      // Ignore already-closed bitmap
    }
  } else if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    img.width = 0;
    img.height = 0;
  }
}

function closeSpectrogramData(data: SpectrogramData | null): void {
  if (!data) return;
  for (const tile of data.tiles) {
    closeTileImage(tile);
  }
}

async function renderTileImage(
  tile: SpectrogramTile,
  mode: SpectrogramOptions['mode'],
  params: SpectrogramDisplayParams
): Promise<ImageBitmap | HTMLCanvasElement | null> {
  if (typeof ImageData === 'undefined') return null;
  const rgba = renderRGToRGBA(tile.rg, mode, params);
  const imgData = new ImageData(rgba as ImageDataArray, tile.width, tile.height);

  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(imgData);
    } catch {
      // Fallback to offscreen HTMLCanvasElement below
    }
  }

  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = tile.width;
  canvas.height = tile.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.putImageData(imgData, 0, 0);
  }
  return canvas;
}

export class AudioVisualCache {
  private worker: Worker | null = null;
  private song: SongPCM | null = null;
  private songId = 0;
  private songSent = false;

  waveform: WaveformData | null = null;
  private waveformRequested = false;

  private readonly spectrograms = new Map<string, SpectrogramData>();
  private accessOrder: string[] = [];
  private activeOptions: SpectrogramOptions = { mode: 'standard', channel: 'mid', suppressFlutter: false };
  private activeDisplayParams: SpectrogramDisplayParams = { contrast: 1.0, strength: 0.7, threshold: 0.15 };

  private specJobSeq = 0;
  private inFlightSpecJobId: number | null = null;
  private inFlightSpecKey: string | null = null;
  private pendingSpecOptions: SpectrogramOptions | null = null;
  private recolorSeq = 0;

  private readonly onReady: () => void;
  private readonly onStatus?: (msg: string) => void;
  private specToastTimer: number | null = null;

  constructor(onReady: () => void, onStatus?: (msg: string) => void) {
    this.onReady = onReady;
    this.onStatus = onStatus;
  }

  get spectrogram(): SpectrogramData | null {
    return this.spectrograms.get(spectrogramOptionsKey(this.activeOptions)) ?? null;
  }

  get cachedSpectrogramCount(): number {
    return this.spectrograms.size;
  }

  setSong(song: SongPCM | null): void {
    if (this.song === song) return;
    this.clearTimers();
    this.song = song;
    this.songId += 1;
    this.songSent = false;
    this.waveform = null;
    this.waveformRequested = false;
    this.clearAllSpectrograms();

    if (this.worker) {
      const msg: AudioVisualWorkerInMessage = { type: 'clear' };
      this.worker.postMessage(msg);
    }
  }

  ensureWaveform(need: boolean): void {
    if (!need) {
      const had = this.waveform !== null;
      this.waveform = null;
      this.waveformRequested = false;
      if (had) this.onReady();
      return;
    }
    if (!this.song || this.waveform || this.waveformRequested) return;
    this.waveformRequested = true;
    this.sendSongIfNeeded();
    const msg: AudioVisualWorkerInMessage = {
      type: 'computeWaveform',
      songId: this.songId,
    };
    this.ensureWorker().postMessage(msg);
  }

  ensureSpectrogram(
    need: boolean,
    options: SpectrogramOptions,
    displayParams: SpectrogramDisplayParams
  ): void {
    this.activeOptions = { ...options };
    this.activeDisplayParams = { ...displayParams };

    if (!need) {
      const had = this.spectrograms.size > 0;
      this.clearTimers();
      this.clearAllSpectrograms();
      if (had) this.onReady();
      return;
    }
    if (!this.song) return;

    const key = spectrogramOptionsKey(options);
    const cached = this.spectrograms.get(key);
    if (cached) {
      this.touchAccessOrder(key);
      this.pendingSpecOptions = null;
      const wantedParamsKey = spectrogramDisplayParamsKey(options.mode, displayParams);
      if (cached.renderedParamsKey !== wantedParamsKey) {
        void this.recolorCachedEntry(key, cached, displayParams);
      } else {
        this.onReady();
      }
      return;
    }

    // Already computing this exact key?
    if (this.inFlightSpecKey === key) {
      this.pendingSpecOptions = null;
      return;
    }

    // If another spectrogram job is currently running in the single-threaded worker,
    // coalesce rapid option changes so only the latest requested option runs next.
    if (this.inFlightSpecJobId !== null) {
      this.pendingSpecOptions = { ...options };
      return;
    }

    this.dispatchSpectrogramJob(options);
  }

  dispose(): void {
    this.clearTimers();
    this.song = null;
    this.songId += 1;
    this.songSent = false;
    this.waveform = null;
    this.waveformRequested = false;
    this.clearAllSpectrograms();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private clearAllSpectrograms(): void {
    this.inFlightSpecJobId = null;
    this.inFlightSpecKey = null;
    this.pendingSpecOptions = null;
    this.recolorSeq += 1;
    for (const data of this.spectrograms.values()) {
      closeSpectrogramData(data);
    }
    this.spectrograms.clear();
    this.accessOrder = [];
  }

  private touchAccessOrder(key: string): void {
    const idx = this.accessOrder.indexOf(key);
    if (idx >= 0) this.accessOrder.splice(idx, 1);
    this.accessOrder.push(key);
    const activeKey = spectrogramOptionsKey(this.activeOptions);
    while (this.spectrograms.size > MAX_CACHED_SPECTROGRAMS && this.accessOrder.length > 0) {
      const oldest = this.accessOrder.shift()!;
      if (oldest === activeKey) {
        this.accessOrder.push(oldest);
        break;
      }
      const evicted = this.spectrograms.get(oldest);
      if (evicted) {
        closeSpectrogramData(evicted);
        this.spectrograms.delete(oldest);
      }
    }
  }

  private dispatchSpectrogramJob(options: SpectrogramOptions): void {
    if (!this.song) return;
    const key = spectrogramOptionsKey(options);
    this.sendSongIfNeeded();

    const jobId = ++this.specJobSeq;
    this.inFlightSpecJobId = jobId;
    this.inFlightSpecKey = key;
    this.pendingSpecOptions = null;

    this.clearTimers();
    if (this.onStatus && typeof window !== 'undefined') {
      const expectedSongId = this.songId;
      const expectedJobId = jobId;
      const label = spectrogramOptionsLabel(options);
      this.specToastTimer = window.setTimeout(() => {
        this.specToastTimer = null;
        if (this.songId === expectedSongId && this.inFlightSpecJobId === expectedJobId) {
          this.onStatus?.(`${label}を計算中...`);
        }
      }, 180);
    }

    const msg: AudioVisualWorkerInMessage = {
      type: 'computeSpectrogram',
      songId: this.songId,
      jobId,
      options,
    };
    this.ensureWorker().postMessage(msg);
  }

  private async recolorCachedEntry(
    key: string,
    entry: SpectrogramData,
    params: SpectrogramDisplayParams
  ): Promise<void> {
    const seq = ++this.recolorSeq;
    const expectedSongId = this.songId;
    const paramsKey = spectrogramDisplayParamsKey(entry.options.mode, params);
    const newImages: (ImageBitmap | HTMLCanvasElement | null)[] = [];

    for (const tile of entry.tiles) {
      if (this.songId !== expectedSongId || seq !== this.recolorSeq) {
        for (const img of newImages) {
          if (isImageBitmap(img)) {
            try {
              img.close();
            } catch {
              // ignore
            }
          }
        }
        return;
      }
      newImages.push(await renderTileImage(tile, entry.options.mode, params));
    }

    if (this.songId !== expectedSongId || seq !== this.recolorSeq || this.spectrograms.get(key) !== entry) {
      for (const img of newImages) {
        if (isImageBitmap(img)) {
          try {
            img.close();
          } catch {
            // ignore
          }
        }
      }
      return;
    }

    for (let i = 0; i < entry.tiles.length; i++) {
      closeTileImage(entry.tiles[i]);
      entry.tiles[i].image = newImages[i];
    }
    entry.renderedParamsKey = paramsKey;
    this.onReady();
  }

  private clearTimers(): void {
    if (this.specToastTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.specToastTimer);
      this.specToastTimer = null;
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./audioVisualWorker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (event: MessageEvent<AudioVisualWorkerOutMessage>) => {
      void this.handleWorkerMessage(event.data);
    };
    w.onerror = () => {
      this.waveformRequested = false;
      this.inFlightSpecJobId = null;
      this.inFlightSpecKey = null;
      this.pendingSpecOptions = null;
      this.clearTimers();
    };
    this.worker = w;
    return w;
  }

  private sendSongIfNeeded(): void {
    if (this.songSent || !this.song) return;
    this.songSent = true;
    const song = this.song;
    const leftCopy = song.left.slice();
    const rightCopy = song.right !== song.left ? song.right.slice() : null;
    const msg: AudioVisualWorkerInMessage = {
      type: 'setSong',
      songId: this.songId,
      sampleRate: song.sampleRate,
      frames: song.frames,
      left: leftCopy.buffer,
      right: rightCopy ? rightCopy.buffer : null,
    };
    const transfer: Transferable[] = rightCopy ? [leftCopy.buffer, rightCopy.buffer] : [leftCopy.buffer];
    this.ensureWorker().postMessage(msg, transfer);
  }

  private async handleWorkerMessage(msg: AudioVisualWorkerOutMessage): Promise<void> {
    if (msg.songId !== this.songId) return;

    if (msg.type === 'error') {
      if (msg.kind === 'waveform') {
        this.waveformRequested = false;
      } else {
        this.inFlightSpecJobId = null;
        this.inFlightSpecKey = null;
        this.clearTimers();
        this.maybeDispatchPending();
      }
      return;
    }

    if (msg.type === 'waveform') {
      this.waveformRequested = false;
      this.waveform = {
        duration: msg.duration,
        levels: msg.levels.map((l) => ({
          rate: l.rate,
          peaks: new Uint8Array(l.peaks),
        })),
      };
      this.onReady();
      return;
    }

    if (msg.type === 'spectrogram') {
      const expectedSongId = msg.songId;
      const key = spectrogramOptionsKey(msg.options);
      const isCurrentJob = msg.jobId === this.inFlightSpecJobId;
      if (isCurrentJob) {
        this.inFlightSpecJobId = null;
        this.inFlightSpecKey = null;
        this.clearTimers();
      }

      // If user already switched to a newer option, skip image decoding and run pending right away
      if (this.pendingSpecOptions !== null) {
        this.maybeDispatchPending();
        return;
      }

      const displayParams = this.activeDisplayParams;
      const paramsKey = spectrogramDisplayParamsKey(msg.options.mode, displayParams);
      const tiles: SpectrogramTile[] = msg.tiles.map((t: SpectrogramRGTileTransfer) => ({
        t0: t.t0,
        t1: t.t1,
        width: t.width,
        height: t.rows,
        rg: new Uint8Array(t.rg),
        image: null,
      }));

      for (const tile of tiles) {
        if (this.songId !== expectedSongId) {
          for (const done of tiles) closeTileImage(done);
          return;
        }
        tile.image = await renderTileImage(tile, msg.options.mode, displayParams);
      }

      if (this.songId !== expectedSongId) {
        for (const done of tiles) closeTileImage(done);
        return;
      }

      const old = this.spectrograms.get(key);
      if (old) closeSpectrogramData(old);

      this.spectrograms.set(key, {
        options: { ...msg.options },
        duration: msg.duration,
        width: msg.width,
        rowsPerSec: msg.rowsPerSec,
        tiles,
        renderedParamsKey: paramsKey,
      });
      this.touchAccessOrder(key);
      this.onReady();
      this.maybeDispatchPending();
    }
  }

  private maybeDispatchPending(): void {
    if (!this.pendingSpecOptions || !this.song) return;
    const next = this.pendingSpecOptions;
    this.pendingSpecOptions = null;
    const key = spectrogramOptionsKey(next);
    if (this.spectrograms.has(key)) {
      this.touchAccessOrder(key);
      this.onReady();
      return;
    }
    this.dispatchSpectrogramJob(next);
  }
}
