// Beat.swift :: gcdInt / Beat / Beat.parse (via 1.txt & Sheets.swift :: normalizedForNumberInput)

export function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x; // Beat.swift :: gcdInt
}

/**
 * 全角の数字・記号や各種マイナス記号を半角にそろえ、空白を除去する (Sheets.swift :: normalizedForNumberInput)
 */
export function normalizeNumberInput(s: string): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    if (code >= 0xff10 && code <= 0xff19) { // Sheets.swift :: normalizedForNumberInput ('０'...'９')
      out += String.fromCodePoint(code - 0xff10 + 0x30); // Sheets.swift :: normalizedForNumberInput (ASCII '0')
    } else if (
      code === 0xff0d || // Sheets.swift :: normalizedForNumberInput ('－')
      code === 0x2212 || // Sheets.swift :: normalizedForNumberInput ('−')
      code === 0x2010 || // Sheets.swift :: normalizedForNumberInput ('‐')
      code === 0x2011 || // Sheets.swift :: normalizedForNumberInput ('‑')
      code === 0x2012 || // Sheets.swift :: normalizedForNumberInput ('‒')
      code === 0x2013 || // Sheets.swift :: normalizedForNumberInput ('–')
      code === 0x2014 || // Sheets.swift :: normalizedForNumberInput ('—')
      code === 0x30fc || // Sheets.swift :: normalizedForNumberInput ('ー')
      code === 0xff70    // Sheets.swift :: normalizedForNumberInput ('ｰ')
    ) {
      out += '-';
    } else if (code === 0xff0b) { // Sheets.swift :: normalizedForNumberInput ('＋')
      out += '+';
    } else if (code === 0xff1a) { // Sheets.swift :: normalizedForNumberInput ('：')
      out += ':';
    } else if (code === 0xff0f) { // Sheets.swift :: normalizedForNumberInput ('／')
      out += '/';
    } else if (code === 0xff0e) { // Sheets.swift :: normalizedForNumberInput ('．')
      out += '.';
    } else if (!/\s/.test(ch)) {
      out += ch;
    }
  }
  return out;
}

export type BeatTriple = [number, number, number];

/**
 * Malody の beat 表記 [整数部, 分子, 分母] (= 整数部 + 分子/分母)。0拍始まり。
 */
export class Beat {
  readonly m: number;
  readonly n: number;
  readonly d: number;

  constructor(m: number, n: number, d: number) {
    this.m = Number.isFinite(m) ? Math.trunc(m) : 0;
    this.n = Number.isFinite(n) ? Math.trunc(n) : 0;
    this.d = Number.isFinite(d) ? Math.max(1, Math.trunc(d)) : 1; // Beat.swift :: Beat.init(m:n:d:)
  }

  static readonly zero = new Beat(0, 0, 1); // Beat.swift :: Beat.zero

  get numerator(): number {
    return this.m * this.d + this.n;
  }

  get value(): number {
    return this.numerator / this.d;
  }

  /**
   * 保存用の [整数部, 分子, 分母]。
   * 負の拍は「整数部にマイナスをつけ、分子は 0 以上」にする (例: -11.5拍 → [-12, 2, 4])。
   */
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
    const dd = Number.isFinite(den) ? Math.max(1, Math.trunc(den)) : 1; // Beat.swift :: Beat.ticks(_:den:)
    const ti = Number.isFinite(t) ? Math.trunc(t) : 0;
    const q = Math.floor(ti / dd);
    return new Beat(q, ti - q * dd, dd);
  }

  static nearest(v: number, den: number): Beat {
    const dd = Number.isFinite(den) ? Math.max(1, Math.trunc(den)) : 1; // Beat.swift :: Beat.nearest(_:den:)
    if (!Number.isFinite(v)) return new Beat(0, 0, dd);
    return Beat.ticks(Math.round(v * dd), dd);
  }

  static fromJSON(raw: unknown): Beat | null {
    if (!Array.isArray(raw) || raw.length < 3) return null; // Beat.swift :: Beat.fromJSON(_:)
    const a0 = raw[0], a1 = raw[1], a2 = raw[2];
    if (typeof a0 !== 'number' || typeof a1 !== 'number' || typeof a2 !== 'number') return null;
    if (!Number.isFinite(a0) || !Number.isFinite(a1) || !Number.isFinite(a2)) return null;
    return new Beat(Math.trunc(a0), Math.trunc(a1), Math.trunc(a2));
  }

  /**
   * "8:0/4" / "8" 形式を解釈 (マイナスをつけられるのは整数部のみ)
   */
  static parse(s: string): Beat | null {
    const t = normalizeNumberInput(s);
    if (!t) return null;
    if (/^[+-]?\d+$/.test(t)) {
      const m = Number.parseInt(t, 10);
      return Number.isSafeInteger(m) ? new Beat(m, 0, 1) : null; // Beat.swift :: Beat.parse(_:)
    }
    const match = /^([+-]?\d+):(\+?\d+)\/(\+?\d+)$/.exec(t);
    if (!match) return null;
    const m = Number.parseInt(match[1], 10);
    const n = Number.parseInt(match[2], 10);
    const d = Number.parseInt(match[3], 10);
    if (!Number.isSafeInteger(m) || !Number.isSafeInteger(n) || !Number.isSafeInteger(d)) return null;
    if (n >= 0 && d > 0) return new Beat(m, n, d); // Beat.swift :: Beat.parse(_:)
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
    if (l < r) return -1; // Beat.swift :: Beat.<
    if (l > r) return 1;  // Beat.swift :: Beat.<
    return 0;             // Beat.swift :: Beat.==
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
    if (!Number.isSafeInteger(q) || q > 2 ** 40) return null; // Beat.swift :: commonDen / Int64 safety (1.txt)
    return q;
  }

  private static exactNumerator(b: Beat): bigint {
    return BigInt(b.m) * BigInt(b.d) + BigInt(b.n);
  }

  add(b: Beat): Beat {
    const l = Beat.commonDen(this, b);
    if (l === null) return Beat.nearest(this.value + b.value, 1_048_576); // Beat.swift :: + fallback denominator
    const numBig =
      Beat.exactNumerator(this) * BigInt(l / this.d) +
      Beat.exactNumerator(b) * BigInt(l / b.d);
    const num = Number(numBig);
    if (!Number.isSafeInteger(num) || BigInt(num) !== numBig) {
      return Beat.nearest(this.value + b.value, 1_048_576); // Beat.swift :: + fallback denominator
    }
    return Beat.ticks(num, l);
  }

  sub(b: Beat): Beat {
    const l = Beat.commonDen(this, b);
    if (l === null) return Beat.nearest(this.value - b.value, 1_048_576); // Beat.swift :: - fallback denominator
    const numBig =
      Beat.exactNumerator(this) * BigInt(l / this.d) -
      Beat.exactNumerator(b) * BigInt(l / b.d);
    const num = Number(numBig);
    if (!Number.isSafeInteger(num) || BigInt(num) !== numBig) {
      return Beat.nearest(this.value - b.value, 1_048_576); // Beat.swift :: - fallback denominator
    }
    return Beat.ticks(num, l);
  }
}
