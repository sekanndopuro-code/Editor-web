export function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

export function normalizeNumberInput(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    if (code >= 0xff10 && code <= 0xff19) {
      out += String.fromCodePoint(code - 0xff10 + 0x30);
    } else if (
      code === 0xff0d ||
      code === 0x2212 ||
      code === 0x2010 ||
      code === 0x2011 ||
      code === 0x2012 ||
      code === 0x2013 ||
      code === 0x2014 ||
      code === 0x30fc ||
      code === 0xff70
    ) {
      out += '-';
    } else if (code === 0xff0b) {
      out += '+';
    } else if (code === 0xff1a) {
      out += ':';
    } else if (code === 0xff0f) {
      out += '/';
    } else if (code === 0xff0e) {
      out += '.';
    } else if (!/\s/.test(ch)) {
      out += ch;
    }
  }
  return out;
}

export type BeatTriple = [number, number, number];

export class Beat {
  readonly m: number;
  readonly n: number;
  readonly d: number;

  constructor(m: number, n: number, d: number) {
    this.m = Number.isFinite(m) ? Math.trunc(m) : 0;
    this.n = Number.isFinite(n) ? Math.trunc(n) : 0;
    this.d = Number.isFinite(d) ? Math.max(1, Math.trunc(d)) : 1;
  }

  static readonly zero = new Beat(0, 0, 1);

  get numerator(): number {
    return this.m * this.d + this.n;
  }

  get value(): number {
    return this.numerator / this.d;
  }

  get json(): BeatTriple {
    if (this.n < 0) {
      const t = Beat.ticks(this.numerator, this.d);
      return [t.m, t.n, t.d];
    }
    return [this.m, this.n, this.d];
  }

  get label(): string {
    return `${this.m}:${this.n}/${this.d}`;
  }

  static ticks(t: number, den: number): Beat {
    const dd = Number.isFinite(den) ? Math.max(1, Math.trunc(den)) : 1;
    const ti = Number.isFinite(t) ? Math.trunc(t) : 0;
    const q = Math.floor(ti / dd);
    return new Beat(q, ti - q * dd, dd);
  }

  static nearest(v: number, den: number): Beat {
    const dd = Number.isFinite(den) ? Math.max(1, Math.trunc(den)) : 1;
    if (!Number.isFinite(v)) return new Beat(0, 0, dd);
    return Beat.ticks(Math.round(v * dd), dd);
  }

  static fromJSON(raw: unknown): Beat | null {
    if (!Array.isArray(raw) || raw.length < 3) return null;
    const a0 = raw[0], a1 = raw[1], a2 = raw[2];
    if (typeof a0 !== 'number' || typeof a1 !== 'number' || typeof a2 !== 'number') return null;
    if (!Number.isFinite(a0) || !Number.isFinite(a1) || !Number.isFinite(a2)) return null;
    return new Beat(Math.trunc(a0), Math.trunc(a1), Math.trunc(a2));
  }

  static parse(s: string): Beat | null {
    const t = normalizeNumberInput(s);
    if (!t) return null;
    if (/^[+-]?\d+$/.test(t)) {
      const m = Number.parseInt(t, 10);
      return Number.isSafeInteger(m) ? new Beat(m, 0, 1) : null;
    }
    const match = /^([+-]?\d+):(\+?\d+)\/(\+?\d+)$/.exec(t);
    if (!match) return null;
    const m = Number.parseInt(match[1], 10);
    const n = Number.parseInt(match[2], 10);
    const d = Number.parseInt(match[3], 10);
    if (!Number.isSafeInteger(m) || !Number.isSafeInteger(n) || !Number.isSafeInteger(d)) return null;
    if (n >= 0 && d > 0) return new Beat(m, n, d);
    return null;
  }

  static compare(a: Beat, b: Beat): number {
    if (
      Math.abs(a.m) <= 50_000 &&
      Math.abs(a.n) <= 50_000 &&
      a.d > 0 &&
      a.d <= 50_000 &&
      Math.abs(b.m) <= 50_000 &&
      Math.abs(b.n) <= 50_000 &&
      b.d > 0 &&
      b.d <= 50_000
    ) {
      const l = (a.m * a.d + a.n) * b.d;
      const r = (b.m * b.d + b.n) * a.d;
      if (l < r) return -1;
      if (l > r) return 1;
      return 0;
    }
    const aNum = BigInt(a.m) * BigInt(a.d) + BigInt(a.n);
    const bNum = BigInt(b.m) * BigInt(b.d) + BigInt(b.n);
    const l = aNum * BigInt(b.d);
    const r = bNum * BigInt(a.d);
    if (l < r) return -1;
    if (l > r) return 1;
    return 0;
  }

  equals(other: Beat): boolean {
    return Beat.compare(this, other) === 0;
  }

  lessThan(other: Beat): boolean {
    return Beat.compare(this, other) < 0;
  }

  greaterThan(other: Beat): boolean {
    return Beat.compare(this, other) > 0;
  }

  private static commonDen(a: Beat, b: Beat): number | null {
    const g = gcdInt(a.d, b.d);
    const q = (a.d / g) * b.d;
    if (!Number.isSafeInteger(q) || q > 2 ** 40) return null;
    return q;
  }

  private static exactNumerator(b: Beat): bigint {
    return BigInt(b.m) * BigInt(b.d) + BigInt(b.n);
  }

  add(b: Beat): Beat {
    const l = Beat.commonDen(this, b);
    if (l === null) return Beat.nearest(this.value + b.value, 1_048_576);
    const numBig =
      Beat.exactNumerator(this) * BigInt(l / this.d) +
      Beat.exactNumerator(b) * BigInt(l / b.d);
    const num = Number(numBig);
    if (!Number.isSafeInteger(num) || BigInt(num) !== numBig) {
      return Beat.nearest(this.value + b.value, 1_048_576);
    }
    return Beat.ticks(num, l);
  }

  sub(b: Beat): Beat {
    const l = Beat.commonDen(this, b);
    if (l === null) return Beat.nearest(this.value - b.value, 1_048_576);
    const numBig =
      Beat.exactNumerator(this) * BigInt(l / this.d) -
      Beat.exactNumerator(b) * BigInt(l / b.d);
    const num = Number(numBig);
    if (!Number.isSafeInteger(num) || BigInt(num) !== numBig) {
      return Beat.nearest(this.value - b.value, 1_048_576);
    }
    return Beat.ticks(num, l);
  }
}
