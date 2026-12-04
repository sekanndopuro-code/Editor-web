// Pure TypeScript waveform mipmap computation (zero-copy direct scan + chunked async runner).
// Used both on the main thread (chunked async, avoiding 50MB PCM copies and Worker failures)
// and in audioVisualWorker if invoked directly.

export interface WaveformLevelData {
  rate: number;
  peaks: Uint8Array;
}

export interface WaveformMipmapResult {
  duration: number;
  levels: WaveformLevelData[];
}

const BASE_RATE = 2000.0;
const CHUNK_BUCKETS = 40_000; // ~20s of audio per ~2ms slice so UI stays responsive

function buildMipmapLevels(peaks0: Uint8Array): WaveformLevelData[] {
  const levels: WaveformLevelData[] = [{ rate: BASE_RATE, peaks: peaks0 }];
  let prev = peaks0;
  let rate = BASE_RATE;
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
    levels.push({ rate, peaks: next });
    prev = next;
  }
  return levels;
}

function scanPeakRange(
  left: Float32Array,
  right: Float32Array | null,
  frames: number,
  sr: number,
  peaks0: Uint8Array,
  startBucket: number,
  endBucket: number
): void {
  const isStereo = right !== null && right !== left;
  for (let i = startBucket; i < endBucket; i++) {
    const f0 = Math.floor((i * sr) / BASE_RATE);
    let f1 = Math.floor(((i + 1) * sr) / BASE_RATE);
    if (f1 <= f0) f1 = f0 + 1;
    if (f1 > frames) f1 = frames;
    let mx = 0;
    if (isStereo) {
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
    peaks0[i] = Math.round(Math.min(1, mx) * 255);
  }
}

export function computeWaveformMipmap(
  left: Float32Array,
  right: Float32Array | null,
  frames: number,
  sr: number
): WaveformMipmapResult | null {
  if (frames <= 0 || sr <= 0 || left.length < frames) return null;
  const duration = frames / sr;
  const count0 = Math.max(1, Math.ceil(duration * BASE_RATE));
  const peaks0 = new Uint8Array(count0);
  scanPeakRange(left, right, frames, sr, peaks0, 0, count0);
  return { duration, levels: buildMipmapLevels(peaks0) };
}

/**
 * Computes waveform mipmaps directly from SongPCM without copying PCM buffers,
 * yielding between chunks so even 20-minute tracks keep the UI responsive.
 */
export async function computeWaveformMipmapAsync(
  left: Float32Array,
  right: Float32Array | null,
  frames: number,
  sr: number,
  isCancelled: () => boolean
): Promise<WaveformMipmapResult | null> {
  if (frames <= 0 || sr <= 0 || left.length < frames) return null;
  const duration = frames / sr;
  const count0 = Math.max(1, Math.ceil(duration * BASE_RATE));
  const peaks0 = new Uint8Array(count0);

  for (let start = 0; start < count0; start += CHUNK_BUCKETS) {
    if (isCancelled()) return null;
    const end = Math.min(count0, start + CHUNK_BUCKETS);
    scanPeakRange(left, right, frames, sr, peaks0, start, end);
    if (end < count0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  }

  if (isCancelled()) return null;
  return { duration, levels: buildMipmapLevels(peaks0) };
}
