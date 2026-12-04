// Dedicated Web Worker for off-main-thread waveform mipmap and multi-mode spectrogram RG generation.
import {
  computeSpectrogramRG,
  type SpectrogramOptions,
} from './SpectrogramDSP';

export interface WaveformLevelTransfer {
  rate: number;
  peaks: ArrayBuffer;
}

export interface SpectrogramRGTileTransfer {
  t0: number;
  t1: number;
  width: number;
  rows: number;
  rg: ArrayBuffer;
}

export type AudioVisualWorkerInMessage =
  | {
      type: 'setSong';
      songId: number;
      sampleRate: number;
      frames: number;
      left: ArrayBuffer;
      right: ArrayBuffer | null;
    }
  | { type: 'computeWaveform'; songId: number }
  | { type: 'computeSpectrogram'; songId: number; jobId: number; options: SpectrogramOptions }
  | { type: 'clear' };

export type AudioVisualWorkerOutMessage =
  | {
      type: 'waveform';
      songId: number;
      duration: number;
      levels: WaveformLevelTransfer[];
    }
  | {
      type: 'spectrogram';
      songId: number;
      jobId: number;
      options: SpectrogramOptions;
      duration: number;
      width: number;
      rowsPerSec: number;
      tiles: SpectrogramRGTileTransfer[];
    }
  | {
      type: 'error';
      songId: number;
      jobId?: number;
      kind: 'waveform' | 'spectrogram';
      message: string;
    };

let currentSongId = -1;
let currentSampleRate = 44100;
let currentFrames = 0;
let currentLeft: Float32Array | null = null;
let currentRight: Float32Array | null = null;

function computeWaveform(): { duration: number; levels: WaveformLevelTransfer[] } | null {
  if (!currentLeft || currentFrames <= 0 || currentSampleRate <= 0) return null;
  const left = currentLeft;
  const right = currentRight;
  const frames = currentFrames;
  const sr = currentSampleRate;
  const duration = frames / sr;

  const baseRate = 2000.0;
  const count0 = Math.max(1, Math.ceil(duration * baseRate));
  const peaks0 = new Uint8Array(count0);

  for (let i = 0; i < count0; i++) {
    const f0 = Math.floor((i * sr) / baseRate);
    let f1 = Math.floor(((i + 1) * sr) / baseRate);
    if (f1 <= f0) f1 = f0 + 1;
    if (f1 > frames) f1 = frames;
    let mx = 0;
    if (right) {
      for (let f = f0; f < f1; f++) {
        const v = Math.abs(0.5 * (left[f] + right[f]));
        if (v > mx) mx = v;
      }
    } else {
      for (let f = f0; f < f1; f++) {
        const v = Math.abs(left[f]);
        if (v > mx) mx = v;
      }
    }
    const u8 = Math.round(Math.min(1, mx) * 255);
    peaks0[i] = u8;
  }

  const levels: WaveformLevelTransfer[] = [{ rate: baseRate, peaks: peaks0.buffer }];
  let prev = peaks0;
  let rate = baseRate;
  for (let lv = 1; lv < 4; lv++) {
    rate *= 0.25;
    const nextLen = Math.max(1, Math.ceil(prev.length / 4));
    const next = new Uint8Array(nextLen);
    for (let i = 0; i < nextLen; i++) {
      const base = i * 4;
      let m = 0;
      const end = Math.min(prev.length, base + 4);
      for (let k = base; k < end; k++) {
        if (prev[k] > m) m = prev[k];
      }
      next[i] = m;
    }
    levels.push({ rate, peaks: next.buffer });
    prev = next;
  }

  return { duration, levels };
}

self.onmessage = (event: MessageEvent<AudioVisualWorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === 'clear') {
    currentSongId = -1;
    currentFrames = 0;
    currentLeft = null;
    currentRight = null;
    return;
  }
  if (msg.type === 'setSong') {
    currentSongId = msg.songId;
    currentSampleRate = msg.sampleRate;
    currentFrames = msg.frames;
    currentLeft = new Float32Array(msg.left);
    currentRight = msg.right ? new Float32Array(msg.right) : null;
    return;
  }
  if (msg.type === 'computeWaveform') {
    if (msg.songId !== currentSongId) return;
    try {
      const res = computeWaveform();
      if (!res) return;
      const out: AudioVisualWorkerOutMessage = {
        type: 'waveform',
        songId: msg.songId,
        duration: res.duration,
        levels: res.levels,
      };
      const transfer: Transferable[] = res.levels.map((l) => l.peaks);
      (self as unknown as Worker).postMessage(out, transfer);
    } catch (err) {
      const out: AudioVisualWorkerOutMessage = {
        type: 'error',
        songId: msg.songId,
        kind: 'waveform',
        message: err instanceof Error ? err.message : String(err),
      };
      (self as unknown as Worker).postMessage(out);
    }
    return;
  }
  if (msg.type === 'computeSpectrogram') {
    if (msg.songId !== currentSongId || !currentLeft) return;
    try {
      const right = currentRight ?? currentLeft;
      const res = computeSpectrogramRG(currentLeft, right, currentFrames, currentSampleRate, msg.options);
      if (!res) return;
      const tiles: SpectrogramRGTileTransfer[] = res.tiles.map((t) => ({
        t0: t.t0,
        t1: t.t1,
        width: t.width,
        rows: t.rows,
        rg: t.rg.buffer as ArrayBuffer,
      }));
      const out: AudioVisualWorkerOutMessage = {
        type: 'spectrogram',
        songId: msg.songId,
        jobId: msg.jobId,
        options: msg.options,
        duration: res.duration,
        width: res.width,
        rowsPerSec: res.rowsPerSec,
        tiles,
      };
      const transfer: Transferable[] = tiles.map((t) => t.rg);
      (self as unknown as Worker).postMessage(out, transfer);
    } catch (err) {
      const out: AudioVisualWorkerOutMessage = {
        type: 'error',
        songId: msg.songId,
        jobId: msg.jobId,
        kind: 'spectrogram',
        message: err instanceof Error ? err.message : String(err),
      };
      (self as unknown as Worker).postMessage(out);
    }
  }
};
