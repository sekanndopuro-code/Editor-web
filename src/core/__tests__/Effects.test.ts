import { describe, expect, it } from 'vitest';
import { EffectMap } from '../Effects';

describe('EffectMap', () => {
  it('acts as identity when empty', () => {
    expect(EffectMap.none.isEmpty).toBe(true);
    expect(EffectMap.none.p(3.5)).toBe(3.5);
    expect(EffectMap.none.scrollAt(3.5)).toBe(1.0);
    expect(EffectMap.none.timeRanges(1, 5)).toEqual([{ lo: 1, hi: 5 }]);
  });

  it('evaluates scroll speed changes and jump offsets continuously per segment', () => {
    const fx = EffectMap.make([
      { t: 2, scroll: 2.0, jumpMs: 0 },
      { t: 5, scroll: 0.5, jumpMs: 1000 }, // jumpSec = (1000/1000) * 0.5 = +0.5
    ]);

    expect(fx.p(1)).toBeCloseTo(1, 9);
    expect(fx.scrollAt(1)).toBe(1.0);

    // At t=2: p=2, slope=2 => at t=4: p = 2 + 2*(4-2) = 6
    expect(fx.p(2)).toBeCloseTo(2, 9);
    expect(fx.p(4)).toBeCloseTo(6, 9);
    expect(fx.scrollAt(4)).toBe(2.0);

    // At t=5: pBefore = 2 + 2*3 = 8; + jumpSec(0.5) => base = 8.5, slope = 0.5
    expect(fx.p(5)).toBeCloseTo(8.5, 9);
    expect(fx.p(7)).toBeCloseTo(9.5, 9);
    expect(fx.negFrom).toBe(Infinity);
  });

  it('merges same-timestamp scroll and jump events and tracks negative scroll', () => {
    const fx = EffectMap.make([
      { t: 4, scroll: -1.0, jumpMs: 0 },
      { t: 4, scroll: null, jumpMs: 500 }, // jumpSec = 0.5 * (-1.0) = -0.5
      { t: 6, scroll: 1.0, jumpMs: 0 },
    ]);

    expect(fx.negFrom).toBe(4);
    expect(fx.p(4)).toBeCloseTo(3.5, 9);
    expect(fx.p(5)).toBeCloseTo(2.5, 9);
    // Ranges covering p in [2, 3] should hit pre-event [2, 3], negative segment [4.5, 5.5], and post-event [6.5, 7.5]
    const ranges = fx.timeRanges(2, 3);
    expect(ranges.length).toBeGreaterThanOrEqual(2);
    expect(ranges[0]).toEqual({ lo: 2, hi: 3 });
  });

  it('handles zero-scroll pauses in timeRanges', () => {
    const fx = EffectMap.make([
      { t: 2, scroll: 0, jumpMs: 0 },
      { t: 5, scroll: 1, jumpMs: 0 },
    ]);

    expect(fx.p(3.5)).toBeCloseTo(2, 9);
    expect(fx.timeRanges(1.5, 2.5)).toContainEqual({ lo: 2, hi: 5 });
    expect(fx.timeRanges(3, 4)).not.toContainEqual({ lo: 2, hi: 5 });
  });

  it('guards NaN timestamps and inverted timeRanges bounds', () => {
    const fx = EffectMap.make([{ t: 2, scroll: 2.0, jumpMs: 0 }]);
    expect(Number.isNaN(fx.p(Number.NaN))).toBe(true);
    expect(fx.scrollAt(Number.NaN)).toBe(1.0);
    expect(fx.timeRanges(5, 2)).toEqual([]);
    expect(fx.timeRanges(Number.NaN, 5)).toEqual([]);
    expect(EffectMap.none.timeRanges(5, 2)).toEqual([]);
  });

  it('handles extreme scientific-notation jump/scroll effects without producing NaN ranges', () => {
    const fx = EffectMap.make([
      { t: 1, scroll: null, jumpMs: -1e46 },
      { t: 2, scroll: 1e32, jumpMs: 0 },
      { t: 3, scroll: 1e300, jumpMs: 1e30 }, // product overflows Infinity
    ]);
    const ranges = fx.timeRanges(0, 5);
    for (const r of ranges) {
      expect(Number.isNaN(r.lo)).toBe(false);
      expect(Number.isNaN(r.hi)).toBe(false);
    }
  });
});
