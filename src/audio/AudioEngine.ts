// AudioController.swift (SongPCM) + PCMCache.swift note + EditorState.swift (GameAudio Web Audio API implementation)
import type {
  RubberBandWorkerInMessage,
  RubberBandWorkerOutMessage,
} from './rubberbandWorker';

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;
let audioNeedsFreshUnlock = false;
let sharedClockVerified = false;
let sharedClockBaseline = 0;
let idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;
// Keep AudioContext warm during active charting (pause -> edit -> play loops) so low-end
// Android Audio HALs (e.g. Galaxy A41) do not repeatedly tear down and reopen streams every 4s.
// Backgrounding still suspends immediately via suspendSharedAudioContextNow().
const IDLE_SUSPEND_MS = 120_000;

function isIOSOrSafariAudioHost(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1) return true;
  return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/i.test(ua);
}

export function cancelIdleAudioSuspend(): void {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
}

export function suspendSharedAudioContextNow(): void {
  cancelIdleAudioSuspend();
  const ctx = sharedAudioCtx;
  if (ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
    void ctx.suspend().catch(() => {
      // Ignore suspend errors on already-interrupted/closed contexts
    });
  }
}

export function scheduleIdleAudioSuspend(delayMs = IDLE_SUSPEND_MS): void {
  cancelIdleAudioSuspend();
  if (typeof setTimeout !== 'function') return;
  if (!sharedAudioCtx || sharedAudioCtx.state !== 'running') return;
  idleSuspendTimer = setTimeout(() => {
    idleSuspendTimer = null;
    suspendSharedAudioContextNow();
  }, delayMs);
}

function createAudioContextInstance(): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('このブラウザは Web Audio API に対応していません');
  }
  const ctx = new AudioCtx({ latencyHint: 'interactive' });
  sharedClockVerified = false;
  sharedClockBaseline = ctx.currentTime || 0;
  ctx.addEventListener?.('statechange', () => {
    const st = ctx.state as string;
    if (st === 'running') {
      audioUnlocked = true;
      audioNeedsFreshUnlock = false;
    } else {
      audioUnlocked = false;
      if (ctx === sharedAudioCtx) {
        sharedClockVerified = false;
        sharedClockBaseline = ctx.currentTime || 0;
      }
    }
  });
  return ctx;
}

/** Shared AudioContext aligned with AudioSessionSetup (interactive low-latency playback) */
export function getSharedAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = createAudioContextInstance();
    audioUnlocked = sharedAudioCtx.state === 'running';
  }
  return sharedAudioCtx;
}

/**
 * Returns true once `ctx` is running and its sample clock has actually advanced past its
 * creation/foreground baseline (proving CoreAudio render quanta are flowing on iPad Safari).
 */
export function isAudioContextClockReady(ctx: AudioContext): boolean {
  if (ctx !== sharedAudioCtx || ctx.state !== 'running') return false;
  if (sharedClockVerified) return true;
  if (ctx.currentTime > sharedClockBaseline + 0.002) {
    sharedClockVerified = true;
    return true;
  }
  return false;
}

/** Mark that the app returned from background and audio may need re-unlocking on iPad Safari */
export function markAudioContextNeedsUnlock(): void {
  audioNeedsFreshUnlock = true;
  sharedClockVerified = false;
  sharedClockBaseline = sharedAudioCtx ? sharedAudioCtx.currentTime || 0 : 0;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'running') {
    audioUnlocked = false;
  }
}

/**
 * Recreate the shared AudioContext when iOS/iPadOS Safari permanently wedges the previous
 * context in 'interrupted' / 'suspended' after backgrounding the browser.
 */
export function recreateSharedAudioContext(): AudioContext {
  const prev = sharedAudioCtx;
  sharedAudioCtx = createAudioContextInstance();
  audioUnlocked = sharedAudioCtx.state === 'running';
  audioNeedsFreshUnlock = true;
  sharedClockVerified = false;
  sharedClockBaseline = sharedAudioCtx.currentTime || 0;
  if (prev && prev !== sharedAudioCtx && prev.state !== 'closed') {
    void prev.close().catch(() => {
      // Ignore close errors on already-interrupted contexts
    });
  }
  return sharedAudioCtx;
}

/** Synchronously resume/unlock Web Audio inside user gesture handlers (required for iPad Safari) */
export function unlockAudioContext(): void {
  cancelIdleAudioSuspend();
  try {
    // iOS 17+ Safari: allow Web Audio playback even when hardware silent switch is on.
    const nav = typeof navigator !== 'undefined'
      ? (navigator as unknown as { audioSession?: { type?: string } })
      : null;
    if (nav?.audioSession && nav.audioSession.type !== 'playback') {
      try {
        nav.audioSession.type = 'playback';
      } catch {
        // Ignore unsupported audioSession mutation
      }
    }
    const ctx = getSharedAudioContext();
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            audioUnlocked = true;
            audioNeedsFreshUnlock = false;
          }
        })
        .catch(() => {
          // Ignore resume rejection outside user gesture
        });
    } else if (state === 'running') {
      audioUnlocked = true;
    }
    if (!audioUnlocked || audioNeedsFreshUnlock) {
      const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => {
        try {
          src.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };
      src.start(0);
      if (ctx.state === 'running') {
        audioUnlocked = true;
        audioNeedsFreshUnlock = false;
      }
    }
  } catch {
    // Ignore unlock errors when AudioContext cannot be initialized yet
  }
}

