// Pure TypeScript spectrogram DSP (standard 1024-pt, melody 4096/2048 HPSS + AGC, 2D edge 512-pt Mel)
// with M/S channel separation, flutter suppression, S-curve contrast, and RGBA LUT rendering.
// Ported from Sources/Audio/AudioVisualDSP.swift.

export type SpectrogramMode = 'standard' | 'melody' | 'edge2D';
export type SpectrogramChannel = 'mid' | 'center' | 'side';

export interface SpectrogramOptions {
  mode: SpectrogramMode;
  channel: SpectrogramChannel;
  suppressFlutter: boolean;
}

export interface SpectrogramDisplayParams {
  contrast: number;
  strength: number;
  threshold: number;
}

export interface SpectrogramRGTile {
  t0: number;
  t1: number;
  width: number;
  rows: number;
  rg: Uint8Array; // width * rows * 2 bytes (R = base, G = mode emphasis)
}

export interface SpectrogramRGResult {
  options: SpectrogramOptions;
  duration: number;
  width: number;
  rowsPerSec: number;
  tiles: SpectrogramRGTile[];
}

export const SPECTROGRAM_MODE_OPTIONS: readonly { id: SpectrogramMode; label: string }[] = [
  { id: 'standard', label: '通常' },
  { id: 'melody', label: 'メロディ' },
  { id: 'edge2D', label: '2Dエッジ強調' },
] as const;

export const SPECTROGRAM_CHANNEL_OPTIONS: readonly { id: SpectrogramChannel; label: string }[] = [
  { id: 'mid', label: '標準 (Mid)' },
  { id: 'center', label: 'センター' },
  { id: 'side', label: 'サイド' },
] as const;

export const VISUAL_RANGES = {
  opacity: { min: 0.05, max: 1.0 },
  contrast: { min: 0.4, max: 3.0 },
  strength: { min: 0.0, max: 1.0 },
  threshold: { min: 0.0, max: 0.85 },
} as const;

export function parseStoredSpectrogramMode(raw: string | null): SpectrogramMode | null {
  if (raw === 'harmonic' || raw === 'melody') return 'melody';
  if (raw === 'standard' || raw === 'edge2D') return raw;
  return null;
}

export function parseStoredSpectrogramChannel(raw: string | null): SpectrogramChannel | null {
  if (raw === 'mid' || raw === 'center' || raw === 'side') return raw;
  return null;
}

export function spectrogramOptionsKey(opts: SpectrogramOptions): string {
  return `${opts.mode}|${opts.channel}|${opts.suppressFlutter ? 1 : 0}`;
}

export function spectrogramDisplayParamsKey(mode: SpectrogramMode, p: SpectrogramDisplayParams): string {
  const c = Math.round(p.contrast * 100);
  if (mode === 'standard') return `0|${c}`;
  const s = Math.round(p.strength * 100);
  const th = Math.round(p.threshold * 100);
  return `${mode}|${c}|${s}|${th}`;
}

export function spectrogramOptionsLabel(opts: SpectrogramOptions): string {
  const parts: string[] = [];
  if (opts.mode === 'melody') parts.push('メロディ');
  else if (opts.mode === 'edge2D') parts.push('2Dエッジ強調');
  if (opts.channel === 'center') parts.push('センター');
  else if (opts.channel === 'side') parts.push('サイド');
  if (opts.suppressFlutter) parts.push('揺らぎ抑制');
  return parts.length === 0 ? 'スペクトログラム' : `スペクトログラム (${parts.join('・')})`;
}

/** 0..1 の値に 0 と 1 を固定したまま S 字コントラストカーブを適用 (AudioVisualDSP.swift :: applyContrast) */
export function applyContrast(v: number, contrast: number): number {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  if (x <= 0 || x >= 1) return x;
  const c = contrast < 0.1 ? 0.1 : contrast;
  if (Math.abs(c - 1.0) < 1e-4) return x;
  if (x < 0.5) {
    return 0.5 * Math.pow(2.0 * x, c);
  }
  return 1.0 - 0.5 * Math.pow(2.0 * (1.0 - x), c);
}

// 256-entry straight-alpha RGBA color LUT (黒 → 濃い藍 → 赤 → だいだい → 金色)
// Canvas 2D ImageData expects unpremultiplied (straight) RGBA.
const COLOR_LUT: Uint8Array = (() => {
  const stops: readonly [number, number, number, number, number][] = [
    [0.0, 0, 0, 0, 0],
    [0.08, 18, 0, 72, 165],
    [0.2, 58, 0, 128, 225],
    [0.36, 148, 8, 52, 245],
    [0.54, 210, 32, 0, 252],
    [0.72, 238, 114, 0, 255],
    [0.88, 252, 186, 48, 255],
    [1.0, 255, 242, 175, 255],
  ];
  const lut = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) {
      if (t >= stops[k][0] && t <= stops[k + 1][0]) {
        s0 = stops[k];
        s1 = stops[k + 1];
        break;
      }
    }
    const span = s1[0] - s0[0];
    const f = span > 1e-6 ? (t - s0[0]) / span : 0;
    lut[i * 4] = Math.round(s0[1] + (s1[1] - s0[1]) * f);
    lut[i * 4 + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * f);
    lut[i * 4 + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * f);
    lut[i * 4 + 3] = Math.round(s0[4] + (s1[4] - s0[4]) * f);
  }
  return lut;
})();

