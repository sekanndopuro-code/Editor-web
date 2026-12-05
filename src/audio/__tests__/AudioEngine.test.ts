import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GameAudio,
  SongPCM,
  markAudioContextNeedsUnlock,
  recreateSharedAudioContext,
} from '../AudioEngine';
import { NOTE_SOUND_OPTIONS, parseWav16ToPCM } from '../KeySound';

interface MockSourceCall {
  when?: number;
  offset?: number;
}

function createMockAudioContext(options?: {
  state?: string;
  initialTime?: number;
  bufferAllocAdvanceSec?: number;
}) {
  let state = options?.state ?? 'running';
  let currentTime = options?.initialTime ?? 0;
  const startCalls: MockSourceCall[] = [];
  const listeners = new Set<() => void>();

  const ctx = {
    get state() {
      return state;
    },
    set state(v: string) {
      state = v;
    },
    sampleRate: 48000,
    get currentTime() {
      return currentTime;
    },
    set currentTime(v: number) {
      currentTime = v;
    },
    destination: {},
    createGain: vi.fn(() => ({
      gain: {
        value: 1,
        cancelScheduledValues: vi.fn(),
        setValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      if (length > 1 && options?.bufferAllocAdvanceSec) {
        currentTime += options.bufferAllocAdvanceSec;
      }
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (ch: number) => data[ch],
      } as unknown as AudioBuffer;
    }),
    createBufferSource: vi.fn(() => {
      const src = {
        buffer: null as AudioBuffer | null,
        onended: null as (() => void) | null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        stop: vi.fn(),
        start: vi.fn((when?: number, offset?: number) => {
          // Only record non-silent unlock buffer starts
          if (src.buffer && src.buffer.length > 1) {
            startCalls.push({ when, offset });
          }
        }),
      };
      return src;
    }),
    resume: vi.fn(async () => {
      if (state === 'suspended') {
        state = 'running';
        for (const fn of listeners) fn();
      }
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
    addEventListener: vi.fn((type: string, fn: () => void) => {
      if (type === 'statechange') listeners.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: () => void) => {
      if (type === 'statechange') listeners.delete(fn);
    }),
    _startCalls: startCalls,
  };
  return ctx as unknown as AudioContext & {
    state: string;
    currentTime: number;
    _startCalls: MockSourceCall[];
  };
}

describe('SongPCM.audioBufferFor', () => {
  it('reuses cached AudioBuffer for the same AudioContext and rebuilds from PCM when context changes', () => {
    const ctx1 = createMockAudioContext();
    const ctx2 = createMockAudioContext();

    const left = new Float32Array([0.25, -0.5, 0.75, 1.0]);
    const right = new Float32Array([-0.25, 0.5, -0.75, -1.0]);
    const initialBuf = ctx1.createBuffer(2, left.length, 48000);
    initialBuf.getChannelData(0).set(left);
    initialBuf.getChannelData(1).set(right);

    const pcm = new SongPCM(left, right, left.length, 48000, 'test', initialBuf, ctx1);

    // Same AudioContext: returns cached buffer without reallocating
    const same = pcm.audioBufferFor(ctx1);
    expect(same).toBe(initialBuf);
    expect(ctx1.createBuffer).toHaveBeenCalledTimes(1);

    // New AudioContext (e.g., recreated after iOS background interruption): rebuilds seamlessly from PCM
    const rebuilt = pcm.audioBufferFor(ctx2);
    expect(rebuilt).not.toBe(initialBuf);
    expect(ctx2.createBuffer).toHaveBeenCalledTimes(1);
    expect(Array.from(rebuilt.getChannelData(0))).toEqual(Array.from(left));
    expect(Array.from(rebuilt.getChannelData(1))).toEqual(Array.from(right));

    // Subsequent call on ctx2 reuses the rebuilt buffer
    expect(pcm.audioBufferFor(ctx2)).toBe(rebuilt);
    expect(ctx2.createBuffer).toHaveBeenCalledTimes(1);
  });

  it('rebuilds mono SongPCM as a single-channel AudioBuffer', () => {
    const ctx1 = createMockAudioContext();
    const ctx2 = createMockAudioContext();

    const mono = new Float32Array([0.1, 0.2, 0.3]);
    const initialBuf = ctx1.createBuffer(1, mono.length, 44100);
    const pcm = new SongPCM(mono, null, mono.length, 44100, 'mono', initialBuf, ctx1);

    const rebuilt = pcm.audioBufferFor(ctx2);
    expect(rebuilt.numberOfChannels).toBe(1);
    expect(Array.from(rebuilt.getChannelData(0))).toEqual(Array.from(mono));
  });
});

describe('parseWav16ToPCM', () => {
  it('parses all bundled native WAV hitsound assets directly into SongPCM', () => {
    const ctx = createMockAudioContext();
    const soundsDir = path.resolve(import.meta.dirname, '../sounds');

    for (const opt of NOTE_SOUND_OPTIONS) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(soundsDir, `${opt.id}.wav`)));
      const pcm = parseWav16ToPCM(bytes, ctx);
      expect(pcm).not.toBeNull();
      expect(pcm!.sampleRate).toBe(44100);
      expect(pcm!.frames).toBeGreaterThan(1000);
      expect(pcm!.duration).toBeGreaterThan(0.04);
    }
  });

  it('returns null for non-WAV or truncated buffers', () => {
    const ctx = createMockAudioContext();
    expect(parseWav16ToPCM(new Uint8Array([0x4f, 0x67, 0x67, 0x53]), ctx)).toBeNull();
    expect(parseWav16ToPCM(new Uint8Array(64), ctx)).toBeNull();
  });
});