function isOggHeader(data: Uint8Array): boolean {
  // AudioController.swift :: SongPCM.decode "OggS"
  return (
    data.length >= 4 &&
    data[0] === 0x4f &&
    data[1] === 0x67 &&
    data[2] === 0x67 &&
    data[3] === 0x53
  );
}

class SongValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SongValidationError';
  }
}

/**
 * AudioController.swift :: SongPCM
 * PCMCache.swift: decode the full song once on open into Float32 PCM (left/right) and share it.
 */
export class SongPCM {
  /** AudioController.swift :: SongPCM.maxFrames (48kHz * 60 * 20 = 20 minutes) */
  static readonly maxFrames = 48_000 * 60 * 20;

  readonly sampleRate: number;
  readonly frames: number;
  left: Float32Array;
  right: Float32Array;
  readonly info: string;
  audioBuffer: AudioBuffer;
  private bufferCtx: AudioContext | null;

  get duration(): number {
    // AudioController.swift :: SongPCM.duration
    return this.frames / this.sampleRate;
  }

  constructor(
    left: Float32Array,
    right: Float32Array | null,
    frames: number,
    sampleRate: number,
    info: string,
    audioBuffer: AudioBuffer,
    bufferCtx: AudioContext | null = null
  ) {
    this.left = left;
    this.right = right ?? left; // AudioController.swift :: mono shares left without doubling memory
    this.frames = frames;
    this.sampleRate = sampleRate;
    this.info = info;
    this.audioBuffer = audioBuffer;
    this.bufferCtx = bufferCtx;
  }

  /**
   * Return an AudioBuffer compatible with `ctx`. Rebuilds from raw Float32 PCM in ~1-2ms
   * without re-decoding if the AudioContext was recreated after an iOS background interruption.
   */
  audioBufferFor(ctx: AudioContext): AudioBuffer {
    if (this.bufferCtx === ctx && this.audioBuffer) {
      return this.audioBuffer;
    }
    const channels = this.right === this.left ? 1 : 2;
    const buf = ctx.createBuffer(channels, this.frames, this.sampleRate);
    buf.getChannelData(0).set(this.left);
    if (channels > 1) {
      buf.getChannelData(1).set(this.right);
    }
    if (this.audioBuffer !== null) {
      this.left = buf.getChannelData(0);
      this.right = channels > 1 ? buf.getChannelData(1) : this.left;
    }
    this.audioBuffer = buf;
    this.bufferCtx = ctx;
    return buf;
  }

  /**
   * AudioController.swift :: SongPCM.decode(data:fileName:)
   * Tries native Web Audio decodeAudioData first; falls back to WASM Ogg Vorbis decoder (for iPad Safari).
   */
  static async decode(data: Uint8Array, fileName: string): Promise<SongPCM> {
    const t0 = performance.now();
    const ctx = getSharedAudioContext();
    const isOgg = isOggHeader(data) || fileName.toLowerCase().endsWith('.ogg');

    // Copy into an independent ArrayBuffer since decodeAudioData detaches its input buffer.
    let arrayCopy: ArrayBuffer | null = data.slice().buffer;
    let firstError: unknown = null;

    try {
      const buffer = await ctx.decodeAudioData(arrayCopy);
      arrayCopy = null;
      if (buffer.length <= 0 || buffer.sampleRate <= 0) {
        throw new SongValidationError('音源にデータがありません');
      }
      if (buffer.length > SongPCM.maxFrames) {
        throw new SongValidationError('曲が長すぎます (20分まで)');
      }
      const left = buffer.getChannelData(0);
      const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
      const ms = Math.round(performance.now() - t0);
      const info = `Web Audio API で展開 (${Math.round(buffer.sampleRate)} Hz・${buffer.numberOfChannels}ch・${ms} ms)`;
      return new SongPCM(left, right, buffer.length, buffer.sampleRate, info, buffer, ctx);
    } catch (err) {
      arrayCopy = null;
      if (err instanceof SongValidationError) {
        throw new Error(err.message);
      }
      firstError = err;
    }

    if (isOgg) {
      let decoder: InstanceType<
        typeof import('@wasm-audio-decoders/ogg-vorbis').OggVorbisDecoder
      > | null = null;
      try {
        const { OggVorbisDecoder } = await import('@wasm-audio-decoders/ogg-vorbis');
        decoder = new OggVorbisDecoder();
        await decoder.ready;
        const decoded = await decoder.decodeFile(data);
        const frames = decoded.samplesDecoded;
        const sr = decoded.sampleRate;
        if (frames <= 0 || sr <= 0 || decoded.channelData.length === 0) {
          throw new Error('音源にデータがありません');
        }
        if (frames > SongPCM.maxFrames) {
          throw new Error('曲が長すぎます (20分まで)');
        }
        const channels = Math.min(2, decoded.channelData.length);
        const audioBuffer = ctx.createBuffer(channels, frames, sr);
        const lRaw = decoded.channelData[0].subarray(0, frames);
        audioBuffer.getChannelData(0).set(lRaw);
        if (channels > 1) {
          const rRaw = decoded.channelData[1].subarray(0, frames);
          audioBuffer.getChannelData(1).set(rRaw);
        }
        const left = audioBuffer.getChannelData(0);
        const right = channels > 1 ? audioBuffer.getChannelData(1) : null;
        const ms = Math.round(performance.now() - t0);
        const info = `ogg-vorbis で展開 (${Math.round(sr)} Hz・${channels}ch・${ms} ms)`;
        return new SongPCM(left, right, frames, sr, info, audioBuffer, ctx);
      } catch (oggErr) {
        const msg = oggErr instanceof Error ? oggErr.message : String(oggErr);
        throw new Error(`ogg を読み込めませんでした (${msg})`);
      } finally {
        decoder?.free();
      }
    }

    const fallbackMsg = firstError instanceof Error ? firstError.message : String(firstError);
    throw new Error(fallbackMsg || '音源を読み込めませんでした');
  }
}

