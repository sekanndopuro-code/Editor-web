import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SongPCM } from '../AudioEngine';
import { AudioVisualCache } from '../AudioVisualCache';
import type { AudioVisualWorkerInMessage, AudioVisualWorkerOutMessage } from '../audioVisualWorker';
import { computeSpectrogramRG, type SpectrogramDisplayParams, type SpectrogramOptions } from '../SpectrogramDSP';

function makeTestSong(sr = 44100, sec = 0.25): SongPCM {
  const frames = Math.floor(sr * sec);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const t = i / sr;
    left[i] = 0.6 * Math.sin(2 * Math.PI * 440 * t);
    right[i] = 0.4 * Math.sin(2 * Math.PI * 880 * t);
  }
  return {
    sampleRate: sr,
    frames,
    left,
    right,
    duration: frames / sr,
    info: 'test',
  } as unknown as SongPCM;
}

const DEFAULT_OPTS: SpectrogramOptions = {
  mode: 'standard',
  channel: 'mid',
  suppressFlutter: false,
};

const DEFAULT_PARAMS: SpectrogramDisplayParams = {
  contrast: 1.0,
  strength: 0.7,
  threshold: 0.15,
};

class MockWorker {
  onmessage: ((event: MessageEvent<AudioVisualWorkerOutMessage>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  messages: AudioVisualWorkerInMessage[] = [];
  private readonly handler: (msg: AudioVisualWorkerInMessage, self: MockWorker) => void;

  constructor(handler: (msg: AudioVisualWorkerInMessage, self: MockWorker) => void) {
    this.handler = handler;
  }

  postMessage(msg: AudioVisualWorkerInMessage): void {
    this.messages.push(msg);
    this.handler(msg, this);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: AudioVisualWorkerOutMessage): void {
    this.onmessage?.({ data } as MessageEvent<AudioVisualWorkerOutMessage>);
  }

  emitError(): void {
    this.onerror?.({} as Event);
  }
}

async function waitUntil(pred: () => boolean, timeoutMs = 1500): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('AudioVisualCache resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('computes waveform asynchronously without requiring a Web Worker', async () => {
    const onReady = vi.fn();
    const workerFactory = vi.fn(() => {
      throw new Error('Worker should not be spawned for waveform');
    });
    const cache = new AudioVisualCache(onReady, undefined, { workerFactory });
    cache.setSong(makeTestSong());
    cache.ensureWaveform(true);

    await waitUntil(() => cache.waveform !== null);
    expect(workerFactory).not.toHaveBeenCalled();
    expect(cache.waveform!.levels).toHaveLength(4);
    expect(cache.waveform!.levels[0].peaks.length).toBeGreaterThan(0);
    expect(onReady).toHaveBeenCalled();
    cache.dispose();
  });

  it('terminates broken worker, re-sends song, and recovers on retry', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const workers: MockWorker[] = [];
    const onReady = vi.fn();
    const song = makeTestSong();

    const cache = new AudioVisualCache(onReady, undefined, {
      workerFactory: () => {
        const idx = workers.length;
        const w = new MockWorker((msg, self) => {
          if (msg.type === 'computeSpectrogram') {
            if (idx === 0) {
              // First worker crashes before completing
              queueMicrotask(() => self.emitError());
            } else {
              // Second worker succeeds
              const res = computeSpectrogramRG(song.left, song.right, song.frames, song.sampleRate, msg.options)!;
              queueMicrotask(() => {
                self.emitMessage({ type: 'started', songId: msg.songId, jobId: msg.jobId });
                self.emitMessage({
                  type: 'spectrogram',
                  songId: msg.songId,
                  jobId: msg.jobId,
                  options: msg.options,
                  duration: res.duration,
                  width: res.width,
                  rowsPerSec: res.rowsPerSec,
                  tiles: res.tiles.map((t) => ({
                    t0: t.t0,
                    t1: t.t1,
                    width: t.width,
                    rows: t.rows,
                    rg: t.rg.buffer as ArrayBuffer,
                  })),
                });
              });
            }
          }
        });
        workers.push(w);
        return w as unknown as Worker;
      },
    });

    cache.setSong(song);
    cache.ensureSpectrogram(true, DEFAULT_OPTS, DEFAULT_PARAMS);

    await waitUntil(() => cache.spectrogram !== null);
    expect(workers).toHaveLength(2);
    expect(workers[0].terminated).toBe(true);
    // Second worker must receive setSong again because songSent was reset
    expect(workers[1].messages.some((m) => m.type === 'setSong')).toBe(true);
    expect(cache.spectrogram!.tiles.length).toBeGreaterThan(0);
    expect(onReady).toHaveBeenCalled();
    cache.dispose();
  });

  it('falls back to main thread when worker hangs silently past startup watchdog', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const workers: MockWorker[] = [];
    const onReady = vi.fn();
    const song = makeTestSong();

    const cache = new AudioVisualCache(onReady, undefined, {
      startTimeoutMs: 30,
      workerFactory: () => {
        // Silent zombie worker: never sends started or result
        const w = new MockWorker(() => {});
        workers.push(w);
        return w as unknown as Worker;
      },
    });

    cache.setSong(song);
    cache.ensureSpectrogram(true, DEFAULT_OPTS, DEFAULT_PARAMS);

    await waitUntil(() => cache.spectrogram !== null, 2000);
    // Tried initial worker + 1 retry, terminated both, then computed on main thread
    expect(workers).toHaveLength(2);
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].terminated).toBe(true);
    expect(cache.spectrogram!.tiles.length).toBeGreaterThan(0);
    expect(onReady).toHaveBeenCalled();
    cache.dispose();
  });

  it('ignores stale spectrogram results if spectrogram was turned off while in flight', async () => {
    vi.stubGlobal('Worker', MockWorker);
    let capturedWorker: MockWorker | null = null;
    let capturedJob: Extract<AudioVisualWorkerInMessage, { type: 'computeSpectrogram' }> | null = null;
    const song = makeTestSong();

    const cache = new AudioVisualCache(() => {}, undefined, {
      workerFactory: () => {
        const w = new MockWorker((msg) => {
          if (msg.type === 'computeSpectrogram') {
            capturedJob = msg;
          }
        });
        capturedWorker = w;
        return w as unknown as Worker;
      },
    });

    cache.setSong(song);
    cache.ensureSpectrogram(true, DEFAULT_OPTS, DEFAULT_PARAMS);
    expect(capturedJob).not.toBeNull();

    // Turn spectrogram OFF before worker responds
    cache.ensureSpectrogram(false, DEFAULT_OPTS, DEFAULT_PARAMS);

    const res = computeSpectrogramRG(song.left, song.right, song.frames, song.sampleRate, DEFAULT_OPTS)!;
    capturedWorker!.emitMessage({
      type: 'spectrogram',
      songId: capturedJob!.songId,
      jobId: capturedJob!.jobId,
      options: DEFAULT_OPTS,
      duration: res.duration,
      width: res.width,
      rowsPerSec: res.rowsPerSec,
      tiles: res.tiles.map((t) => ({
        t0: t.t0,
        t1: t.t1,
        width: t.width,
        rows: t.rows,
        rg: t.rg.buffer as ArrayBuffer,
      })),
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(cache.cachedSpectrogramCount).toBe(0);
    expect(cache.spectrogram).toBeNull();
    cache.dispose();
  });
});
