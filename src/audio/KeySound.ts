// KeySound.swift + KeySoundData.swift
// ノーツサウンドは Safari ネイティブ展開できる 16-bit PCM WAV 4種類をオンデマンド読込します。
import { getSharedAudioContext, SongPCM, unlockAudioContext } from './AudioEngine';
import hitWavUrl from './sounds/hit.wav?url';
import hit1WavUrl from './sounds/hit-1.wav?url';
import hit2WavUrl from './sounds/hit-2.wav?url';
import sampleNormalWavUrl from './sounds/sample-normal.wav?url';

export type NoteSoundId = 'hit' | 'hit-1' | 'hit-2' | 'sample-normal';

/** 設定画面に出す選択肢 (表示順) */
export const NOTE_SOUND_OPTIONS: readonly { id: NoteSoundId; label: string }[] = [
  { id: 'hit', label: 'hit' },
  { id: 'hit-1', label: 'hit-1' },
  { id: 'hit-2', label: 'hit-2' },
  { id: 'sample-normal', label: 'sample-normal' },
];

/** 以前の内蔵音 (hit-1 の低音質版) の代わりになる初期値 */
export const DEFAULT_NOTE_SOUND: NoteSoundId = 'hit-1';

const HIT_SOUND_URLS: Record<NoteSoundId, string> = {
  hit: hitWavUrl,
  'hit-1': hit1WavUrl,
  'hit-2': hit2WavUrl,
  'sample-normal': sampleNormalWavUrl,
};

export function isNoteSoundId(v: unknown): v is NoteSoundId {
  return NOTE_SOUND_OPTIONS.some((o) => o.id === v);
}

const LEGACY_SOUND_MAP: Record<string, NoteSoundId> = {
  click: 'hit',
  tick: 'hit-1',
  wood: 'hit-2',
  soft: 'sample-normal',
};

export function normalizeNoteSoundId(v: unknown): NoteSoundId {
  if (isNoteSoundId(v)) return v;
  if (typeof v === 'string' && v in LEGACY_SOUND_MAP) return LEGACY_SOUND_MAP[v];
  return DEFAULT_NOTE_SOUND;
}

/**
 * Parse an uncompressed 16-bit little-endian PCM RIFF/WAVE file directly into SongPCM
 * without invoking WASM Ogg decoding or decodeAudioData (instant & safe even while
 * Safari's AudioContext is still suspended before the first user gesture).
 */
export function parseWav16ToPCM(data: Uint8Array, ctx: AudioContext): SongPCM | null {
  if (data.byteLength < 44) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // "RIFF" ... "WAVE"
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return null;
  }
  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let pos = 12;
  while (pos + 8 <= data.byteLength) {
    const chunkId = view.getUint32(pos, false);
    const chunkSize = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (body + chunkSize > data.byteLength) break;
    if (chunkId === 0x666d7420 && chunkSize >= 16) {
      // "fmt "
      audioFormat = view.getUint16(body, true);
      numChannels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (chunkId === 0x64617461) {
      // "data"
      dataOffset = body;
      dataSize = chunkSize;
      break;
    }
    pos = body + chunkSize + (chunkSize & 1);
  }

  if (
    audioFormat !== 1 ||
    bitsPerSample !== 16 ||
    (numChannels !== 1 && numChannels !== 2) ||
    sampleRate <= 0 ||
    dataOffset < 0 ||
    dataSize <= 0
  ) {
    return null;
  }

  const frameStride = numChannels * 2;
  const frames = Math.floor(dataSize / frameStride);
  if (frames <= 0) return null;

  const left = new Float32Array(frames);
  const right = numChannels > 1 ? new Float32Array(frames) : null;
  let off = dataOffset;
  if (right) {
    for (let i = 0; i < frames; i++) {
      left[i] = view.getInt16(off, true) / 32768;
      right[i] = view.getInt16(off + 2, true) / 32768;
      off += 4;
    }
  } else {
    for (let i = 0; i < frames; i++) {
      left[i] = view.getInt16(off, true) / 32768;
      off += 2;
    }
  }

  const audioBuffer = ctx.createBuffer(numChannels, frames, sampleRate);
  audioBuffer.getChannelData(0).set(left);
  if (right) {
    audioBuffer.getChannelData(1).set(right);
  }
  return new SongPCM(left, right, frames, sampleRate, 'WAV PCM', audioBuffer, ctx);
}

/** KeySound.swift :: KeySound */
export class KeySound {
  static readonly shared = new KeySound();

  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private _volume = 0.8; // KeySound.swift :: volume
  private _soundId: NoteSoundId = DEFAULT_NOTE_SOUND;
  private scheduled = new Set<AudioBufferSourceNode>();