/**
 * Sample-clock-synchronized music playback engine matching EditorState.swift :: GameAudio.
 * At rate = 1.0 plays SongPCM directly; at rate < 1.0 streams chunked AudioBuffers generated
 * in a dedicated Web Worker (RubberBandPCMSource + Rubber Band WASM) so pitch stays unchanged,
 * chart/key sounds never drift, and the UI thread stays smooth even during rapid speed switches.
 */
export class GameAudio {
  private static readonly chunkOutFrames = 8192;
  private static readonly initialLookaheadChunks = 5;
  private static readonly queueAheadSec = 0.85;
  private static readonly rapidSwitchWindowMs = 250;
  private static readonly rapidSwitchDebounceMs = 60;

  readonly song: SongPCM;
  rate = 1.0;
  sharp = false;
  lastBeginMs = 0;
  lastBeginWarm = false;

  private ctx: AudioContext;
  private gainNode: GainNode;
  private readonly activeSources = new Set<AudioBufferSourceNode>();
  private volume = 1.0;
  private playing = false;
  private playGen = 0;
  private waitingAudioResume = false;
  private waitingFirstChunk = false;
  private stretcherActive = false;
  private streamEOF = false;
  private anchorChartTime = 0;
  private anchorCtxTime = 0;
  private hostToCtxOffset = 0;

  // Pending deferred start when AudioContext is suspended/interrupted or warming up after backgrounding
  private pendingStart: {
    gen: number;
    chartTime: number;
    offsetTotal: number;
    t0: number;
    postRecovery: boolean;
  } | null = null;
  private resumeTimer: number | null = null;
  private stateChangeCleanup: (() => void) | null = null;
  private launchedAtPerfMs = 0;
  private launchedAtCtxTime = 0;
  private clockVerified = false;
  private clockRecovered = false;
  private _launchSeq = 0;
  onClockRebase: (() => void) | null = null;

  // Worker streaming & rapid-switch debouncing (rate < 1.0).
  // Lazily initialized on first rate < 1.0 playback to avoid doubling PCM RAM on iPad Safari.
  private worker: Worker | null = null;
  private songSentToWorker = false;
  private workerWarmed = false;
  private debounceTimer: number | null = null;
  private lastStretchedBeginAtMs = 0;
  private pendingSongTime = 0;
  private stretchOriginCtxTime = 0;
  private totalStretchedFrames = 0;
  private nextChunkCtxTime = 0;
  private receivedChunks = 0;
  private lastRequestedSeq = 0;
  private reachedTarget = false;
  private minQueuedChunks = -1;

  constructor(song: SongPCM) {
    this.song = song;
    this.ctx = getSharedAudioContext();
    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.volume;
    this.gainNode.connect(this.ctx.destination);
  }

  private bindContext(ctx: AudioContext): void {
    if (this.ctx === ctx) return;
    try {
      this.gainNode.disconnect();
    } catch {
      // Ignore disconnect errors on stale context
    }
    this.ctx = ctx;
    this.gainNode = ctx.createGain();
    this.gainNode.gain.value = this.volume;
    this.gainNode.connect(ctx.destination);
  }

  private clearResumeWaiters(): void {
    if (this.resumeTimer !== null) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
    if (this.stateChangeCleanup) {
      this.stateChangeCleanup();
      this.stateChangeCleanup = null;
    }
  }

  private prewarmSongBuffer(ctx: AudioContext): void {
    if (this.rate < 0.999) return;
    try {
      this.song.audioBufferFor(ctx);
    } catch {
      // Ignore if AudioContext is not ready yet
    }
  }

