import { describe, expect, it, vi } from 'vitest';
import { SongPCM } from '../AudioEngine';

function createMockAudioContext() {
  return {
    state: 'running',
    sampleRate: 48000,
    currentTime: 0,
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (ch: number) => data[ch],
      } as unknown as AudioBuffer;
    }),
  } as unknown as AudioContext;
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
