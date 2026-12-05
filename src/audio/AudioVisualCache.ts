// Manages precomputed waveform mipmaps and composite-key LRU cached spectrogram tiles (RG8 -> GPU ImageBitmap).
// Ported from Sources/Audio/AudioVisuals.swift with resilient Web Worker recovery, watchdogs,
// zero-copy chunked waveform computation, and main-thread spectrogram fallback.
import type { SongPCM } from './AudioEngine';
import {
  computeSpectrogramRG,
  renderRGToRGBA,
  spectrogramDisplayParamsKey,
  spectrogramOptionsKey,
  spectrogramOptionsLabel,
  type SpectrogramDisplayParams,
  type SpectrogramOptions,
  type SpectrogramRGResult,
} from './SpectrogramDSP';
import { computeWaveformMipmapAsync } from './WaveformDSP';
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

export interface AudioVisualCacheOptions {
  workerFactory?: () => Worker;
  startTimeoutMs?: number;
  computeTimeoutMs?: number;
}

const MAX_CACHED_SPECTROGRAMS = 3;
const DEFAULT_START_TIMEOUT_MS = 8000;
const DEFAULT_COMPUTE_TIMEOUT_MS = 45_000;
const MAX_WORKER_RETRIES = 1;
const RECOLOR_DEBOUNCE_MS = 60;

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
  private waveformSeq = 0;

  private readonly spectrograms = new Map<string, SpectrogramData>();
  private accessOrder: string[] = [];
  private spectrogramWanted = false;
  private activeOptions: SpectrogramOptions = { mode: 'standard', channel: 'mid', suppressFlutter: false };
  private activeDisplayParams: SpectrogramDisplayParams = { contrast: 1.0, strength: 0.7, threshold: 0.15 };

  private specJobSeq = 0;
  private inFlightSpecJobId: number | null = null;
  private inFlightSpecKey: string | null = null;
  private inFlightSpecOptions: SpectrogramOptions | null = null;
  private pendingSpecOptions: SpectrogramOptions | null = null;
  private workerRetryCount = 0;
  private workerDisabled = false;
  private fallbackSeq = 0;
  private fallbackRunning = false;
  private recolorSeq = 0;

  private readonly onReady: () => void;
  private readonly onStatus?: (msg: string) => void;
  private readonly workerFactory: () => Worker;
  private readonly startTimeoutMs: number;
  private readonly computeTimeoutMs: number;

  private specToastTimer: ReturnType<typeof setTimeout> | null = null;
  private specWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private recolorTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    onReady: () => void,
    onStatus?: (msg: string) => void,
    opts?: AudioVisualCacheOptions
  ) {
    this.onReady = onReady;
    this.onStatus = onStatus;
    this.workerFactory =
      opts?.workerFactory ??
      (() =>
        new Worker(new URL('./audioVisualWorker.ts', import.meta.url), {
          type: 'module',
        }));
    this.startTimeoutMs = opts?.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
    this.computeTimeoutMs = opts?.computeTimeoutMs ?? DEFAULT_COMPUTE_TIMEOUT_MS;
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
    this.waveformSeq += 1;
    this.workerRetryCount = 0;
    this.clearAllSpectrograms();

    if (this.worker) {
      try {
        const msg: AudioVisualWorkerInMessage = { type: 'clear' };
        this.worker.postMessage(msg);
      } catch {
        this.resetWorker();
      }
    }
  }

  ensureWaveform(need: boolean): void {
    if (!need) {
      const had = this.waveform !== null;
      this.waveform = null;
      this.waveformRequested = false;
      this.waveformSeq += 1;
      if (had) this.onReady();
      return;
    }
    if (!this.song || this.waveform || this.waveformRequested) return;
    this.waveformRequested = true;
    const seq = ++this.waveformSeq;
    const expectedSongId = this.songId;
    const song = this.song;

    // Run zero-copy chunked waveform computation asynchronously so it never copies 50MB PCM,
    // never blocks behind spectrogram FFTs, and never fails from iPad Safari Worker kills.
    setTimeout(() => {
      if (this.songId !== expectedSongId || this.waveformSeq !== seq) return;
      void computeWaveformMipmapAsync(
        song.left,
        song.right !== song.left ? song.right : null,
        song.frames,
        song.sampleRate,
        () => this.songId !== expectedSongId || this.waveformSeq !== seq
      )
        .then((res) => {
          if (this.songId !== expectedSongId || this.waveformSeq !== seq) return;
          this.waveformRequested = false;
          if (!res) return;
          this.waveform = res;
          this.onReady();
        })
        .catch(() => {
          if (this.songId !== expectedSongId || this.waveformSeq !== seq) return;
          this.waveformRequested = false;
          this.onStatus?.('波形の読み込みに失敗しました');
        });
    }, 0);
  }

  ensureSpectrogram(
    need: boolean,
    options: SpectrogramOptions,
    displayParams: SpectrogramDisplayParams
  ): void {
    this.spectrogramWanted = need;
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
      this.releaseInactiveTileImages(key);
      this.pendingSpecOptions = null;
      const wantedParamsKey = spectrogramDisplayParamsKey(options.mode, displayParams);
      const missingGpuTiles =
        typeof ImageData !== 'undefined' &&
        cached.tiles.length > 0 &&
        cached.tiles.some((t) => t.image === null);
      if (cached.renderedParamsKey !== wantedParamsKey || missingGpuTiles) {
        this.scheduleRecolorCachedEntry(key, cached, displayParams, missingGpuTiles);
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

    // If another spectrogram job is currently running, coalesce rapid option changes
    // so only the latest requested option runs next.
    if (this.inFlightSpecJobId !== null || this.fallbackRunning) {
      this.pendingSpecOptions = { ...options };
      return;
    }

    this.workerRetryCount = 0;
    this.dispatchSpectrogramJob(options);
  }

  dispose(): void {
    this.clearTimers();
    this.song = null;
    this.songId += 1;
    this.songSent = false;
    this.waveform = null;
    this.waveformRequested = false;
    this.waveformSeq += 1;
    this.spectrogramWanted = false;
    this.clearAllSpectrograms();
    this.resetWorker();
  }

  private clearAllSpectrograms(): void {
    this.inFlightSpecJobId = null;
    this.inFlightSpecKey = null;
    this.inFlightSpecOptions = null;
    this.pendingSpecOptions = null;
    this.fallbackSeq += 1;
    this.fallbackRunning = false;
    this.recolorSeq += 1;
    if (this.recolorTimer !== null) {
      clearTimeout(this.recolorTimer);
      this.recolorTimer = null;
    }
    for (const data of this.spectrograms.values()) {
      closeSpectrogramData(data);
    }
    this.spectrograms.clear();
    this.accessOrder = [];
  }

  /** Release GPU ImageBitmaps of non-active cached entries while keeping compact RG8 data in RAM */
  private releaseInactiveTileImages(activeKey: string): void {
    for (const [k, entry] of this.spectrograms.entries()) {
      if (k === activeKey) continue;
      for (const tile of entry.tiles) {
        if (tile.image !== null) {
          closeTileImage(tile);
        }
      }
    }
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
    if (!this.song || !this.spectrogramWanted) return;

    if (this.workerDisabled || typeof Worker === 'undefined') {
      this.runMainThreadSpectrogramFallback(options);
      return;
    }

    const key = spectrogramOptionsKey(options);
    const jobId = ++this.specJobSeq;
    this.inFlightSpecJobId = jobId;
    this.inFlightSpecKey = key;
    this.inFlightSpecOptions = { ...options };
    this.pendingSpecOptions = null;

    this.clearTimers();
    this.armToastTimer(jobId, options);

    try {
      const worker = this.ensureWorker();
      this.sendSongIfNeeded(worker);
      const msg: AudioVisualWorkerInMessage = {
        type: 'computeSpectrogram',
        songId: this.songId,
        jobId,
        options,
      };
      worker.postMessage(msg);
      this.armWatchdog(jobId, this.startTimeoutMs, 'timeout_start');
    } catch {
      this.handleWorkerFailure('dispatch_error');
    }
  }

  private armToastTimer(jobId: number, options: SpectrogramOptions): void {
    if (!this.onStatus) return;
    const expectedSongId = this.songId;
    const label = spectrogramOptionsLabel(options);
    this.specToastTimer = setTimeout(() => {
      this.specToastTimer = null;
      if (
        this.spectrogramWanted &&
        this.songId === expectedSongId &&
        (this.inFlightSpecJobId === jobId || this.fallbackRunning)
      ) {
        this.onStatus?.(`${label}を計算中...`);
      }
    }, 180);
  }

  private armWatchdog(jobId: number, timeoutMs: number, reason: string): void {
    this.clearWatchdog();
    const expectedSongId = this.songId;
    this.specWatchdogTimer = setTimeout(() => {
      this.specWatchdogTimer = null;
      if (this.songId !== expectedSongId || this.inFlightSpecJobId !== jobId) return;
      this.handleWorkerFailure(reason);
    }, timeoutMs);
  }

  private handleWorkerFailure(_reason: string): void {
    const failedOptions = this.pendingSpecOptions ?? this.inFlightSpecOptions ?? this.activeOptions;
    const shouldRecover = this.spectrogramWanted && this.song !== null;

    this.resetWorker();

    if (!shouldRecover) return;

    if (this.workerRetryCount < MAX_WORKER_RETRIES) {
      this.workerRetryCount += 1;
      this.dispatchSpectrogramJob(failedOptions);
      return;
    }

    // Worker repeatedly failed (e.g. iPad Safari memory pressure or stale SW chunk after deploy):
    // fall back to zero-copy main-thread computation so the spectrogram still loads reliably.
    this.workerDisabled = true;
    this.runMainThreadSpectrogramFallback(failedOptions);
  }

  private runMainThreadSpectrogramFallback(options: SpectrogramOptions): void {
    if (!this.song || !this.spectrogramWanted) return;
    const song = this.song;
    const expectedSongId = this.songId;
    const seq = ++this.fallbackSeq;
    const key = spectrogramOptionsKey(options);

    this.fallbackRunning = true;
    this.inFlightSpecKey = key;
    this.inFlightSpecOptions = { ...options };
    this.pendingSpecOptions = null;

    this.clearTimers();
    this.armToastTimer(0, options);

    setTimeout(() => {
      if (!this.spectrogramWanted || this.songId !== expectedSongId || this.fallbackSeq !== seq) {
        this.fallbackRunning = false;
        this.inFlightSpecKey = null;
        this.inFlightSpecOptions = null;
        return;
      }

      let res: SpectrogramRGResult | null = null;
      try {
        res = computeSpectrogramRG(song.left, song.right, song.frames, song.sampleRate, options);
      } catch {
        res = null;
      }

      this.fallbackRunning = false;
      this.inFlightSpecKey = null;
      this.inFlightSpecOptions = null;
      this.clearTimers();

      if (!this.spectrogramWanted || this.songId !== expectedSongId || this.fallbackSeq !== seq) {
        return;
      }

      if (!res) {
        this.onStatus?.('スペクトログラムの読み込みに失敗しました');
        this.maybeDispatchPending();
        return;
      }

      if (this.pendingSpecOptions !== null) {
        this.maybeDispatchPending();
        return;
      }

      void this.commitSpectrogramTiles(
        expectedSongId,
        options,
        res.duration,
        res.width,
        res.rowsPerSec,
        res.tiles.map((t) => ({
          t0: t.t0,
          t1: t.t1,
          width: t.width,
          height: t.rows,
          rg: t.rg,
          image: null,
        }))
      );
    }, 0);
  }

  private async commitSpectrogramTiles(
    expectedSongId: number,
    options: SpectrogramOptions,
    duration: number,
    width: number,
    rowsPerSec: number,
    tiles: SpectrogramTile[]
  ): Promise<void> {
    const key = spectrogramOptionsKey(options);
    const displayParams = this.activeDisplayParams;
    const paramsKey = spectrogramDisplayParamsKey(options.mode, displayParams);

    for (const tile of tiles) {
      if (!this.spectrogramWanted || this.songId !== expectedSongId) {
        for (const done of tiles) closeTileImage(done);
        return;
      }
      tile.image = await renderTileImage(tile, options.mode, displayParams);
    }

    if (!this.spectrogramWanted || this.songId !== expectedSongId) {
      for (const done of tiles) closeTileImage(done);
      return;
    }

    const old = this.spectrograms.get(key);
    if (old) closeSpectrogramData(old);

    this.spectrograms.set(key, {
      options: { ...options },
      duration,
      width,
      rowsPerSec,
      tiles,
      renderedParamsKey: paramsKey,
    });
    this.touchAccessOrder(key);
    this.releaseInactiveTileImages(key);
    this.onReady();
    this.maybeDispatchPending();
  }

  private scheduleRecolorCachedEntry(
    key: string,
    entry: SpectrogramData,
    params: SpectrogramDisplayParams,
    immediate: boolean
  ): void {
    if (this.recolorTimer !== null) {
      clearTimeout(this.recolorTimer);
      this.recolorTimer = null;
    }
    const paramsCopy = { ...params };
    if (immediate || typeof setTimeout !== 'function') {
      void this.recolorCachedEntry(key, entry, paramsCopy);
      return;
    }
    const expectedSongId = this.songId;
    // Coalesce rapid slider drags so Safari does not allocate/upload all tiles 60 times/sec
    this.recolorSeq += 1;
    this.recolorTimer = setTimeout(() => {
      this.recolorTimer = null;
      if (this.songId !== expectedSongId || this.spectrograms.get(key) !== entry) return;
      void this.recolorCachedEntry(key, entry, paramsCopy);
    }, RECOLOR_DEBOUNCE_MS);
  }

  private disposeTempImages(imgs: (ImageBitmap | HTMLCanvasElement | null)[]): void {
    for (const img of imgs) {
      if (isImageBitmap(img)) {
        try {
          img.close();
        } catch {
          // ignore
        }
      } else if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
        img.width = 0;
        img.height = 0;
      }
    }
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
        this.disposeTempImages(newImages);
        return;
      }
      newImages.push(await renderTileImage(tile, entry.options.mode, params));
    }

    if (this.songId !== expectedSongId || seq !== this.recolorSeq || this.spectrograms.get(key) !== entry) {
      this.disposeTempImages(newImages);
      return;
    }

    for (let i = 0; i < entry.tiles.length; i++) {
      closeTileImage(entry.tiles[i]);
      entry.tiles[i].image = newImages[i];
    }
    entry.renderedParamsKey = paramsKey;
    this.onReady();
  }

  private clearWatchdog(): void {
    if (this.specWatchdogTimer !== null) {
      clearTimeout(this.specWatchdogTimer);
      this.specWatchdogTimer = null;
    }
  }

  private clearTimers(): void {
    if (this.specToastTimer !== null) {
      clearTimeout(this.specToastTimer);
      this.specToastTimer = null;
    }
    if (this.recolorTimer !== null) {
      clearTimeout(this.recolorTimer);
      this.recolorTimer = null;
    }
    this.clearWatchdog();
  }

  private resetWorker(): void {
    this.clearTimers();
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.onmessageerror = null;
      try {
        this.worker.terminate();
      } catch {
        // Ignore terminate errors
      }
      this.worker = null;
    }
    this.songSent = false;
    this.inFlightSpecJobId = null;
    this.inFlightSpecKey = null;
    this.inFlightSpecOptions = null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = this.workerFactory();
    w.onmessage = (event: MessageEvent<AudioVisualWorkerOutMessage>) => {
      void this.handleWorkerMessage(event.data);
    };
    w.onerror = () => {
      this.handleWorkerFailure('worker_error');
    };
    w.onmessageerror = () => {
      this.handleWorkerFailure('worker_message_error');
    };
    this.worker = w;
    return w;
  }

  private sendSongIfNeeded(worker: Worker): void {
    if (this.songSent || !this.song) return;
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
    worker.postMessage(msg, transfer);
    this.songSent = true;
  }

  private async handleWorkerMessage(msg: AudioVisualWorkerOutMessage): Promise<void> {
    if (msg.songId !== this.songId) return;

    if (msg.type === 'started') {
      if (msg.jobId === this.inFlightSpecJobId) {
        this.armWatchdog(msg.jobId, this.computeTimeoutMs, 'timeout_compute');
      }
      return;
    }

    if (msg.type === 'error') {
      if (msg.kind === 'waveform') {
        this.waveformRequested = false;
      } else {
        if (msg.jobId !== undefined && msg.jobId !== this.inFlightSpecJobId) return;
        if (msg.message === 'song_not_loaded') {
          this.handleWorkerFailure('song_not_loaded');
          return;
        }
        this.inFlightSpecJobId = null;
        this.inFlightSpecKey = null;
        this.inFlightSpecOptions = null;
        this.clearTimers();
        this.handleWorkerFailure(msg.message || 'worker_compute_error');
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
      const isCurrentJob = msg.jobId === this.inFlightSpecJobId;
      if (isCurrentJob) {
        this.inFlightSpecJobId = null;
        this.inFlightSpecKey = null;
        this.inFlightSpecOptions = null;
        this.workerRetryCount = 0;
        this.clearTimers();
      }

      if (!this.spectrogramWanted) {
        return;
      }

      // If user already switched to a newer option, skip image decoding and run pending right away
      if (this.pendingSpecOptions !== null) {
        this.maybeDispatchPending();
        return;
      }

      const tiles: SpectrogramTile[] = msg.tiles.map((t: SpectrogramRGTileTransfer) => ({
        t0: t.t0,
        t1: t.t1,
        width: t.width,
        height: t.rows,
        rg: new Uint8Array(t.rg),
        image: null,
      }));

      await this.commitSpectrogramTiles(
        expectedSongId,
        msg.options,
        msg.duration,
        msg.width,
        msg.rowsPerSec,
        tiles
      );
    }
  }

  private maybeDispatchPending(): void {
    if (!this.pendingSpecOptions || !this.song || !this.spectrogramWanted) return;
    const next = this.pendingSpecOptions;
    this.pendingSpecOptions = null;
    const key = spectrogramOptionsKey(next);
    if (this.spectrograms.has(key)) {
      this.touchAccessOrder(key);
      this.onReady();
      return;
    }
    this.workerRetryCount = 0;
    this.dispatchSpectrogramJob(next);
  }
}
