// Dedicated Web Worker for off-main-thread waveform mipmap and multi-mode spectrogram RG generation.
import {
  computeSpectrogramRG,
  type SpectrogramOptions,
} from './SpectrogramDSP';
import { computeWaveformMipmap } from './WaveformDSP';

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
      type: 'started';
      songId: number;
      jobId: number;
    }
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

function postError(
  songId: number,
  kind: 'waveform' | 'spectrogram',
  message: string,
  jobId?: number
): void {
  const out: AudioVisualWorkerOutMessage = {
    type: 'error',
    songId,
    jobId,
    kind,
    message,
  };
  (self as unknown as Worker).postMessage(out);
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
    if (msg.songId !== currentSongId || !currentLeft) {
      postError(msg.songId, 'waveform', 'song_not_loaded');
      return;
    }
    try {
      const res = computeWaveformMipmap(currentLeft, currentRight, currentFrames, currentSampleRate);
      if (!res) {
        postError(msg.songId, 'waveform', 'empty_result');
        return;
      }
      const levels: WaveformLevelTransfer[] = res.levels.map((l) => ({
        rate: l.rate,
        peaks: l.peaks.buffer as ArrayBuffer,
      }));
      const out: AudioVisualWorkerOutMessage = {
        type: 'waveform',
        songId: msg.songId,
        duration: res.duration,
        levels,
      };
      const transfer: Transferable[] = levels.map((l) => l.peaks);
      (self as unknown as Worker).postMessage(out, transfer);
    } catch (err) {
      postError(msg.songId, 'waveform', err instanceof Error ? err.message : String(err));
    }
    return;
  }
  if (msg.type === 'computeSpectrogram') {
    if (msg.songId !== currentSongId || !currentLeft) {
      postError(msg.songId, 'spectrogram', 'song_not_loaded', msg.jobId);
      return;
    }
    try {
      const startedMsg: AudioVisualWorkerOutMessage = {
        type: 'started',
        songId: msg.songId,
        jobId: msg.jobId,
      };
      (self as unknown as Worker).postMessage(startedMsg);

      const right = currentRight ?? currentLeft;
      const res = computeSpectrogramRG(currentLeft, right, currentFrames, currentSampleRate, msg.options);
      if (!res) {
        postError(msg.songId, 'spectrogram', 'empty_result', msg.jobId);
        return;
      }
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
      postError(
        msg.songId,
        'spectrogram',
        err instanceof Error ? err.message : String(err),
        msg.jobId
      );
    }
  }
};