describe('GameAudio recovery sync', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('waits for AudioContext clock tick after backgrounding and samples startCtxTime AFTER rebuilding song AudioBuffer', () => {
    const created: Array<ReturnType<typeof createMockAudioContext>> = [];
    const MockAudioContext = vi.fn(function () {
      const isFresh = created.length > 0;
      const inst = createMockAudioContext({
        state: 'running',
        initialTime: isFresh ? 0 : 5.0,
        // Simulate a 120ms AudioBuffer copy on a recreated iPad AudioContext
        bufferAllocAdvanceSec: isFresh ? 0.12 : 0,
      });
      created.push(inst);
      return inst;
    });

    vi.stubGlobal('window', {
      AudioContext: MockAudioContext,
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const ctx1 = recreateSharedAudioContext() as unknown as ReturnType<
      typeof createMockAudioContext
    >;
    const frames = 48000 * 10;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const initialBuf = ctx1.createBuffer(2, frames, 48000);
    const pcm = new SongPCM(left, right, frames, 48000, 'song', initialBuf, ctx1);
    const audio = new GameAudio(pcm);

    // Simulate returning from background with an interrupted AudioContext
    ctx1.state = 'interrupted';
    markAudioContextNeedsUnlock();

    const startChartSec = 2.5;
    const offsetSec = 0.1;
    audio.begin(startChartSec, offsetSec);

    // Must not start song or schedule Note SEs while interrupted
    expect(ctx1._startCalls).toHaveLength(0);
    expect(audio.chartTimeAtCtx(ctx1.currentTime + 0.5)).toBeLessThan(startChartSec);

    // User lifts finger (touchend/click) -> recreates AudioContext
    audio.nudgeFromUserGesture();
    expect(created).toHaveLength(2);
    const ctx2 = created[1];

    // Prewarm during recreateAndResume already advanced ctx2.currentTime by 0.12s (> 0.002s),
    // so playback launches cleanly with startCtxTime sampled AFTER the 120ms AudioBuffer rebuild.
    expect(ctx2._startCalls).toHaveLength(1);
    const call = ctx2._startCalls[0];
    expect(call.offset).toBeCloseTo(startChartSec - offsetSec, 6);
    // Critical invariant: src.start(when) is strictly in the future relative to ctx2.currentTime
    // and matches ctxTimeForChartTime(startChartSec) exactly so song and Note SE stay in sync.
    expect(call.when!).toBeGreaterThan(ctx2.currentTime + 0.04);
    expect(audio.ctxTimeForChartTime(startChartSec)).toBeCloseTo(call.when!, 6);

    audio.shutdown();
  });

  it('defers playback until running AudioContext clock actually ticks past its foreground baseline', () => {
    const created: Array<ReturnType<typeof createMockAudioContext>> = [];
    const MockAudioContext = vi.fn(function () {
      const inst = createMockAudioContext({ state: 'running', initialTime: 10.0 });
      created.push(inst);
      return inst;
    });

    vi.stubGlobal('window', {
      AudioContext: MockAudioContext,
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const ctx = recreateSharedAudioContext() as unknown as ReturnType<
      typeof createMockAudioContext
    >;
    const frames = 48000 * 5;
    const pcm = new SongPCM(
      new Float32Array(frames),
      null,
      frames,
      48000,
      'mono',
      ctx.createBuffer(1, frames, 48000),
      ctx
    );
    const audio = new GameAudio(pcm);

    // App returned from background; ctx claims 'running' but currentTime is still at baseline 10.0
    markAudioContextNeedsUnlock();
    audio.begin(1.0, 0.0);

    expect(ctx._startCalls).toHaveLength(0);
    expect(audio.chartTimeAtCtx(ctx.currentTime + 0.5)).toBeLessThan(1.0);

    // First CoreAudio quantum ticks: currentTime advances by 10ms
    ctx.currentTime = 10.01;
    audio.refreshAnchor();

    expect(ctx._startCalls).toHaveLength(1);
    const call = ctx._startCalls[0];
    expect(call.when!).toBeGreaterThan(ctx.currentTime + 0.04);
    expect(audio.ctxTimeForChartTime(1.0)).toBeCloseTo(call.when!, 6);

    audio.shutdown();
  });

  it('clockAnchorForHost preserves the 50ms pre-start lead so TestPlay Worker never runs ahead of BGM', () => {
    const MockAudioContext = vi.fn(function () {
      return createMockAudioContext({ state: 'running', initialTime: 2.0 });
    });
    vi.stubGlobal('window', {
      AudioContext: MockAudioContext,
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const ctx = recreateSharedAudioContext() as unknown as ReturnType<
      typeof createMockAudioContext
    >;
    ctx.currentTime = 2.05; // Past baseline so clock is ready immediately

    const frames = 48000 * 5;
    const pcm = new SongPCM(
      new Float32Array(frames),
      null,
      frames,
      48000,
      'mono',
      ctx.createBuffer(1, frames, 48000),
      ctx
    );
    const audio = new GameAudio(pcm);
    const nowHost = performance.now() / 1000;
    audio.begin(-2.0, 0.287);

    const snap = audio.clockAnchorForHost(nowHost);
    expect(snap.active).toBe(true);
    expect(snap.anchorChartSec).toBeCloseTo(-2.0, 6);
    // anchorHostSec must be in the future by at least the 50ms playback lead
    expect(snap.anchorHostSec - nowHost).toBeGreaterThanOrEqual(0.045);

    audio.halt();
    const halted = audio.clockAnchorForHost(nowHost + 0.1);
    expect(halted.active).toBe(false);

    audio.shutdown();
  });

  it('mutes gainNode immediately on halt() and restores volume on next begin()', () => {
    const gainNodes: Array<{ gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
    const MockAudioContext = vi.fn(function () {
      const inst = createMockAudioContext({ state: 'running', initialTime: 2.0 });
      const origCreateGain = inst.createGain;
      inst.createGain = vi.fn(() => {
        const g = origCreateGain();
        gainNodes.push(g as unknown as { gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn> } });
        return g;
      });
      return inst;
    });
    vi.stubGlobal('window', {
      AudioContext: MockAudioContext,
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    const ctx = recreateSharedAudioContext() as unknown as ReturnType<
      typeof createMockAudioContext
    >;
    ctx.currentTime = 2.05;

    const frames = 48000 * 5;
    const pcm = new SongPCM(
      new Float32Array(frames),
      null,
      frames,
      48000,
      'mono',
      ctx.createBuffer(1, frames, 48000),
      ctx
    );
    const audio = new GameAudio(pcm);
    audio.setVolume(0.75);
    audio.begin(1.0, 0.0);

    const g = gainNodes[0];
    expect(g.gain.value).toBeCloseTo(0.75, 6);

    audio.halt();
    expect(g.gain.value).toBe(0);
    expect(g.gain.setValueAtTime).toHaveBeenCalledWith(0, ctx.currentTime);

    audio.begin(1.5, 0.0);
    expect(g.gain.value).toBeCloseTo(0.75, 6);

    audio.shutdown();
  });

  it('does not recreate AudioContext prematurely on non-iOS suspended resume nudge', async () => {
    vi.useFakeTimers();
    try {
      const created: Array<ReturnType<typeof createMockAudioContext>> = [];
      const resumeResolvers: Array<() => void> = [];
      const MockAudioContext = vi.fn(function () {
        const inst = createMockAudioContext({ state: 'suspended', initialTime: 1.0 });
        inst.resume = vi.fn(
          () =>
            new Promise<void>((resolve) => {
              resumeResolvers.push(() => {
                inst.state = 'running';
                inst.currentTime = 1.05;
                resolve();
              });
            })
        );
        created.push(inst);
        return inst;
      });

      vi.stubGlobal('window', {
        AudioContext: MockAudioContext,
        setTimeout: globalThis.setTimeout.bind(globalThis),
      });

      const ctx1 = recreateSharedAudioContext() as unknown as ReturnType<
        typeof createMockAudioContext
      >;
      const frames = 48000 * 5;
      const pcm = new SongPCM(
        new Float32Array(frames),
        null,
        frames,
        48000,
        'mono',
        ctx1.createBuffer(1, frames, 48000),
        ctx1
      );
      const audio = new GameAudio(pcm);
      audio.begin(1.0, 0.0);

      // Simulate pointerup/click nudge 80ms later while Android HAL is still resuming
      vi.advanceTimersByTime(80);
      audio.nudgeFromUserGesture();

      // Advance past old 220ms/350ms cutoff (e.g. 400ms total): must NOT recreate AudioContext
      vi.advanceTimersByTime(320);
      expect(created).toHaveLength(1);

      // Android HAL finishes resuming at ~400ms -> starts cleanly on original AudioContext
      for (const fn of resumeResolvers) fn();
      await Promise.resolve();
      await Promise.resolve();
      expect(created).toHaveLength(1);
      expect(ctx1._startCalls).toHaveLength(1);

      audio.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });

});
