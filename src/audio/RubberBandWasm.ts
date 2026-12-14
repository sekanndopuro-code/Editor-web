/**
 * @license
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Minimal standalone WebAssembly loader for upstream Rubber Band Library (v4.0.0, GPL-2.0-or-later)
 * compiled via scripts/build-rubberband-wasm.sh.
 */

export type RubberBandState = number;

export const enum RubberBandOption {
  RubberBandOptionProcessRealTime = 0x00000001,
  RubberBandOptionThreadingNever = 0x00010000,
  RubberBandOptionWindowShort = 0x00100000,
  RubberBandOptionChannelsTogether = 0x10000000,
  RubberBandOptionEngineFiner = 0x20000000,
}

interface RawRubberBandExports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  malloc: (bytes: number) => number;
  free: (ptr: number) => void;
  rubberband_new: (
    sampleRate: number,
    channels: number,
    options: number,
    initialTimeRatio: number,
    initialPitchScale: number
  ) => number;
  rubberband_delete: (state: number) => void;
  rubberband_reset: (state: number) => void;
  rubberband_set_time_ratio: (state: number, ratio: number) => void;
  rubberband_set_max_process_size: (state: number, samples: number) => void;
  rubberband_get_preferred_start_pad: (state: number) => number;
  rubberband_get_start_delay: (state: number) => number;
  rubberband_available: (state: number) => number;
  rubberband_retrieve: (state: number, outputPtrs: number, samples: number) => number;
  rubberband_get_samples_required: (state: number) => number;
  rubberband_process: (state: number, inputPtrs: number, samples: number, isFinal: number) => void;
}

export class RubberBandInterface {
  private readonly exports: RawRubberBandExports;

  private constructor(exports: RawRubberBandExports) {
    this.exports = exports;
  }

  static async initialize(module: WebAssembly.Module): Promise<RubberBandInterface> {
    let mem: WebAssembly.Memory | null = null;
    const writeU32 = (ptr: number, val: number) => {
      if (mem) new DataView(mem.buffer).setUint32(ptr, val, true);
    };
    const writeU64 = (ptr: number, val: bigint) => {
      if (mem) new DataView(mem.buffer).setBigUint64(ptr, val, true);
    };

    const wasiStubs: Record<string, WebAssembly.ImportValue> = {
      proc_exit: (code: number) => {
        throw new Error(`Rubber Band WASM exited with code ${code}`);
      },
      fd_close: () => 0,
      fd_seek: () => 0,
      fd_write: (_fd: number, iovs: number, iovsLen: number, nwrittenPtr: number) => {
        if (!mem) return 0;
        const dv = new DataView(mem.buffer);
        let total = 0;
        for (let i = 0; i < iovsLen; i++) {
          total += dv.getUint32(iovs + i * 8 + 4, true);
        }
        dv.setUint32(nwrittenPtr, total, true);
        return 0;
      },
      fd_read: (_fd: number, _iovs: number, _iovsLen: number, nreadPtr: number) => {
        writeU32(nreadPtr, 0);
        return 0;
      },
      environ_sizes_get: (countPtr: number, bufSizePtr: number) => {
        writeU32(countPtr, 0);
        writeU32(bufSizePtr, 0);
        return 0;
      },
      environ_get: () => 0,
      clock_time_get: (_id: number, _precision: bigint, timePtr: number) => {
        writeU64(timePtr, BigInt(Math.round(Date.now() * 1e6)));
        return 0;
      },
      random_get: (bufPtr: number, bufLen: number) => {
        if (mem) {
          const out = new Uint8Array(mem.buffer, bufPtr, bufLen);
          if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
            crypto.getRandomValues(out);
          } else {
            out.fill(0);
          }
        }
        return 0;
      },
    };

    const instance = await WebAssembly.instantiate(module, {
      wasi_snapshot_preview1: wasiStubs,
      env: {
        emscripten_notify_memory_growth: () => {},
      },
    });

    const raw = instance.exports as unknown as RawRubberBandExports;
    mem = raw.memory;
    if (typeof raw._initialize === 'function') {
      raw._initialize();
    }
    return new RubberBandInterface(raw);
  }

  malloc(bytes: number): number {
    return this.exports.malloc(bytes);
  }

  free(ptr: number): void {
    this.exports.free(ptr);
  }

  memWrite(ptr: number, data: Float32Array): void {
    new Float32Array(this.exports.memory.buffer, ptr, data.length).set(data);
  }

  memWritePtr(ptr: number, value: number): void {
    new Uint32Array(this.exports.memory.buffer, ptr, 1)[0] = value;
  }

  memReadF32(ptr: number, length: number): Float32Array {
    return new Float32Array(this.exports.memory.buffer, ptr, length);
  }

  rubberband_new(
    sampleRate: number,
    channels: number,
    options: number,
    initialTimeRatio: number,
    initialPitchScale: number
  ): RubberBandState {
    return this.exports.rubberband_new(
      sampleRate,
      channels,
      options,
      initialTimeRatio,
      initialPitchScale
    );
  }

  rubberband_delete(state: RubberBandState): void {
    this.exports.rubberband_delete(state);
  }

  rubberband_reset(state: RubberBandState): void {
    this.exports.rubberband_reset(state);
  }

  rubberband_set_time_ratio(state: RubberBandState, ratio: number): void {
    this.exports.rubberband_set_time_ratio(state, ratio);
  }

  rubberband_set_max_process_size(state: RubberBandState, samples: number): void {
    this.exports.rubberband_set_max_process_size(state, samples);
  }

  rubberband_get_preferred_start_pad(state: RubberBandState): number {
    return this.exports.rubberband_get_preferred_start_pad(state);
  }

  rubberband_get_start_delay(state: RubberBandState): number {
    return this.exports.rubberband_get_start_delay(state);
  }

  rubberband_available(state: RubberBandState): number {
    return this.exports.rubberband_available(state);
  }

  rubberband_retrieve(state: RubberBandState, outputPtrs: number, samples: number): number {
    return this.exports.rubberband_retrieve(state, outputPtrs, samples);
  }

  rubberband_get_samples_required(state: RubberBandState): number {
    return this.exports.rubberband_get_samples_required(state);
  }

  rubberband_process(
    state: RubberBandState,
    inputPtrs: number,
    samples: number,
    isFinal: number
  ): void {
    this.exports.rubberband_process(state, inputPtrs, samples, isFinal);
  }
}