  /**
   * Prepare AudioContext + SongPCM buffer before TestPlay starts so BGM and chart clock
   * launch simultaneously without cold-start AudioContext resume or buffer-copy stalls.
   */
  async prewarmForStart(timeoutMs = 350): Promise<void> {
    const shared = getSharedAudioContext();
    if (this.ctx !== shared || this.ctx.state === 'closed') {
      this.bindContext(shared);
    }
    unlockAudioContext();
    this.prewarmSongBuffer(this.ctx);

    if (isAudioContextClockReady(this.ctx)) {
      this.refreshHostClock();
      return;
    }

    const deadline = performance.now() + timeoutMs;
    if (this.ctx.state !== 'running') {
      try {
        await Promise.race([
          this.ctx.resume(),
          new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
        ]);
      } catch {
        // Ignore resume rejection; begin() will handle deferred resume if needed
      }
    }

    while (!isAudioContextClockReady(this.ctx) && performance.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    this.refreshHostClock();
  }

  get outputLatency(): number {
    return this.ctx.outputLatency || this.ctx.baseLatency || 0;
  }

  get currentAudioTime(): number {
    return this.ctx.currentTime;
  }

  /** Monotonic sequence incremented each time audio playback anchors and starts. */
  get launchSeq(): number {
    return this._launchSeq;
  }

  /** Chart time (seconds) of the current playback anchor. */
  get anchorChartSec(): number {
    return this.anchorChartTime;
  }

  get stretchEngine(): string {
    return this.sharp ? 'Rubber Band R2' : 'Rubber Band R3';
  }

  /** Toggle transient sharpness (sharp = R2 shorter window, false = R3 finer). */
  setSharpStretch(sharp: boolean): void {
    this.sharp = sharp;
  }

  /** Queue depth diagnostics for SETTING display. */
  queueStats(): { min: number; target: number } {
    return {
      min: this.reachedTarget ? this.minQueuedChunks : -1,
      target: GameAudio.initialLookaheadChunks,
    };
  }

  /** Set playback speed factor (RubberBandPCMSource.swift :: [0.05, 1.0]). */
  setRate(r: number): void {
    const clamped = Math.min(Math.max(r, 0.05), 1.0);
    this.rate = clamped >= 0.999 ? 1.0 : clamped;
  }

  /** AudioContext time matching the given chartTime (EditorState.swift :: uptime(atChartTime:)) */
  ctxTimeForChartTime(chartTime: number): number {
    return this.anchorCtxTime + (chartTime - this.anchorChartTime) / this.rate;
  }

  /** ChartTime at the given AudioContext time (EditorState.swift :: chartTime(atUptime:)) */
  chartTimeAtCtx(ctxTime: number): number {
    if (!this.playing) return this.anchorChartTime;
    if (this.waitingAudioResume || this.waitingFirstChunk) return this.anchorChartTime - 0.001;
    if (ctxTime <= this.anchorCtxTime) return this.anchorChartTime;
    return this.anchorChartTime + (ctxTime - this.anchorCtxTime) * this.rate;
  }

  private applyGainImmediate(level: number): void {
    this.gainNode.gain.value = level;
    try {
      const now = this.ctx.currentTime;
      this.gainNode.gain.cancelScheduledValues(now);
      this.gainNode.gain.setValueAtTime(level, now);
    } catch {
      // Ignore if AudioContext is closed
    }
  }

  setVolume(v: number): void {
    // EditorState.swift :: applyVolumes / engineAudio?.setVolume
    const clamped = Math.min(Math.max(v, 0), 1);
    this.volume = clamped;
    if (this.playing) {
      this.applyGainImmediate(clamped);
    }
  }

  /**
   * Proactively boot the Rubber Band Web Worker, transfer PCM, and compile rubberband.wasm
   * when the user selects a playback speed < 1.0x so the first slow playback starts quickly.
   */
  prewarmStretchWorker(): void {
    if (this.worker && this.songSentToWorker) return;
    if (typeof Worker === 'undefined') return;
    try {
      this.ensureWorker();
    } catch {
      // Retried on explicit slow playback start if prewarming failed transiently
    }
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./rubberbandWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (ev: MessageEvent<RubberBandWorkerOutMessage>) => {
        this.handleWorkerMessage(ev.data);
      };
      this.worker.onerror = (err) => {
        console.error('Rubber Band Worker エラー:', err);
        this.worker?.terminate();
        this.worker = null;
        this.songSentToWorker = false;
        this.workerWarmed = false;
        this.halt();
      };
    }
    if (!this.songSentToWorker) {
      this.songSentToWorker = true;
      const leftCopy = new Float32Array(this.song.left);
      const isMono = this.song.right === this.song.left;
      const rightCopy = isMono ? null : new Float32Array(this.song.right);
      const transfers: Transferable[] = [leftCopy.buffer];
      if (rightCopy) transfers.push(rightCopy.buffer);
      const msg: RubberBandWorkerInMessage = {
        type: 'setSong',
        left: leftCopy.buffer,
        right: rightCopy ? rightCopy.buffer : null,
        frames: this.song.frames,
        sampleRate: this.song.sampleRate,
      };
      this.worker.postMessage(msg, transfers);
    }
    return this.worker;
  }

  /**
   * EditorState.swift :: a.begin(chartTime: sec, offsetTotal: offSec)
   * Audio offset rule from ChartModel.swift :: ChartData.offsetMs:
   *   songTime = chartTime - offsetTotal
   */
  begin(chartTime: number, offsetTotal: number): void {
    const t0 = performance.now();
    this.halt();

    const shared = getSharedAudioContext();
    if (this.ctx !== shared || this.ctx.state === 'closed') {
      this.bindContext(shared);
    }
    unlockAudioContext();

    const gen = this.playGen;
    this.anchorChartTime = chartTime;
    this.anchorCtxTime = this.ctx.currentTime + 0.05;
    this.playing = true;
    this.waitingAudioResume = false;
    this.waitingFirstChunk = false;
    this.clockVerified = false;
    this.clockRecovered = false;
    this.stretcherActive = false;
    this.streamEOF = false;
    this.reachedTarget = false;
    this.minQueuedChunks = -1;
    this.refreshHostClock();

    if (isAudioContextClockReady(this.ctx)) {
      this.launchPlayback(gen, chartTime, offsetTotal, t0, false);
      return;
    }

    // Wait until AudioContext is both 'running' AND its hardware clock has actually ticked
    // (after initial startup or returning from background on iPad Safari). Scheduling
    // AudioBufferSourceNode.start() before CoreAudio wakes up or before rebuilding the
    // song's AudioBuffer causes the song to start late relative to Note SEs.
    this.waitingAudioResume = true;
    this.pendingStart = { gen, chartTime, offsetTotal, t0, postRecovery: true };
    this.lastBeginWarm = this.rate >= 0.999 ? true : this.workerWarmed;
    this.lastBeginMs = performance.now() - t0;
    this.attemptResume(gen, false);
  }