  // 展開済みの音 (PCM を保持し、AudioContext 再作成時も再デコードせず同期的に AudioBuffer を再構築する)
  private pcms = new Map<NoteSoundId, SongPCM>();
  private loading = new Map<NoteSoundId, Promise<void>>();
  private failed = new Set<NoteSoundId>();

  private constructor() {}

  get volume(): number {
    return this._volume;
  }

  set volume(v: number) {
    const clamped = Math.min(Math.max(v, 0), 1);
    this._volume = clamped;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.value = clamped;
      try {
        this.gainNode.gain.setValueAtTime(clamped, this.ctx.currentTime);
      } catch {
        // Ignore if AudioContext is unavailable
      }
    }
  }

  get soundId(): NoteSoundId {
    return this._soundId;
  }

  set soundId(id: NoteSoundId) {
    if (!isNoteSoundId(id)) return;
    this._soundId = id;
    if (this.ensureConfigured()) void this.load(id);
  }

  /** KeySound.swift :: KeySound.prepare() */
  prepare(): void {
    if (this.ensureConfigured()) {
      this.failed.delete(this._soundId);
      const cached = this.pcms.get(this._soundId);
      if (cached && this.ctx) {
        cached.audioBufferFor(this.ctx);
      } else {
        void this.load(this._soundId);
      }
    }
  }

  private ensureConfigured(): boolean {
    try {
      const ctx = getSharedAudioContext();
      if (this.ctx !== ctx) {
        this.cancelScheduled();
        if (this.gainNode) {
          try {
            this.gainNode.disconnect();
          } catch {
            // Ignore disconnect errors on stale context
          }
        }
        this.ctx = ctx;
        this.gainNode = ctx.createGain();
        this.gainNode.gain.value = this._volume;
        this.gainNode.connect(ctx.destination);
        this.failed.clear();
      }
      return this.gainNode !== null;
    } catch {
      return false;
    }
  }

  private load(id: NoteSoundId): Promise<void> {
    if (this.pcms.has(id) || this.failed.has(id)) return Promise.resolve();
    const pending = this.loading.get(id);
    if (pending) return pending;
    const p = (async () => {
      try {
        const res = await fetch(HIT_SOUND_URLS[id]);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const ctx = this.ctx ?? getSharedAudioContext();
        const pcm = parseWav16ToPCM(bytes, ctx) ?? (await SongPCM.decode(bytes, `${id}.wav`));
        this.pcms.set(id, pcm);
        if (this.ctx) {
          pcm.audioBufferFor(this.ctx);
        }
      } catch {
        this.failed.add(id);
      } finally {
        this.loading.delete(id);
      }
    })();
    this.loading.set(id, p);
    return p;
  }

  /** 設定画面での試聴用: 展開が終わるのを待ってから1回鳴らす */
  async preview(): Promise<void> {
    unlockAudioContext(); // ユーザー操作の中で同期的に解除する
    if (!this.ensureConfigured()) return;
    this.failed.delete(this._soundId);
    await this.load(this._soundId);
    this.playNow();
  }

  currentAudioTime(): number | null {
    if (!this.ensureConfigured() || !this.ctx) return null;
    return this.ctx.currentTime;
  }

  /** KeySound.swift :: KeySound.playNow() */
  playNow(): void {
    if (this._volume <= 0.001) return;
    unlockAudioContext();
    const buf = this.currentBuffer();
    if (!buf || !this.ctx || !this.gainNode) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gainNode);
    this.trackSource(src);
    src.start(0);
  }

  /** KeySound.swift :: KeySound.play(atTime:) mapped onto shared AudioContext time */
  playAtCtxTime(whenCtx: number): void {
    if (this._volume <= 0.001) return;
    const buf = this.currentBuffer();
    if (!buf || !this.ctx || !this.gainNode) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gainNode);
    this.trackSource(src);
    if (whenCtx > now + 0.002) {
      src.start(whenCtx);
    } else {
      src.start(0);
    }
  }

  /** 選んでいる音の展開済みバッファ (まだなら展開を始めて null) */
  private currentBuffer(): AudioBuffer | null {
    if (!this.ensureConfigured() || !this.ctx) return null;
    const pcm = this.pcms.get(this._soundId);
    if (pcm) return pcm.audioBufferFor(this.ctx);
    void this.load(this._soundId);
    return null;
  }

  /** KeySound.swift :: KeySound.cancelScheduled() */
  cancelScheduled(): void {
    for (const src of Array.from(this.scheduled)) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // Ignore already-stopped nodes
      }
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.scheduled.delete(src);
    }
  }

  private trackSource(src: AudioBufferSourceNode): void {
    this.scheduled.add(src);
    src.onended = () => {
      this.scheduled.delete(src);
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
  }
}