/**
 * Convert an RG8 tile into straight-alpha RGBA8 pixels using mode/strength/threshold/contrast + COLOR_LUT.
 * Fast linear pass (~2–5 ms per tile) without re-running FFT.
 */
export function renderRGToRGBA(
  rg: Uint8Array,
  mode: SpectrogramMode,
  params: SpectrogramDisplayParams,
  outRgba?: Uint8ClampedArray
): Uint8ClampedArray {
  const pixelCount = rg.length >> 1;
  const rgba = outRgba && outRgba.length === pixelCount * 4 ? outRgba : new Uint8ClampedArray(pixelCount * 4);
  const contrast = params.contrast < 0.1 ? 0.1 : params.contrast;

  // Build 256-entry post-curve LUT (val 0..255 -> RGBA index 0..255)
  const curveLut = new Uint8Array(256);
  const th = mode === 'standard' ? 0 : Math.min(Math.max(params.threshold, 0), 0.92);
  const invDenom = 1.0 / Math.max(1.0 - th, 1e-4);
  for (let i = 0; i < 256; i++) {
    let v = (i / 255 - th) * invDenom;
    if (v < 0) v = 0;
    else if (v > 1) v = 1;
    v = applyContrast(v, contrast);
    curveLut[i] = Math.round(v * 255);
  }

  if (mode === 'standard') {
    for (let p = 0; p < pixelCount; p++) {
      const li = curveLut[rg[p << 1]] << 2;
      const o = p << 2;
      rgba[o] = COLOR_LUT[li];
      rgba[o + 1] = COLOR_LUT[li + 1];
      rgba[o + 2] = COLOR_LUT[li + 2];
      rgba[o + 3] = COLOR_LUT[li + 3];
    }
  } else {
    const s = Math.min(Math.max(params.strength, 0), 1);
    const invS = 1 - s;
    for (let p = 0; p < pixelCount; p++) {
      const r = rg[p << 1];
      const g = rg[(p << 1) + 1];
      const mixed = Math.round(r * invS + g * s);
      const li = curveLut[mixed < 0 ? 0 : mixed > 255 ? 255 : mixed] << 2;
      const o = p << 2;
      rgba[o] = COLOR_LUT[li];
      rgba[o + 1] = COLOR_LUT[li + 1];
      rgba[o + 2] = COLOR_LUT[li + 2];
      rgba[o + 3] = COLOR_LUT[li + 3];
    }
  }

  return rgba;
}

// MARK: - Radix-2 FFT tables & reusable scratch

interface FFTPlan {
  readonly n: number;
  readonly half: number;
  readonly hann: Float32Array;
  readonly bitRev: Uint16Array;
  readonly twCos: Float32Array;
  readonly twSin: Float32Array;
  readonly re: Float32Array;
  readonly im: Float32Array;
  readonly auxMag: Float32Array;
  readonly outDb: Float32Array;
}

const fftPlans = new Map<number, FFTPlan>();

function getFFTPlan(n: number): FFTPlan {
  const existing = fftPlans.get(n);
  if (existing) return existing;

  const half = n >> 1;
  const hann = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  }

  const bitRev = new Uint16Array(n);
  const bits = Math.round(Math.log2(n));
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }

  const twCos = new Float32Array(half);
  const twSin = new Float32Array(half);
  for (let i = 0; i < half; i++) {
    const ang = (-2 * Math.PI * i) / n;
    twCos[i] = Math.cos(ang);
    twSin[i] = Math.sin(ang);
  }

  const plan: FFTPlan = {
    n,
    half,
    hann,
    bitRev,
    twCos,
    twSin,
    re: new Float32Array(n),
    im: new Float32Array(n),
    auxMag: new Float32Array(half),
    outDb: new Float32Array(half),
  };
  fftPlans.set(n, plan);
  return plan;
}

function fftInPlace(plan: FFTPlan): void {
  const { n, bitRev, twCos, twSin, re, im } = plan;
  for (let i = 0; i < n; i++) {
    const j = bitRev[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < halfLen; j++) {
        const tw = j * step;
        const wr = twCos[tw];
        const wi = twSin[tw];
        const u = i + j;
        const v = u + halfLen;
        const vr = re[v];
        const vi = im[v];
        const tr = wr * vr - wi * vi;
        const ti = wr * vi + wi * vr;
        re[v] = re[u] - tr;
        im[v] = im[u] - ti;
        re[u] += tr;
        im[u] += ti;
      }
    }
  }
}