  /**
   * Called from touchend / pointerup / click gestures to wake an iOS/iPadOS AudioContext
   * that was interrupted while the browser was backgrounded.
   */
  nudgeFromUserGesture(): void {
    const shared = getSharedAudioContext();
    if (this.ctx !== shared || this.ctx.state === 'closed') {
      this.bindContext(shared);
    }

    if (!this.playing || !this.waitingAudioResume || !this.pendingStart) {
      const st = this.ctx.state as string;
      if (st === 'interrupted') {
        const wasPlaying = this.playing;
        const resumeChartTime = wasPlaying ? this.chartTime(performance.now() / 1000.0) : 0;
        const resumeOffset = this.lastOffsetTotal;
        // Recreating inside a touchend/click gesture reliably resets a wedged iOS audio session.
        const fresh = recreateSharedAudioContext();
        this.bindContext(fresh);
        unlockAudioContext();
        this.prewarmSongBuffer(fresh);
        if (wasPlaying) {
          this.begin(resumeChartTime, resumeOffset);
        }
      } else if (st !== 'running' || !isAudioContextClockReady(this.ctx)) {
        unlockAudioContext();
      }
      return;
    }

    const gen = this.pendingStart.gen;
    if (isAudioContextClockReady(this.ctx)) {
      this.completePendingStart(gen);
      return;
    }

    const st = this.ctx.state as string;
    if (st === 'interrupted' || st === 'closed') {
      // An interrupted iOS AudioContext frequently ignores resume() after app switching;
      // creating a fresh AudioContext directly inside touchend/click restores CoreAudio immediately.
      this.recreateAndResume(gen);
      return;
    }

    if (st === 'running') {
      // Context is running and waiting for its first hardware render quantum; keep CoreAudio nudged.
      unlockAudioContext();
      return;
    }

    // If resume() is already in flight (e.g. pointerdown started it and pointerup fired 80ms later
    // while an Android Audio HAL is still waking up), nudge without shortening the safety timeout
    // into a premature AudioContext recreation + full song buffer copy.
    if (this.resumeTimer !== null && !isIOSOrSafariAudioHost()) {
      unlockAudioContext();
      return;
    }

    this.attemptResume(gen, isIOSOrSafariAudioHost());
  }

  private attemptResume(gen: number, allowRecreate: boolean): void {
    if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
    if (isAudioContextClockReady(this.ctx)) {
      this.completePendingStart(gen);
      return;
    }

    this.clearResumeWaiters();
    const ctxRef = this.ctx;
    const isApple = isIOSOrSafariAudioHost();
    const zombieTimeoutMs = isApple ? 350 : 1200;

    if (ctxRef.state === 'running') {
      // Already running; prewarm the song AudioBuffer while waiting for the first render quantum
      // (polled at 60fps in refreshAnchor). Recreate once if CoreAudio stays frozen (zombie context).
      this.prewarmSongBuffer(ctxRef);
      if (isAudioContextClockReady(ctxRef)) {
        this.completePendingStart(gen);
        return;
      }
      this.resumeTimer = window.setTimeout(() => {
        this.resumeTimer = null;
        if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
        if (isAudioContextClockReady(this.ctx)) {
          this.completePendingStart(gen);
        } else if (!this.clockRecovered && isApple) {
          this.clockRecovered = true;
          this.recreateAndResume(gen);
        } else {
          this.completePendingStart(gen);
        }
      }, zombieTimeoutMs);
      return;
    }

    const onState = () => {
      if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
      if (isAudioContextClockReady(ctxRef)) {
        this.completePendingStart(gen);
      } else if (ctxRef.state === 'running') {
        this.prewarmSongBuffer(ctxRef);
        unlockAudioContext();
        if (isAudioContextClockReady(ctxRef)) {
          this.completePendingStart(gen);
        }
      }
    };
    ctxRef.addEventListener?.('statechange', onState);
    this.stateChangeCleanup = () => {
      ctxRef.removeEventListener?.('statechange', onState);
    };

    try {
      void ctxRef
        .resume()
        .then(() => {
          if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
          if (isAudioContextClockReady(ctxRef)) {
            this.completePendingStart(gen);
          } else if (ctxRef.state === 'running') {
            this.prewarmSongBuffer(ctxRef);
            unlockAudioContext();
            if (isAudioContextClockReady(ctxRef)) {
              this.completePendingStart(gen);
            }
          } else if (allowRecreate) {
            this.recreateAndResume(gen);
          }
        })
        .catch(() => {
          if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
          if (allowRecreate) {
            this.recreateAndResume(gen);
          }
        });
    } catch {
      if (allowRecreate) {
        this.recreateAndResume(gen);
      }
    }

    // Safety timeout: if resume() hangs or the context clock never starts advancing, recreate once.
    // On Android Chrome, give slow Audio HAL wakeups plenty of headroom (1200ms) so normal resumes
    // never trigger an expensive AudioContext recreation and full song PCM copy.
    const resumeTimeoutMs = isApple ? (allowRecreate ? 220 : 350) : 1200;
    this.resumeTimer = window.setTimeout(() => {
      this.resumeTimer = null;
      if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
      if (isAudioContextClockReady(this.ctx)) {
        this.completePendingStart(gen);
      } else if (this.ctx.state === 'running' && !isApple) {
        this.completePendingStart(gen);
      } else if (!this.clockRecovered) {
        this.clockRecovered = true;
        this.recreateAndResume(gen);
      } else if (this.ctx.state === 'running') {
        this.completePendingStart(gen);
      }
    }, resumeTimeoutMs);
  }

