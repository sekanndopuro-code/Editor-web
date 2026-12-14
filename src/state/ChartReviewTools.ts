// Pure chart review & repair algorithms extracted from EditorState.ts for testability and modularity.
import { Beat, gcdInt } from '../core/Beat';
import { isSlideNote, isWipeNote, type Note } from '../core/ChartModel';

export interface OverflowSummary {
  count: number;
  firstBeat: Beat | null;
}

export interface DuplicateSegUpdate {
  noteIdx: number;
  segIdx: number;
  beat: Beat;
}

export interface DuplicateSegFixPlan {
  updates: DuplicateSegUpdate[];
  affectedSlides: number;
}

/**
 * レーン幅 [0, 255] からはみ出しているノーツ数と先頭拍を調べる (EditorState+Meta.swift :: overflowNotes)
 */
export function findOverflowNotes(notes: readonly Note[]): OverflowSummary {
  let count = 0;
  let first: Beat | null = null;
  for (const n of notes) {
    const half = n.w / 2;
    let bad = n.x - half < 0 || n.x + half > 255;
    if (!bad) {
      for (const s of n.segs) {
        const ax = n.x + s.x;
        if (ax - half < 0 || ax + half > 255) {
          bad = true;
          break;
        }
      }
    }
    if (bad) {
      count += 1;
      if (!first || Beat.compare(n.beat, first) < 0) first = n.beat;
    }
  }
  return { count, firstBeat: first };
}

/**
 * 同時刻に横幅が重なっているタップノーツの先頭拍を返す (EditorState+Meta.swift :: firstOverlapBeat)
 */
export function findFirstOverlapBeat(notes: readonly Note[], minGap = 1.0): Beat | null {
  const taps: { beat: Beat; left: number; right: number }[] = [];
  for (const n of notes) {
    if (isSlideNote(n) || isWipeNote(n)) continue;
    const half = n.w / 2;
    taps.push({ beat: n.beat, left: n.x - half, right: n.x + half });
  }
  taps.sort((a, b) => {
    const c = Beat.compare(a.beat, b.beat);
    return c !== 0 ? c : a.left - b.left;
  });
  let i = 0;
  while (i < taps.length) {
    const beat = taps[i].beat;
    let maxRight = taps[i].right;
    let j = i + 1;
    while (j < taps.length && taps[j].beat.equals(beat)) {
      if (taps[j].left - maxRight < minGap) return beat;
      maxRight = Math.max(maxRight, taps[j].right);
      j += 1;
    }
    i = j;
  }
  return null;
}

/**
 * 各スライドの中継点 (seg) 配列全体でタイミング (beat) が重複しているものを検出し、
 * 後ろに出現した中継点へ +1/65536 拍ずつ加算して一括修正するプランを計算する。
 * - 3点以上の重複や加算後の衝突も連番で回避する
 * - 始点 [0, 0, 1] 自体は重複対象に含めない (seg 同士の重複のみ対象)
 * - 非隣接の重複 (折り返し・逆走スライド等) も含め、スライド内すべての seg の beat を一意にする
 */