function computeFFTMagnitude(
  plan: FFTPlan,
  left: Float32Array,
  right: Float32Array,
  isMono: boolean,
  useSide: boolean,
  frames: number,
  center: number,
  outMag: Float32Array
): void {
  const { n, half, hann, re, im } = plan;
  im.fill(0);
  if (useSide && isMono) {
    outMag.fill(0);
    return;
  }
  const start = center - half;
  if (start >= 0 && start + n <= frames) {
    if (useSide) {
      for (let i = 0; i < n; i++) {
        re[i] = 0.5 * (left[start + i] - right[start + i]) * hann[i];
      }
    } else if (isMono) {
      for (let i = 0; i < n; i++) {
        re[i] = left[start + i] * hann[i];
      }
    } else {
      for (let i = 0; i < n; i++) {
        re[i] = 0.5 * (left[start + i] + right[start + i]) * hann[i];
      }
    }
  } else {
    re.fill(0);
    const validLo = Math.max(0, start);
    const validHi = Math.min(frames, start + n);
    if (useSide) {
      for (let src = validLo; src < validHi; src++) {
        const i = src - start;
        re[i] = 0.5 * (left[src] - right[src]) * hann[i];
      }
    } else if (isMono) {
      for (let src = validLo; src < validHi; src++) {
        const i = src - start;
        re[i] = left[src] * hann[i];
      }
    } else {
      for (let src = validLo; src < validHi; src++) {
        const i = src - start;
        re[i] = 0.5 * (left[src] + right[src]) * hann[i];
      }
    }
  }

  fftInPlace(plan);
  for (let k = 0; k < half; k++) {
    outMag[k] = Math.hypot(re[k], im[k]);
  }
  if (half > 1) outMag[0] = outMag[1];
}

function computeGenericFFTDb(
  plan: FFTPlan,
  left: Float32Array,
  right: Float32Array,
  isMono: boolean,
  channel: SpectrogramChannel,
  frames: number,
  center: number
): Float32Array {
  const { n, half, auxMag, outDb } = plan;
  if (channel === 'mid') {
    computeFFTMagnitude(plan, left, right, isMono, false, frames, center, outDb);
  } else if (channel === 'side') {
    computeFFTMagnitude(plan, left, right, isMono, true, frames, center, outDb);
  } else {
    computeFFTMagnitude(plan, left, right, isMono, false, frames, center, outDb);
    if (!isMono) {
      computeFFTMagnitude(plan, left, right, false, true, frames, center, auxMag);
      for (let k = 0; k < half; k++) {
        const diff = outDb[k] - auxMag[k];
        outDb[k] = diff > 0 ? diff : 0;
      }
    }
  }
  const normFactor = 1.0 / (n * 0.25);
  for (let k = 0; k < half; k++) {
    outDb[k] = 20.0 * Math.log10(outDb[k] * normFactor + 1e-7);
  }
  return outDb;
}

function sampleLinear(buf: Float32Array, count: number, pos: number): number {
  const i0 = Math.floor(pos);
  if (i0 < 0) return buf[0];
  if (i0 >= count - 1) return buf[count - 1];
  const f = pos - i0;
  return buf[i0] + (buf[i0 + 1] - buf[i0]) * f;
}

function histogramPercentile(
  hist: Uint32Array,
  totalCount: number,
  percentile: number,
  minVal: number,
  maxVal: number,
  fallback: number
): number {
  const targetRank = Math.floor(totalCount * percentile);
  let accum = 0;
  const bins = hist.length;
  for (let h = 0; h < bins; h++) {
    accum += hist[h];
    if (accum >= targetRank) {
      return minVal + ((h + 0.5) / bins) * (maxVal - minVal);
    }
  }
  return fallback;
}

function median3(a: number, b: number, c: number): number {
  if (a > b) {
    if (b > c) return b;
    return a > c ? c : a;
  }
  if (a > c) return a;
  return b > c ? c : b;
}

function insertionSortMedian(buf: Float32Array, count: number): number {
  for (let i = 1; i < count; i++) {
    const key = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > key) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = key;
  }
  return buf[count >> 1];
}

function medianVertical(
  grid: Float32Array,
  width: number,
  centerRow: number,
  col: number,
  halfWin: number,
  scratch: Float32Array
): number {
  let k = 0;
  for (let dr = -halfWin; dr <= halfWin; dr++) {
    scratch[k++] = grid[(centerRow + dr) * width + col];
  }
  return insertionSortMedian(scratch, k);
}

function medianHorizontal(
  grid: Float32Array,
  rowOffset: number,
  width: number,
  col: number,
  halfWin: number,
  scratch: Float32Array
): number {
  let k = 0;
  for (let dx = -halfWin; dx <= halfWin; dx++) {
    let x = col + dx;
    if (x < 0) x = 0;
    else if (x >= width) x = width - 1;
    scratch[k++] = grid[rowOffset + x];
  }
  return insertionSortMedian(scratch, k);
}

const TILE_ROWS = 512;
const SPEC_WIDTH = 256;
const MELODY_WIDTH = 288; // C1..C7 (72 semitones * 4)
const MELODY_MIDI_MIN = 24.0;
const MELODY_BINS_PER_SEMITONE = 4;
const EDGE_WIDTH = 256;
const EDGE_MIN_FREQ = 35.0;
const EDGE_MAX_FREQ = 16000.0;