  private recreateAndResume(gen: number): void {
    if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
    this.clearResumeWaiters();
    this.clockRecovered = true;
    const fresh = recreateSharedAudioContext();
    this.bindContext(fresh);
    unlockAudioContext();
    // Build the song AudioBuffer while CoreAudio spins up on the fresh context so
    // launchPlayback() won't block between sampling ctx.currentTime and calling src.start().
    this.prewarmSongBuffer(fresh);

    if (isAudioContextClockReady(fresh)) {
      this.completePendingStart(gen);
      return;
    }

    const onState = () => {
      if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
      if (isAudioContextClockReady(fresh)) {
        this.completePendingStart(gen);
      } else if (fresh.state === 'running') {
        unlockAudioContext();
      }
    };
    fresh.addEventListener?.('statechange', onState);
    this.stateChangeCleanup = () => {
      fresh.removeEventListener?.('statechange', onState);
    };

    if (fresh.state !== 'running') {
      try {
        void fresh
          .resume()
          .then(() => {
            if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
            if (isAudioContextClockReady(fresh)) {
              this.completePendingStart(gen);
            }
          })
          .catch(() => {
            // Wait for next user tap (nudgeFromUserGesture)
          });
      } catch {
        // Ignore
      }
    }

    // Fallback so a running fresh context can never deadlock if currentTime takes unusually long.
    this.resumeTimer = window.setTimeout(() => {
      this.resumeTimer = null;
      if (!this.playing || this.playGen !== gen || !this.waitingAudioResume) return;
      if (this.ctx === fresh && fresh.state === 'running') {
        this.completePendingStart(gen);
      }
    }, 450);
  }

  private completePendingStart(gen: number): void {
    if (!this.playing || this.playGen !== gen || !this.waitingAudioResume || !this.pendingStart) {
      return;
    }
    const pending = this.pendingStart;
    this.pendingStart = null;
    this.waitingAudioResume = false;
    this.clearResumeWaiters();
    this.launchPlayback(
      pending.gen,
      pending.chartTime,
      pending.offsetTotal,
      pending.t0,
      pending.postRecovery
    );
  }

  private lastOffsetTotal = 0;

  private launchPlayback(
    gen: number,
    chartTime: number,
    offsetTotal: number,
    t0: number,
    postRecovery: boolean
  ): void {
    if (!this.playing || this.playGen !== gen) return;

    const songTime = chartTime - offsetTotal;

    // Build/cache the song AudioBuffer BEFORE reading ctx.currentTime.
    // After recreating AudioContext on iPad Safari, copying a multi-minute Float32 stereo
    // song into a new AudioBuffer can take 50-150ms; reading ctx.currentTime beforehand
    // caused startCtxTime to already be in the past when src.start() ran, delaying the song
    // relative to anchorCtxTime (and all Note SEs) for that entire playback.
    let songBuf: AudioBuffer | null = null;
    if (this.rate >= 0.999 && songTime < this.song.duration) {
      songBuf = this.song.audioBufferFor(this.ctx);
    }

    const lead = postRecovery ? 0.08 : 0.05; // EditorState.swift :: EditorState.playLead
    const nowCtx = this.ctx.currentTime;
    const startCtxTime = nowCtx + lead;

    this.lastOffsetTotal = offsetTotal;
    this.anchorChartTime = chartTime;
    this.anchorCtxTime = startCtxTime;
    this.launchedAtPerfMs = performance.now();
    this.launchedAtCtxTime = nowCtx;
    this.clockVerified = isAudioContextClockReady(this.ctx);
    this._launchSeq += 1;
    this.applyGainImmediate(this.volume);
    this.refreshHostClock();

    if (this.rate >= 0.999) {
      this.onClockRebase?.();
      this.lastBeginWarm = true;
      if (songBuf) {
        const src = this.ctx.createBufferSource();
        src.buffer = songBuf;
        src.connect(this.gainNode);

        if (songTime >= 0) {
          src.start(startCtxTime, songTime);
        } else {
          src.start(startCtxTime + -songTime, 0);
        }

        this.activeSources.add(src);
        src.onended = () => {
          this.activeSources.delete(src);
          try {
            src.disconnect();
          } catch {
            // Ignore disconnect errors
          }
        };
      } else {
        this.streamEOF = true;
      }
    } else if (songTime >= this.song.duration) {
      this.lastBeginWarm = true;
      this.streamEOF = true;
    } else {
      this.lastBeginWarm = this.workerWarmed;
      const worker = this.ensureWorker();
      const rate = this.rate;
      const sharp = this.sharp;
      const rapidSwitch = t0 - this.lastStretchedBeginAtMs < GameAudio.rapidSwitchWindowMs;
      this.lastStretchedBeginAtMs = t0;

      this.stretcherActive = true;
      this.waitingFirstChunk = true;
      this.pendingSongTime = songTime;
      this.stretchOriginCtxTime = 0;
      this.totalStretchedFrames = 0;
      this.receivedChunks = 0;
      this.lastRequestedSeq = GameAudio.initialLookaheadChunks;

      const startFrame = songTime >= 0 ? Math.round(songTime * this.song.sampleRate) : 0;
      const dispatchStart = () => {
        if (!this.playing || this.playGen !== gen) return;
        const msg: RubberBandWorkerInMessage = {
          type: 'start',
          gen,
          rate,
          sharp,
          startFrame,
          ctxSampleRate: this.ctx.sampleRate,
          targetSeq: GameAudio.initialLookaheadChunks,
        };
        worker.postMessage(msg);
      };

      if (rapidSwitch) {
        this.debounceTimer = window.setTimeout(() => {
          this.debounceTimer = null;
          dispatchStart();
        }, GameAudio.rapidSwitchDebounceMs);
      } else {
        dispatchStart();
      }
    }

    this.lastBeginMs = performance.now() - t0;
  }