export function computeDuplicateSegBeatFixes(notes: readonly Note[]): DuplicateSegFixPlan {
  const STEP_DEN = 65_536; // 2^16
  const STEP_DEN_BIG = 65_536n;
  const MAX_EXACT_DEN_BIG = 1_099_511_627_776n; // 2^40 (Beat.ts :: commonDen upper bound)
  const MAX_SAFE_INT_BIG = BigInt(Number.MAX_SAFE_INTEGER);

  const gcdBig = (a: bigint, b: bigint): bigint => {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y !== 0n) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x === 0n ? 1n : x;
  };

  const canonicalParts = (b: Beat): { m: number; n: number; d: number; key: string } => {
    const d = Math.max(1, b.d);
    if (b.n === 0) {
      return { m: b.m, n: 0, d: 1, key: `${b.m}:0/1` };
    }
    let m0 = b.m;
    let rem = b.n;
    if (rem < 0 || rem >= d) {
      const q = Math.floor(rem / d);
      m0 += q;
      rem -= q * d;
    }
    if (rem === 0) {
      return { m: m0, n: 0, d: 1, key: `${m0}:0/1` };
    }
    const g = gcdInt(rem, d);
    const n0 = rem / g;
    const d0 = d / g;
    return { m: m0, n: n0, d: d0, key: `${m0}:${n0}/${d0}` };
  };

  const addStep = (m0: number, n0: number, d0: number, step: number): { beat: Beat; key: string } => {
    if (d0 === 1) {
      const q = Math.floor(step / STEP_DEN);
      const rem = step - q * STEP_DEN;
      const m1 = m0 + q;
      if (rem === 0) return { beat: new Beat(m1, 0, 1), key: `${m1}:0/1` };
      const g = gcdInt(rem, STEP_DEN);
      const n1 = rem / g;
      const d1 = STEP_DEN / g;
      return { beat: new Beat(m1, n1, d1), key: `${m1}:${n1}/${d1}` };
    }
    if (STEP_DEN % d0 === 0) {
      const scale = STEP_DEN / d0;
      const num = n0 * scale + step;
      const q = Math.floor(num / STEP_DEN);
      const rem = num - q * STEP_DEN;
      const m1 = m0 + q;
      if (rem === 0) return { beat: new Beat(m1, 0, 1), key: `${m1}:0/1` };
      const g = gcdInt(rem, STEP_DEN);
      const n1 = rem / g;
      const d1 = STEP_DEN / g;
      return { beat: new Beat(m1, n1, d1), key: `${m1}:${n1}/${d1}` };
    }
    const g = gcdInt(d0, STEP_DEN);
    const oddPart = d0 / g;
    const lBig = BigInt(oddPart) * STEP_DEN_BIG;
    const absM = BigInt(Math.abs(m0) + 1);
    if (lBig <= MAX_EXACT_DEN_BIG && absM * lBig <= MAX_SAFE_INT_BIG) {
      const fracBig = BigInt(n0) * BigInt(STEP_DEN / g) + BigInt(step) * BigInt(oddPart);
      const carry = fracBig / lBig;
      const remBig = fracBig % lBig;
      const m1 = m0 + Number(carry);
      if (remBig === 0n) return { beat: new Beat(m1, 0, 1), key: `${m1}:0/1` };
      const gg = gcdBig(remBig, lBig);
      const n1 = Number(remBig / gg);
      const d1 = Number(lBig / gg);
      return { beat: new Beat(m1, n1, d1), key: `${m1}:${n1}/${d1}` };
    }
    // 分母が極端に大きい非2冪分数のみ 1/65536 拍単位へ丸めてから step を加算する
    const baseNum = Math.round((n0 / d0) * STEP_DEN) + step;
    const q = Math.floor(baseNum / STEP_DEN);
    const rem = baseNum - q * STEP_DEN;
    const m1 = m0 + q;
    if (rem === 0) return { beat: new Beat(m1, 0, 1), key: `${m1}:0/1` };
    const rg = gcdInt(rem, STEP_DEN);
    const n1 = rem / rg;
    const d1 = STEP_DEN / rg;
    return { beat: new Beat(m1, n1, d1), key: `${m1}:${n1}/${d1}` };
  };

  const updates: DuplicateSegUpdate[] = [];
  let affectedSlides = 0;

  for (let ni = 0; ni < notes.length; ni++) {
    const segs = notes[ni].segs;
    if (segs.length < 2) continue;

    const seen = new Set<string>();
    const nextStep = new Map<string, number>();
    let slideChanged = false;

    for (let si = 0; si < segs.length; si++) {
      const base = canonicalParts(segs[si].beat);
      if (!seen.has(base.key)) {
        seen.add(base.key);
        continue;
      }
      let k = nextStep.get(base.key) ?? 1;
      let shifted = addStep(base.m, base.n, base.d, k);
      while (seen.has(shifted.key)) {
        k += 1;
        shifted = addStep(base.m, base.n, base.d, k);
      }
      seen.add(shifted.key);
      nextStep.set(base.key, k + 1);
      updates.push({ noteIdx: ni, segIdx: si, beat: shifted.beat });
      slideChanged = true;
    }

    if (slideChanged) affectedSlides += 1;
  }

  return { updates, affectedSlides };
}
