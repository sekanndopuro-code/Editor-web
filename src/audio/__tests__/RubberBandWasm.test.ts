import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { RubberBandInterface } from '../RubberBandWasm';
import { RubberBandPCMSource, SongPCMSource } from '../RubberBandPCMSource';

const wasmPath = path.resolve(process.cwd(), 'public/wasm/rubberband.wasm');

describe('Self-built Rubber Band Library WASM (v4.0.0, GPL-2.0-or-later)', () => {
  it.skipIf(!fs.existsSync(wasmPath))(
    'initializes standalone WASM and time-stretches stereo PCM at 0.5x cleanly',
    async () => {
      const bytes = fs.readFileSync(wasmPath);
      const module = await WebAssembly.compile(bytes);
      const rb = await RubberBandInterface.initialize(module);

      const sampleRate = 44100;
      const frames = 8192;
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        const s = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
        left[i] = s;
        right[i] = -s;
      }

      const song = new SongPCMSource({ sampleRate, frames, left, right });
      const stretched = new RubberBandPCMSource(rb, song, 0.5, false);
      try {
        stretched.seek(0);
        const outL = new Float32Array(4096);
        const outR = new Float32Array(4096);
        const got = stretched.read(outL, 0, outR, 0, 4096);
        expect(got).toBe(4096);
        let maxAbs = 0;
        for (let i = 0; i < got; i++) {
          expect(Number.isFinite(outL[i])).toBe(true);
          expect(Number.isFinite(outR[i])).toBe(true);
          maxAbs = Math.max(maxAbs, Math.abs(outL[i]), Math.abs(outR[i]));
        }
        expect(maxAbs).toBeGreaterThan(0.05);
      } finally {
        stretched.dispose();
      }
    }
  );
});