  private handleWorkerMessage(msg: RubberBandWorkerOutMessage): void {
    if (msg.type === 'warmed') {
      this.workerWarmed = true;
      return;
    }

    // Discard any delayed chunks or errors belonging to canceled/superseded generations
    if (!this.playing || msg.gen !== this.playGen) return;

    if (msg.type === 'error') {
      console.error('Rubber Band Worker 処理エラー:', msg.message);
      this.halt();
      return;
    }

    this.workerWarmed = true;

    let clockRebased = false;
    if (this.waitingFirstChunk) {
      this.waitingFirstChunk = false;
      const startCtxTime = this.ctx.currentTime + 0.05;
      this.anchorCtxTime = startCtxTime;
      this.refreshHostClock();
      this.stretchOriginCtxTime =
        this.pendingSongTime >= 0
          ? startCtxTime
          : startCtxTime + -this.pendingSongTime / this.rate;
      this.totalStretchedFrames = 0;
      this.nextChunkCtxTime = this.stretchOriginCtxTime;
      this._launchSeq += 1;
      clockRebased = true;
    }

    if (msg.frames > 0) {
      const ctxRate = this.ctx.sampleRate;
      const now = this.ctx.currentTime;
      // Underrun recovery: shift the audio/chart timeline forward instead of playing late chunks on top of each other.
      if (this.nextChunkCtxTime < now + 0.005) {
        const shift = now + 0.02 - this.nextChunkCtxTime;
        this.anchorCtxTime += shift;
        this.stretchOriginCtxTime += shift;
        this.nextChunkCtxTime += shift;
        this.refreshHostClock();
        this._launchSeq += 1;
        clockRebased = true;
      }

      const buf = this.ctx.createBuffer(2, msg.frames, ctxRate);
      buf.getChannelData(0).set(new Float32Array(msg.left));
      buf.getChannelData(1).set(new Float32Array(msg.right));

      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gainNode);
      this.activeSources.add(src);
      src.onended = () => {
        this.activeSources.delete(src);
        try {
          src.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };
      src.start(this.nextChunkCtxTime);
      this.totalStretchedFrames += msg.frames;
      this.nextChunkCtxTime = this.stretchOriginCtxTime + this.totalStretchedFrames / ctxRate;
      this.receivedChunks += 1;
      if (this.receivedChunks >= GameAudio.initialLookaheadChunks) {
        this.reachedTarget = true;
      }
      if (this.reachedTarget && !msg.eof) {
        const queued = this.activeSources.size;
        this.minQueuedChunks =
          this.minQueuedChunks < 0 ? queued : Math.min(this.minQueuedChunks, queued);
      }
    }

    if (msg.eof) {
      this.streamEOF = true;
    }
    if (clockRebased) {
      this.onClockRebase?.();
    }
  }

  private refreshHostClock(): void {
    const perfNow = performance.now() / 1000.0;
    const ts =
      typeof this.ctx.getOutputTimestamp === 'function' ? this.ctx.getOutputTimestamp() : null;
    if (
      ts &&
      typeof ts.contextTime === 'number' &&
      typeof ts.performanceTime === 'number' &&
      Number.isFinite(ts.contextTime) &&
      Number.isFinite(ts.performanceTime) &&
      ts.contextTime > 0 &&
      ts.performanceTime > 0 &&
      Math.abs(ts.performanceTime / 1000.0 - perfNow) < 5.0
    ) {
      this.hostToCtxOffset = ts.performanceTime / 1000.0 - ts.contextTime;
    } else {
      this.hostToCtxOffset = perfNow - Math.max(0, this.ctx.currentTime - this.outputLatency);
    }
  }

