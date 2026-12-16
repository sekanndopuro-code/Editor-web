// Slide mode perspective projection & HUD layout constants.
// Ported from Sources/TestPlay/SlideLayout.swift (including exact 3D projection matrix for WebGL2).

export interface SlidePoint {
  x: number;
  y: number;
}

export class SlidePlane {
  static readonly judgeY = 0.886;
  static readonly vanishY = -0.3688;
  static readonly invGap0 = 0.7969;
  static readonly invGapSlope = 0.001998;
  static readonly halfWidthAtJudge = 0.5135;

  static readonly planeHeight = 1080.0;
  static readonly windowP = 632.5;
  static readonly tiltScale = 0.7;

  readonly width: number;
  readonly height: number;
  readonly fieldWidth: number;
  readonly unit: number;
  private readonly kx: number;

  constructor(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.fieldWidth = (SlidePlane.planeHeight * this.width) / this.height;
    this.unit = this.height / SlidePlane.planeHeight;
    this.kx = (2 * SlidePlane.halfWidthAtJudge * SlidePlane.invGap0) / SlidePlane.planeHeight;
  }

  private d(Y: number): number {
    return SlidePlane.invGap0 + SlidePlane.invGapSlope * Y;
  }

  /** Plane (X, Y where Y=0 is judge line, upward positive) -> screen (x, y) */
  screen(X: number, Y: number): SlidePoint {
    const dd = this.d(Y);
    return {
      x: this.width * 0.5 + ((X - this.fieldWidth * 0.5) * this.kx * this.height) / dd,
      y: this.height * (SlidePlane.vanishY + 1 / dd),
    };
  }

  horizontalScale(Y: number): number {
    return (this.kx * this.height) / this.d(Y);
  }

  /**
   * Column-major 4x4 projection matrix for WebGL2 vertex shader:
   * `gl_Position = u_proj * vec4(lx, ly, 0.0, 1.0)` maps layer coords `(lx = X, ly = 1080 - Y)`
   * directly to WebGL NDC `[-1, 1] x [-1, 1]` (Y upward), matching `screen(X, Y)` exactly.
   * Ported verbatim from SlideLayout.swift :: SlidePlane.metalProjectionMatrix.
   */
  projectionMatrix3D(): Float32Array {
    const W = this.width;
    const H = this.height;
    const m = SlidePlane.invGapSlope;
    const g0 = SlidePlane.invGap0 + SlidePlane.planeHeight * m;
    const kxH = this.kx * H;
    const vy = SlidePlane.vanishY;

    const a0 = kxH;
    const a1 = 0.0;
    const a3 = 0.0;
    const a4 = -(W * 0.5) * m;
    const a5 = -H * vy * m;
    const a7 = -m;
    const a12 = (W * 0.5) * g0 - kxH * this.fieldWidth * 0.5;
    const a13 = H * (vy * g0 + 1.0);
    const a15 = g0;

    const invW2 = 2.0 / Math.max(W, 1.0);
    const invH2 = 2.0 / Math.max(H, 1.0);

    // Column-major order for GLSL mat4
    return new Float32Array([
      invW2 * a0 - a3, a3 - invH2 * a1, 0, a3,
      invW2 * a4 - a7, a7 - invH2 * a5, 0, a7,
      0, 0, 1, 0,
      invW2 * a12 - a15, a15 - invH2 * a13, 0, a15,
    ]);
  }

  /**
   * Column-major 4x4 orthographic matrix mapping screen coords (0..W, 0..H, Y-down) to WebGL NDC.
   */
  orthoMatrix2D(): Float32Array {
    const sx = 2.0 / Math.max(this.width, 1.0);
    const sy = -2.0 / Math.max(this.height, 1.0);
    return new Float32Array([
      sx, 0, 0, 0,
      0, sy, 0, 0,
      0, 0, 1, 0,
      -1, 1, 0, 1,
    ]);
  }
}

export const SlideFrame = {
  barWidth: 175.0,
  barInset: 23.0,
  wipeHeight: 37.0,
  wipeImagePx: 46.0,
} as const;

export const SlideScroll = {
  basePlaneScale: SlidePlane.planeHeight / SlidePlane.windowP,
  speedFactor(n: number): number {
    return Math.exp(n * 0.05) * SlidePlane.tiltScale;
  },
  planeUnitsPerP(n: number): number {
    return SlideScroll.speedFactor(n) * SlideScroll.basePlaneScale;
  },
  spawnDistance(n: number): number {
    return SlidePlane.windowP / SlideScroll.speedFactor(n);
  },
} as const;

export const SlideHUD = {
  number: { glyphScale: 0.443, pitch: 16.8 },
  combo: { glyphScale: 0.4, pitch: 55.8 },
  scoreY: 98.5,
  comboY: 136.0,
  accY: 177.3,
  glyphIndex(ch: string): number | null {
    if (ch >= '0' && ch <= '9') return ch.charCodeAt(0) - 48;
    if (ch === '%') return 10;
    if (ch === '.') return 11;
    if (ch === '-') return 12;
    return null;
  },
  indices(text: string): number[] {
    const out: number[] = [];
    for (let i = 0; i < text.length; i++) {
      const idx = SlideHUD.glyphIndex(text[i]);
      if (idx !== null) out.push(idx);
    }
    return out;
  },
  glyphCenterX(index: number, count: number, pitch: number): number {
    return (index - (count - 1) / 2) * pitch;
  },
} as const;

export const SlideJudgeText = {
  frame(grade: number): number {
    if (grade === 2) return 0;
    if (grade === 4) return 1;
    if (grade === 8) return 2;
    return 3;
  },
  size: { w: 575.0, h: 150.0 },
  centerY: 100.0,
} as const;

export const SlideHitLight = {
  size2: { w: 900.0, h: 600.0 },
  size: { w: 900.0, h: 900.0 },
  visualScale: 0.52,
  offsetY2D: 4.0,
  frameMs2: 24.0,
  frameMs: 16.67,
  count2: 13,
  count: 16,
  holdLoopFrom: 5,
} as const;