// MARK: - Mode 1: Standard (1024-pt linear 256px)

function computeStandardRowDb(
  plan1024: FFTPlan,
  left: Float32Array,
  right: Float32Array,
  isMono: boolean,
  channel: SpectrogramChannel,
  frames: number,
  center: number,
  outRow: Float32Array
): void {
  const db = computeGenericFFTDb(plan1024, left, right, isMono, channel, frames, center);
  for (let x = 0; x < SPEC_WIDTH; x++) {
    const b0 = x << 1;
    const v0 = db[b0];
    const v1 = db[b0 + 1];
    outRow[x] = v0 > v1 ? v0 : v1;
  }
}

export function computeStandardSpectrogramRG(
  left: Float32Array,
  right: Float32Array,
  frames: number,
  sr: number,
  options: SpectrogramOptions
): SpectrogramRGResult | null {
  if (frames <= 0 || sr <= 0) return null;
  const plan1024 = getFFTPlan(1024);
  const width = SPEC_WIDTH;
  const duration = frames / sr;
  const rowsPerSec = duration > 600 ? 60 : 100;
  const totalRows = Math.max(1, Math.ceil(duration * rowsPerSec));
  const isMono = left === right;
  const { channel, suppressFlutter } = options;

  const histBins = 256;
  const histMin = -120;
  const histMax = 12;
  const histScale = histBins / (histMax - histMin);
  const sampleStride = totalRows <= 2048 ? 1 : totalRows <= 24000 ? 2 : 4;
  const sampledRowCount = Math.ceil(totalRows / sampleStride);
  const globalHist = new Uint32Array(histBins);
  const rowDb = new Float32Array(width);

  for (let sIdx = 0; sIdx < sampledRowCount; sIdx++) {
    const row = sIdx * sampleStride;
    const center = Math.round(((row + 0.5) / rowsPerSec) * sr);
    computeStandardRowDb(plan1024, left, right, isMono, channel, frames, center, rowDb);
    for (let x = 0; x < width; x++) {
      let db = rowDb[x];
      if (!Number.isFinite(db)) db = histMin;
      let h = Math.floor((db - histMin) * histScale);
      if (h < 0) h = 0;
      else if (h >= histBins) h = histBins - 1;
      globalHist[h] += 1;
    }
  }

  const p998Db = histogramPercentile(globalHist, sampledRowCount * width, 0.9985, histMin, histMax, -12);
  const refMaxDb = Math.max(-28, Math.min(6, p998Db + 2));
  const refMinDb = refMaxDb - 74;
  const invRange = 1 / (refMaxDb - refMinDb);

  const tileCount = Math.ceil(totalRows / TILE_ROWS);
  const tiles: SpectrogramRGTile[] = [];
  const medHalf = suppressFlutter ? 2 : 0;
  const winBuf = medHalf > 0 ? new Float32Array(medHalf * 2 + 1) : null;

  for (let ti = 0; ti < tileCount; ti++) {
    const rowStart = ti * TILE_ROWS;
    const rows = Math.min(TILE_ROWS, totalRows - rowStart);
    const rg = new Uint8Array(width * rows * 2);

    if (medHalf === 0) {
      for (let r = 0; r < rows; r++) {
        const row = rowStart + r;
        const center = Math.round(((row + 0.5) / rowsPerSec) * sr);
        computeStandardRowDb(plan1024, left, right, isMono, channel, frames, center, rowDb);
        const dst = (rows - 1 - r) * width * 2;
        for (let x = 0; x < width; x++) {
          let db = rowDb[x];
          if (!Number.isFinite(db)) db = histMin;
          let norm = (db - refMinDb) * invRange;
          if (norm < 0) norm = 0;
          else if (norm > 1) norm = 1;
          const v = Math.round(norm * 255);
          const p = dst + (x << 1);
          rg[p] = v;
          rg[p + 1] = v;
        }
      }
    } else {
      const bufRows = rows + medHalf * 2;
      const dbGrid = new Float32Array(bufRows * width);
      for (let br = 0; br < bufRows; br++) {
        const globalRow = Math.min(Math.max(rowStart + br - medHalf, 0), totalRows - 1);
        const center = Math.round(((globalRow + 0.5) / rowsPerSec) * sr);
        computeStandardRowDb(plan1024, left, right, isMono, channel, frames, center, rowDb);
        const dstOff = br * width;
        for (let x = 0; x < width; x++) {
          const d = rowDb[x];
          dbGrid[dstOff + x] = Number.isFinite(d) ? d : histMin;
        }
      }
      for (let r = 0; r < rows; r++) {
        const centerBr = r + medHalf;
        const dst = (rows - 1 - r) * width * 2;
        for (let x = 0; x < width; x++) {
          const med = medianVertical(dbGrid, width, centerBr, x, medHalf, winBuf!);
          let norm = (med - refMinDb) * invRange;
          if (norm < 0) norm = 0;
          else if (norm > 1) norm = 1;
          const v = Math.round(norm * 255);
          const p = dst + (x << 1);
          rg[p] = v;
          rg[p + 1] = v;
        }
      }
    }

    tiles.push({
      t0: rowStart / rowsPerSec,
      t1: (rowStart + rows) / rowsPerSec,
      width,
      rows,
      rg,
    });
  }

  return { options, duration, width, rowsPerSec, tiles };
}