  /** EditorState.swift :: onFrame engineAudio?.refreshAnchor() */
  refreshAnchor(): void {
    if (this.waitingAudioResume && this.pendingStart && isAudioContextClockReady(this.ctx)) {
      this.completePendingStart(this.pendingStart.gen);
    }
    if (
      this.playing &&
      !this.waitingAudioResume &&
      !this.waitingFirstChunk &&
      !this.clockVerified
    ) {
      if (this.ctx.currentTime > this.launchedAtCtxTime + 0.001) {
        this.clockVerified = true;
      } else if (
        !this.clockRecovered &&
        performance.now() - this.launchedAtPerfMs > (isIOSOrSafariAudioHost() ? 350 : 1200)
      ) {
        // iOS Safari zombie AudioContext: claims 'running' after app switch but currentTime never advances.
        this.clockRecovered = true;
        const chartTime = this.anchorChartTime;
        const offsetTotal = this.lastOffsetTotal;
        const prevGen = this.playGen;
        this.playGen += 1;
        const gen = this.playGen;
        if (this.stretcherActive && this.worker) {
          try {
            this.worker.postMessage({ type: 'halt', gen: prevGen } satisfies RubberBandWorkerInMessage);
          } catch {
            // Ignore worker post errors during recovery
          }
          this.stretcherActive = false;
          this.waitingFirstChunk = false;
        }
        for (const src of this.activeSources) {
          try {
            src.onended = null;
            src.stop();
          } catch {
            // Ignore
          }
          try {
            src.disconnect();
          } catch {
            // Ignore
          }
        }
        this.activeSources.clear();
        this.waitingAudioResume = true;
        this.pendingStart = {
          gen,
          chartTime,
          offsetTotal,
          t0: performance.now(),
          postRecovery: true,
        };
        this.recreateAndResume(gen);
        return;
      }
    }
    this.refreshHostClock();
    if (
      this.playing &&
      this.stretcherActive &&
      !this.streamEOF &&
      !this.waitingFirstChunk &&
      !this.waitingAudioResume &&
      this.worker
    ) {
      if (this.reachedTarget) {
        const queued = this.activeSources.size;
        this.minQueuedChunks =
          this.minQueuedChunks < 0 ? queued : Math.min(this.minQueuedChunks, queued);
      }
      const queuedSec = Math.max(0, this.nextChunkCtxTime - this.ctx.currentTime);
      if (queuedSec < GameAudio.queueAheadSec) {
        const chunkSec = GameAudio.chunkOutFrames / this.ctx.sampleRate;
        const needAhead = Math.ceil(Math.max(0, GameAudio.queueAheadSec + 0.15 - queuedSec) / chunkSec);
        const wantedSeq = this.receivedChunks + Math.max(1, needAhead);
        if (wantedSeq > this.lastRequestedSeq) {
          this.lastRequestedSeq = wantedSeq;
          const msg: RubberBandWorkerInMessage = {
            type: 'credit',
            gen: this.playGen,
            targetSeq: wantedSeq,
          };
          this.worker.postMessage(msg);
        }
      }
    }
  }

  /** EditorState.swift :: a.chartTime(atUptime: h) */
  chartTime(hostSec: number): number {
    if (!this.playing || this.waitingAudioResume || this.waitingFirstChunk) {
      return this.anchorChartTime;
    }
    if (this.ctx.state !== 'running') return this.anchorChartTime;
    const audibleCtx = hostSec - this.hostToCtxOffset;
    if (audibleCtx <= this.anchorCtxTime) return this.anchorChartTime;
    return this.anchorChartTime + (audibleCtx - this.anchorCtxTime) * this.rate;
  }

  /**
   * Exact audible clock anchor for off-thread consumers (TestPlay Worker).
   * Accounts for the initial 50ms/80ms audio start lead and suspended-context recovery
   * so the Worker never runs ahead of the BGM.
   */
  clockAnchorForHost(hostSec: number): {
    active: boolean;
    anchorHostSec: number;
    anchorChartSec: number;
  } {
    if (!this.playing || this.waitingAudioResume || this.waitingFirstChunk || this.ctx.state !== 'running') {
      return { active: false, anchorHostSec: hostSec, anchorChartSec: this.anchorChartTime };
    }
    const audibleCtx = hostSec - this.hostToCtxOffset;
    if (audibleCtx < this.anchorCtxTime) {
      return {
        active: true,
        anchorHostSec: hostSec + (this.anchorCtxTime - audibleCtx),
        anchorChartSec: this.anchorChartTime,
      };
    }
    return {
      active: true,
      anchorHostSec: hostSec,
      anchorChartSec: this.anchorChartTime + (audibleCtx - this.anchorCtxTime) * this.rate,
    };
  }

  /** EditorState.swift :: a.halt() */
  halt(): void {
    this.playGen += 1;
    this.pendingStart = null;
    this.waitingAudioResume = false;
    this.clearResumeWaiters();
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.playing = false;
    this.waitingFirstChunk = false;
    this.stretcherActive = false;
    this.streamEOF = true;
    // Mute gain immediately at current audio quantum before tearing down buffer sources
    // so pause feels as instantaneous as the hardware output buffer allows.
    this.applyGainImmediate(0);
    if (this.worker) {
      const msg: RubberBandWorkerInMessage = { type: 'halt', gen: this.playGen };
      this.worker.postMessage(msg);
    }
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // Ignore if source has not started or already stopped
      }
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.activeSources.clear();
    scheduleIdleAudioSuspend();
  }

  /** EditorState.swift :: engineAudio?.shutdown() */
  shutdown(): void {
    this.halt();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.songSentToWorker = false;
    this.workerWarmed = false;
    try {
      this.gainNode.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}
