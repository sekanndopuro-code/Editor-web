import { describe, expect, it } from 'vitest';
import { Beat, gcdInt, normalizeNumberInput } from '../Beat';

describe('gcdInt', () => {
  it('computes greatest common divisor for positive, negative, and zero inputs', () => {
    expect(gcdInt(12, 8)).toBe(4);
    expect(gcdInt(-18, 24)).toBe(6);
    expect(gcdInt(0, 7)).toBe(7);
    expect(gcdInt(0, 0)).toBe(1);
    expect(gcdInt(13, 17)).toBe(1);
  });
});

describe('normalizeNumberInput', () => {
  it('normalizes full-width digits, dashes, punctuation, and removes whitespace', () => {
    expect(normalizeNumberInput(' －１２：３／４ ')).toBe('-12:3/4');
    expect(normalizeNumberInput('＋８．５')).toBe('+8.5');
    expect(normalizeNumberInput('ー10')).toBe('-10');
    expect(normalizeNumberInput('−5')).toBe('-5');
  });
});

describe('Beat', () => {
  it('normalizes negative beats in json representation to non-negative numerator', () => {
    const b = new Beat(-11, -2, 4);
    expect(b.value).toBe(-11.5);
    expect(b.json).toEqual([-12, 2, 4]);
    expect(Beat.ticks(-46, 4).json).toEqual([-12, 2, 4]);
  });

  it('snaps to nearest tick cleanly for positive and negative values', () => {
    expect(Beat.nearest(2.26, 4).json).toEqual([2, 1, 4]);
    expect(Beat.nearest(-0.25, 4).json).toEqual([-1, 3, 4]);
    expect(Beat.nearest(0, 16).json).toEqual([0, 0, 16]);
  });

  it('guards non-finite numbers without crashing compare()', () => {
    const bad = new Beat(Number.NaN, Number.POSITIVE_INFINITY, 0);
    expect(bad.json).toEqual([0, 0, 1]);
    expect(Beat.compare(bad, Beat.zero)).toBe(0);
    expect(Beat.ticks(Number.NaN, Number.NaN).json).toEqual([0, 0, 1]);
    expect(Beat.nearest(Number.POSITIVE_INFINITY, 4).json).toEqual([0, 0, 4]);
  });

  it('parses valid formats including full-width and rejects malformed delimiters', () => {
    expect(Beat.parse('8')?.json).toEqual([8, 0, 1]);
    expect(Beat.parse('-3')?.json).toEqual([-3, 0, 1]);
    expect(Beat.parse('8:3/4')?.json).toEqual([8, 3, 4]);
    expect(Beat.parse('－２：１／８')?.json).toEqual([-2, 1, 8]);

    expect(Beat.parse('')).toBeNull();
    expect(Beat.parse('8/1:4')).toBeNull();
    expect(Beat.parse('8/1/4')).toBeNull();
    expect(Beat.parse('8:1:4')).toBeNull();
    expect(Beat.parse('8:-1/4')).toBeNull();
    expect(Beat.parse('8:1/0')).toBeNull();
  });

  it('parses Beat.fromJSON safely', () => {
    expect(Beat.fromJSON([4, 1, 3])?.json).toEqual([4, 1, 3]);
    expect(Beat.fromJSON([4, 1])).toBeNull();
    expect(Beat.fromJSON(['4', 1, 3])).toBeNull();
    expect(Beat.fromJSON([Number.NaN, 0, 1])).toBeNull();
  });

  it('compares equivalent and distinct fractions exactly with BigInt', () => {
    expect(new Beat(1, 2, 4).equals(new Beat(1, 1, 2))).toBe(true);
    expect(new Beat(1, 1, 3).lessThan(new Beat(1, 1, 2))).toBe(true);
    expect(new Beat(2, 0, 1).greaterThan(new Beat(1, 999_999, 1_000_000))).toBe(true);

    const a = new Beat(100_000_000, 1, 999_983);
    const b = new Beat(100_000_000, 1, 999_979);
    expect(Beat.compare(a, b)).toBe(-1);
  });

  it('adds and subtracts across denominators accurately', () => {
    const a = new Beat(1, 1, 3);
    const b = new Beat(2, 1, 4);
    expect(a.add(b).equals(new Beat(3, 7, 12))).toBe(true);
    expect(a.sub(b).equals(new Beat(-1, 1, 12))).toBe(true);
  });

  it('falls back safely when common denominator exceeds 2^40', () => {
    const a = new Beat(1, 1, 1_000_003);
    const b = new Beat(2, 1, 2_000_003);
    const sum = a.add(b);
    expect(sum.d).toBe(1_048_576);
    expect(sum.value).toBeCloseTo(a.value + b.value, 5);
  });
});