// MARK: - Mode 2: Melody (4096/2048 multi-res log C1..C7 + HPSS + onset G + local AGC)

function computeMelodyLogRow(
  planLow: FFTPlan,
  planHigh: FFTPlan,
  left: Float32Array,
  right: Float32Array,
  isMono: boolean,
  channel: SpectrogramChannel,
  frames: number,
  center: number,
  binPosLow: Float32Array,
  binPosHigh: Float32Array,
  highMix: Float32Array,
  outLogDb: Float32Array
): void {
  const dbLow = computeGenericFFTDb(planLow, left, right, isMono, channel, frames, center);
  const dbHigh = computeGenericFFTDb(planHigh, left, right, isMono, channel, frames, center);
  const halfLow = planLow.half;
  const halfHigh = planHigh.half;
  for (let b = 0; b < MELODY_WIDTH; b++) {
    const pL = binPosLow[b];
    const pH = binPosHigh[b];
    if (pL < 1.0 || pH < 1.0) {
      outLogDb[b] = -120;
      continue;
    }
    const dL = sampleLinear(dbLow, halfLow, pL);
    const dH = sampleLinear(dbHigh, halfHigh, pH);
    const m = highMix[b];
    outLogDb[b] = dL + (dH - dL) * m;
  }
}

export function computeMelodySpectrogramRG(
  left: Float32Array,
  right: Float32Array,
  frames: number,
  sr: number,
  options: SpectrogramOptions
): SpectrogramRGResult | null {
  if (frames <= 0 || sr <= 0) return null;
  const planLow = getFFTPlan(4096);
  const planHigh = getFFTPlan(2048);
  const width = MELODY_WIDTH;
  const duration = frames / sr;
  const rowsPerSec = duration > 600 ? 60 : 100;
  const totalRows = Math.max(1, Math.ceil(duration * rowsPerSec));
  const isMono = left === right;
  const { channel, suppressFlutter } = options;

  const nyquist = sr * 0.5;
  const binScaleLow = 4096 / sr;
  const binScaleHigh = 2048 / sr;
  const binPosLow = new Float32Array(width);
  const binPosHigh = new Float32Array(width);
  const highMix = new Float32Array(width);

  for (let b = 0; b < width; b++) {
    const midi = MELODY_MIDI_MIN + b / MELODY_BINS_PER_SEMITONE;
    const freq = 440.0 * Math.pow(2.0, (midi - 69.0) / 12.0);
    if (freq < nyquist - 1.0) {
      binPosLow[b] = freq * binScaleLow;
      binPosHigh[b] = freq * binScaleHigh;
    } else {
      binPosLow[b] = -1;
      binPosHigh[b] = -1;
    }
    const t = (midi - 56.0) / 8.0;
    highMix[b] = t < 0 ? 0 : t > 1 ? 1 : t;
  }

  // Pass 1: global reference level
  const histBins = 256;
  const dbMin = -120;
  const dbMax = 12;
  const dbScale = histBins / (dbMax - dbMin);
  const sampleStride = totalRows <= 1536 ? 1 : totalRows <= 18000 ? 2 : 4;
  const sampledRowCount = Math.ceil(totalRows / sampleStride);
  const globalDbHist = new Uint32Array(histBins);
  const logDb = new Float32Array(width);

  for (let sIdx = 0; sIdx < sampledRowCount; sIdx++) {
    const row = sIdx * sampleStride;
    const center = Math.round(((row + 0.5) / rowsPerSec) * sr);
    computeMelodyLogRow(
      planLow,
      planHigh,
      left,
      right,
      isMono,
      channel,
      frames,
      center,
      binPosLow,
      binPosHigh,
      highMix,
      logDb
    );
    for (let x = 0; x < width; x++) {
      let db = logDb[x];
      if (!Number.isFinite(db)) db = dbMin;
      let hi = Math.floor((db - dbMin) * dbScale);
      if (hi < 0) hi = 0;
      else if (hi >= histBins) hi = histBins - 1;
      globalDbHist[hi] += 1;
    }
  }

  const p998Db = histogramPercentile(globalDbHist, sampledRowCount * width, 0.9985, dbMin, dbMax, -12);
  const globalRefMaxDb = Math.max(-28, Math.min(6, p998Db + 1.5));

  // Pass 2: HPSS + harmonic onset + local AGC per tile
  const tileCount = Math.ceil(totalRows / TILE_ROWS);
  const tiles: SpectrogramRGTile[] = [];
  const timeHalf = suppressFlutter ? 6 : 3;
  const freqHalf = 6;
  const onsetLookback = 3;
  const padBefore = timeHalf + onsetLookback;
  const padAfter = timeHalf;
  const tWin = new Float32Array(timeHalf * 2 + 1);
  const fWin = new Float32Array(freqHalf * 2 + 1);

  const agcHalf = 64;
  const agcFloor = globalRefMaxDb - 26.0;
  const dynRange = 54.0;
  const invDynRange = 1.0 / dynRange;
  const onsetScale = 1.0 / 16.0;

  for (let ti = 0; ti < tileCount; ti++) {
    const rowStart = ti * TILE_ROWS;
    const rows = Math.min(TILE_ROWS, totalRows - rowStart);
    const rg = new Uint8Array(width * rows * 2);

    const bufRows = rows + padBefore + padAfter;
    const logGrid = new Float32Array(bufRows * width);
    for (let br = 0; br < bufRows; br++) {
      const globalRow = Math.min(Math.max(rowStart + br - padBefore, 0), totalRows - 1);
      const center = Math.round(((globalRow + 0.5) / rowsPerSec) * sr);
      computeMelodyLogRow(
        planLow,
        planHigh,
        left,
        right,
        isMono,
        channel,
        frames,
        center,
        binPosLow,
        binPosHigh,
        highMix,
        logDb
      );
      const dstOff = br * width;
      for (let x = 0; x < width; x++) {
        const d = logDb[x];
        logGrid[dstOff + x] = Number.isFinite(d) ? d : dbMin;
      }
    }

    const harmRows = rows + onsetLookback;
    const harmGrid = new Float32Array(harmRows * width);
    const rowPeakDb = new Float32Array(harmRows);

    for (let hr = 0; hr < harmRows; hr++) {
      const br = hr + timeHalf;
      const rowOff = br * width;
      const hOff = hr * width;
      let localPeak = dbMin;
      for (let x = 0; x < width; x++) {
        const hMed = medianVertical(logGrid, width, br, x, timeHalf, tWin);
        const pMed = medianHorizontal(logGrid, rowOff, width, x, freqHalf, fWin);
        const diff = hMed - pMed;
        let harmonicity = (diff + 4.0) / 14.0;
        if (harmonicity < 0) harmonicity = 0;
        else if (harmonicity > 1) harmonicity = 1;
        const harmDb = hMed - (1.0 - harmonicity) * 22.0;
        harmGrid[hOff + x] = harmDb;
        if (harmDb > localPeak) localPeak = harmDb;
      }
      rowPeakDb[hr] = localPeak;
    }

    for (let r = 0; r < rows; r++) {
      const hr = r + onsetLookback;
      const lo = Math.max(0, hr - agcHalf);
      const hi = Math.min(harmRows - 1, hr + agcHalf);
      let winMax = agcFloor;
      for (let k = lo; k <= hi; k++) {
        if (rowPeakDb[k] > winMax) winMax = rowPeakDb[k];
      }
      const effMaxDb = Math.max(agcFloor, 0.65 * winMax + 0.35 * globalRefMaxDb);
      const effMinDb = effMaxDb - dynRange;

      const curOff = hr * width;
      const prev2Off = (hr - 2) * width;
      const prev3Off = (hr - 3) * width;
      const dst = (rows - 1 - r) * width * 2;

      for (let x = 0; x < width; x++) {
        const curDb = harmGrid[curOff + x];
        let nR = (curDb - effMinDb) * invDynRange;
        if (nR < 0) nR = 0;
        else if (nR > 1) nR = 1;

        const prevRef = Math.min(harmGrid[prev2Off + x], harmGrid[prev3Off + x]);
        const flux = Math.max(0, curDb - prevRef);
        const onsetNorm = Math.min(1.0, flux * onsetScale) * Math.min(1.0, nR * 2.2);
        let nG = 0.35 * nR + 0.85 * onsetNorm;
        if (nG > 1) nG = 1;

        const p = dst + (x << 1);
        rg[p] = Math.round(nR * 255);
        rg[p + 1] = Math.round(nG * 255);
      }
    }

    tiles.push({
      t0: rowStart / rowsPerSec,
      t1: (rowStart + rows) / rowsPerSec,
      width,
      rows,
      rg,
    });
  }

  return { options, duration, width, rowsPerSec, tiles };
}

