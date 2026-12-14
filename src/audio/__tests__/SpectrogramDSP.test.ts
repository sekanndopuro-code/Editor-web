import { describe, expect, it } from 'vitest';
import {
  applyContrast,
  computeSpectrogramRG,
  parseStoredSpectrogramMode,
  renderRGToRGBA,
  spectrogramOptionsKey,
} from '../SpectrogramDSP';

function makeStereoTestSignal(sr = 44100, sec = 0.35) {
  const frames = Math.floor(sr * sec);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const t = i / sr;
    const centerTone = 0.5 * Math.sin(2 * Math.PI * 440 * t);
    const sideTone = 0.35 * Math.sin(2 * Math.PI * 1000 * t);
    const click = i === Math.floor(frames * 0.5) ? 0.9 : 0;
    left[i] = centerTone + sideTone + click;
    right[i] = centerTone - sideTone + click;
  }
  return { left, right, frames, sr };
}

describe('SpectrogramDSP (Phase 3)', () => {
  it('migrates legacy harmonic mode to melody', () => {
    expect(parseStoredSpectrogramMode('harmonic')).toBe('melody');
    expect(parseStoredSpectrogramMode('melody')).toBe('melody');
    expect(parseStoredSpectrogramMode('standard')).toBe('standard');
    expect(parseStoredSpectrogramMode('edge2D')).toBe('edge2D');
    expect(parseStoredSpectrogramMode('unknown')).toBeNull();
  });

  it('applies S-curve contrast preserving endpoints and midpoint', () => {
    expect(applyContrast(0, 2.0)).toBe(0);
    expect(applyContrast(0.5, 2.0)).toBeCloseTo(0.5, 6);
    expect(applyContrast(1, 2.0)).toBe(1);
    expect(applyContrast(0.25, 2.0)).toBeLessThan(0.25);
    expect(applyContrast(0.75, 2.0)).toBeGreaterThan(0.75);
  });

  it('generates valid RG tiles across standard, melody, and edge2D modes', () => {
    const { left, right, frames, sr } = makeStereoTestSignal();
    const modes = ['standard', 'melody', 'edge2D'] as const;
    for (const mode of modes) {
      const res = computeSpectrogramRG(left, right, frames, sr, {
        mode,
        channel: 'mid',
        suppressFlutter: false,
      });
      expect(res).not.toBeNull();
      expect(res!.tiles.length).toBeGreaterThan(0);
      const t0 = res!.tiles[0];
      expect(t0.rg.length).toBe(t0.width * t0.rows * 2);
      const rgba = renderRGToRGBA(t0.rg, mode, { contrast: 1.2, strength: 0.7, threshold: 0.15 });
      expect(rgba.length).toBe(t0.width * t0.rows * 4);
    }
  });

  it('separates center and side channels and produces distinct composite cache keys', () => {
    const { left, right, frames, sr } = makeStereoTestSignal();
    const k1 = spectrogramOptionsKey({ mode: 'melody', channel: 'center', suppressFlutter: false });
    const k2 = spectrogramOptionsKey({ mode: 'melody', channel: 'side', suppressFlutter: true });
    expect(k1).not.toBe(k2);

    const centerRes = computeSpectrogramRG(left, right, frames, sr, {
      mode: 'standard',
      channel: 'center',
      suppressFlutter: false,
    });
    const sideRes = computeSpectrogramRG(left, right, frames, sr, {
      mode: 'standard',
      channel: 'side',
      suppressFlutter: true,
    });
    expect(centerRes).not.toBeNull();
    expect(sideRes).not.toBeNull();
    expect(centerRes!.tiles[0].rg).not.toEqual(sideRes!.tiles[0].rg);
  });
});