// MARK: - Mode 3: 2D Edge (512-pt high-rate Mel + decay removal + 2D attack sharpening)

function computeEdgeMelRow(
  plan512: FFTPlan,
  left: Float32Array,
  right: Float32Array,
  isMono: boolean,
  channel: SpectrogramChannel,
  frames: number,
  center: number,
  melBinPos: Float32Array,
  outMelDb: Float32Array
): void {
  const fftDb = computeGenericFFTDb(plan512, left, right, isMono, channel, frames, center);
  const half = plan512.half;
  for (let x = 0; x < EDGE_WIDTH; x++) {
    outMelDb[x] = sampleLinear(fftDb, half, melBinPos[x]);
  }
}

function sharpenEdge2D(
  prevOnset: Float32Array,
  nextOnset: Float32Array,
  x: number,
  width: number,
  freqSharpWeight: number
): number {
  const c = prevOnset[x];
  if (c <= 0) return 0;
  const tSuppress = nextOnset[x] > c * 1.15 ? 0.35 : 1.0;
  const l2 = x >= 2 ? prevOnset[x - 2] : 0;
  const r2 = x + 2 < width ? prevOnset[x + 2] : 0;
  const fSharp = c - freqSharpWeight * (l2 + r2) * 0.5;
  return fSharp > 0 ? fSharp * tSuppress : 0;
}

export function computeEdge2DSpectrogramRG(
  left: Float32Array,
  right: Float32Array,
  frames: number,
  sr: number,
  options: SpectrogramOptions
): SpectrogramRGResult | null {
  if (frames <= 0 || sr <= 0) return null;
  const plan512 = getFFTPlan(512);
  const width = EDGE_WIDTH;
  const duration = frames / sr;
  const rowsPerSec = duration > 600 ? 100 : 160;
  const totalRows = Math.max(1, Math.ceil(duration * rowsPerSec));
  const isMono = left === right;
  const { channel, suppressFlutter } = options;

  const envDecay = suppressFlutter ? 0.5 : 1.6;
  const fluxEnvWeight = suppressFlutter ? 0.8 : 0.65;
  const fluxStepWeight = 1.0 - fluxEnvWeight;
  const freqSharpWeight = suppressFlutter ? 0.1 : 0.25;

  const fMin = EDGE_MIN_FREQ;
  const fMax = Math.min(EDGE_MAX_FREQ, sr * 0.495);
  const hzToMel = (f: number) => 2595.0 * Math.log10(1.0 + f / 700.0);
  const melToHz = (m: number) => 700.0 * (Math.pow(10.0, m / 2595.0) - 1.0);
  const mMin = hzToMel(fMin);
  const mMax = hzToMel(Math.max(fMin + 10.0, fMax));
  const binScale = 512 / sr;
  const melBinPos = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const t = x / (width - 1);
    const hz = melToHz(mMin + (mMax - mMin) * t);
    melBinPos[x] = Math.max(1.0, hz * binScale);
  }

  // Pass 1: sampled block histograms
  const histBins = 256;
  const dbMin = -120;
  const dbMax = 12;
  const dbScale = histBins / (dbMax - dbMin);
  const eMin = 0;
  const eMax = 64;
  const eScale = histBins / (eMax - eMin);

  const blockLen = 32;
  const warmup = suppressFlutter ? 12 : 6;
  const blockStride = totalRows <= 2048 ? 1 : totalRows <= 16000 ? 3 : 6;
  const totalBlocks = Math.ceil(totalRows / blockLen);
  const sampledBlocks = Math.ceil(totalBlocks / blockStride);

  const globalDbHist = new Uint32Array(histBins);
  const globalEdgeHist = new Uint32Array(histBins);
  let sampledRowTotal = 0;

  const melDb = new Float32Array(width);
  const env = new Float32Array(width);
  const prevDb = new Float32Array(width);
  const prev2Db = new Float32Array(width);
  let curOnset = new Float32Array(width);
  let prevOnset = new Float32Array(width);

  for (let bi = 0; bi < sampledBlocks; bi++) {
    const bIdx = bi * blockStride;
    const rStart = bIdx * blockLen;
    const rEnd = Math.min(totalRows, rStart + blockLen);
    if (rEnd <= rStart) continue;

    env.fill(-100);
    prevDb.fill(-100);
    prev2Db.fill(-100);
    curOnset.fill(0);
    prevOnset.fill(0);

    const firstRow = Math.max(0, rStart - warmup);
    const lastRow = Math.min(totalRows - 1, rEnd);

    for (let row = firstRow; row <= lastRow; row++) {
      const center = Math.round(((row + 0.5) / rowsPerSec) * sr);
      computeEdgeMelRow(plan512, left, right, isMono, channel, frames, center, melBinPos, melDb);
      for (let x = 0; x < width; x++) {
        const rawDb = melDb[x];
        const db = suppressFlutter ? median3(prev2Db[x], prevDb[x], rawDb) : rawDb;
        const fluxEnv = db > env[x] ? db - env[x] : 0;
        const fluxStep = db > prevDb[x] ? db - prevDb[x] : 0;
        curOnset[x] = fluxEnvWeight * fluxEnv + fluxStepWeight * fluxStep;
        const decayed = env[x] - envDecay;
        env[x] = db > decayed ? db : decayed;
        prev2Db[x] = prevDb[x];
        prevDb[x] = rawDb;
      }

      const evalRow = row - 1;
      if (evalRow >= rStart && evalRow < rEnd) {
        sampledRowTotal += 1;
        for (let x = 0; x < width; x++) {
          let db = prevDb[x];
          if (!Number.isFinite(db)) db = dbMin;
          let hi = Math.floor((db - dbMin) * dbScale);
          if (hi < 0) hi = 0;
          else if (hi >= histBins) hi = histBins - 1;
          globalDbHist[hi] += 1;

          const eVal = sharpenEdge2D(prevOnset, curOnset, x, width, freqSharpWeight);
          if (eVal > 0.1) {
            let ei = Math.floor((eVal - eMin) * eScale);
            if (ei < 0) ei = 0;
            else if (ei >= histBins) ei = histBins - 1;
            globalEdgeHist[ei] += 1;
          }
        }
      }

      const tmp = prevOnset;
      prevOnset = curOnset;
      curOnset = tmp;
    }
  }

  const p998Db = histogramPercentile(globalDbHist, Math.max(1, sampledRowTotal * width), 0.9985, dbMin, dbMax, -12);
  const refMaxDb = Math.max(-28, Math.min(6, p998Db + 2));
  const refMinDb = refMaxDb - 72;
  const invDbRange = 1.0 / (refMaxDb - refMinDb);

  let activeEdgeCount = 0;
  for (let h = 0; h < histBins; h++) activeEdgeCount += globalEdgeHist[h];
  const p995Edge = histogramPercentile(globalEdgeHist, Math.max(1, activeEdgeCount), 0.995, eMin, eMax, 22);
  const refMaxEdge = Math.max(8.0, Math.min(60.0, p995Edge * 1.05));
  const invEdgeRange = 1.0 / refMaxEdge;

  // Pass 2: tile generation
  const tileCount = Math.ceil(totalRows / TILE_ROWS);
  const tiles: SpectrogramRGTile[] = [];
  const tileWarmup = suppressFlutter ? 16 : 8;
  const prevRowDb = new Float32Array(width);

  for (let ti = 0; ti < tileCount; ti++) {
    const rowStart = ti * TILE_ROWS;
    const rows = Math.min(TILE_ROWS, totalRows - rowStart);
    const rg = new Uint8Array(width * rows * 2);

    env.fill(-100);
    prevDb.fill(-100);
    prev2Db.fill(-100);
    prevRowDb.fill(-120);
    curOnset.fill(0);
    prevOnset.fill(0);

    const firstRow = Math.max(0, rowStart - tileWarmup);
    const lastRow = rowStart + rows;

    for (let row = firstRow; row <= lastRow; row++) {
      if (row < totalRows) {
        const center = Math.round(((row + 0.5) / rowsPerSec) * sr);
        computeEdgeMelRow(plan512, left, right, isMono, channel, frames, center, melBinPos, melDb);
        for (let x = 0; x < width; x++) {
          const rawDb = melDb[x];
          const db = suppressFlutter ? median3(prev2Db[x], prevDb[x], rawDb) : rawDb;
          const fluxEnv = db > env[x] ? db - env[x] : 0;
          const fluxStep = db > prevDb[x] ? db - prevDb[x] : 0;
          curOnset[x] = fluxEnvWeight * fluxEnv + fluxStepWeight * fluxStep;
          const decayed = env[x] - envDecay;
          env[x] = db > decayed ? db : decayed;
          prevRowDb[x] = prevDb[x];
          prev2Db[x] = prevDb[x];
          prevDb[x] = rawDb;
        }
      } else {
        for (let x = 0; x < width; x++) {
          curOnset[x] = 0;
          prevRowDb[x] = prevDb[x];
        }
      }

      const evalRow = row - 1;
      if (evalRow >= rowStart && evalRow < rowStart + rows) {
        const localR = evalRow - rowStart;
        const dst = (rows - 1 - localR) * width * 2;
        for (let x = 0; x < width; x++) {
          let db = prevRowDb[x];
          if (!Number.isFinite(db)) db = dbMin;
          let nR = (db - refMinDb) * invDbRange;
          if (nR < 0) nR = 0;
          else if (nR > 1) nR = 1;

          const eVal = sharpenEdge2D(prevOnset, curOnset, x, width, freqSharpWeight);
          let nG = eVal * invEdgeRange;
          if (nG < 0) nG = 0;
          else if (nG > 1) nG = 1;

          const p = dst + (x << 1);
          rg[p] = Math.round(nR * 255);
          rg[p + 1] = Math.round(nG * 255);
        }
      }

      const tmp = prevOnset;
      prevOnset = curOnset;
      curOnset = tmp;
    }

    tiles.push({
      t0: rowStart / rowsPerSec,
      t1: (rowStart + rows) / rowsPerSec,
      width,
      rows,
      rg,
    });
  }

  return { options, duration, width, rowsPerSec, tiles };
}

export function computeSpectrogramRG(
  left: Float32Array,
  right: Float32Array,
  frames: number,
  sr: number,
  options: SpectrogramOptions
): SpectrogramRGResult | null {
  switch (options.mode) {
    case 'standard':
      return computeStandardSpectrogramRG(left, right, frames, sr, options);
    case 'melody':
      return computeMelodySpectrogramRG(left, right, frames, sr, options);
    case 'edge2D':
      return computeEdge2DSpectrogramRG(left, right, frames, sr, options);
  }
}
