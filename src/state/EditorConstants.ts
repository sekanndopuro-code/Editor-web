export function rgba01(r: number, g: number, b: number, a = 1): string {
  return `rgba(${r * 255}, ${g * 255}, ${b * 255}, ${a})`;
}

export function rgba255(r: number, g: number, b: number, a = 1): string {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export const SwiftColors = {

  laneCyan: rgba255(16.0, 185.0, 129.0, 1),
  tapOuter: rgba01(0.431, 0.906, 0.718, 1),
  tapMid: rgba01(0.020, 0.588, 0.412, 1),
  tapCore: rgba01(0.925, 0.992, 0.961, 1),
  tapGlow: rgba01(0.063, 0.725, 0.506, 0.20),
  wipeOuter: rgba01(0.969, 0.992, 0.290, 1),
  wipeMid: rgba01(0.580, 0.588, 0.290, 1),
  wipeCore: rgba01(1.000, 0.988, 0.773, 1),
  wipeGlow: rgba01(0.950, 0.950, 0.250, 0.22),
  dotOuter: rgba255(236.0, 253.0, 245.0, 0.88),
  dotRing: rgba255(52.0, 211.0, 153.0, 0.65),
  dotCenter: rgba255(240.0, 253.0, 250.0, 0.95),
  ribbonFill: rgba01(0.86, 0.98, 0.93, 0.36),

  selTapOuter: rgba01(1.000, 0.620, 0.660, 1),
  selTapMid: rgba01(0.760, 0.080, 0.220, 1),
  selTapCore: rgba01(1.000, 0.894, 0.902, 1),
  selTapGlow: rgba01(0.957, 0.247, 0.369, 0.24),
  selWipeOuter: rgba01(1.000, 0.400, 0.400, 1),
  selWipeMid: rgba01(0.620, 0.220, 0.220, 1),
  selWipeCore: rgba01(1.000, 0.840, 0.840, 1),
  selWipeGlow: rgba01(0.957, 0.247, 0.369, 0.24),
  selDotOuter: rgba01(1.000, 0.920, 0.920, 0.88),
  selDotRing: rgba01(0.957, 0.247, 0.369, 0.72),
  selDotCenter: rgba01(1.000, 0.940, 0.940, 0.95),
  selRibbon: rgba01(0.984, 0.443, 0.522, 0.42),

  timePanel: rgba255(24.0, 24.0, 27.0, 0.72),
  panelBlue: rgba255(16.0, 185.0, 129.0, 1),

  zoomButtonFill: rgba255(28.0, 28.0, 32.0, 0.86),
  playHexFill: rgba255(30.0, 30.0, 34.0, 0.90),
  playHexPressed: rgba255(16.0, 185.0, 129.0, 0.86),
  playGlyphTint: rgba01(0.96, 0.96, 0.96, 1),

  stripFace: 'rgba(18, 18, 20, 0.66)',
  seekBevel: rgba255(23.0, 22.0, 20.0, 1),
  seekBar: rgba255(52.0, 211.0, 153.0, 0.85),
  seekCap: rgba255(16.0, 185.0, 129.0, 1),
} as const;

export const DesignScreen = {
  height: 820,
  compactThreshold: 0.62,
  compactFontBoost: 1.45,
  scaleForHeight(h: number): number {
    return Math.max(h, 1) / this.height;
  },
  isCompact(h: number): boolean {
    return this.scaleForHeight(h) < this.compactThreshold;
  },
  hitLength(visual: number, scale: number, compact: boolean): number {
    if (!compact) return visual;
    return Math.min(92, Math.max(visual, 31 / Math.max(scale, 0.2)));
  },
} as const;

export const NoteHeightConstants = {
  min: 1.0,
  max: 2.4,
  step: 0.05,
  tapH: 11.5,
  wipeHalfH: 6.0,
  barLift: 8.0,
  hitHalfH: 14.0,

  clamp(v: number): number {
    if (!Number.isFinite(v)) return this.min;
    return Math.min(Math.max(v, this.min), this.max);
  },

  tapHeight(scale: number): number {
    return this.tapH * scale;
  },

  wipeHalfHeight(scale: number): number {
    return this.wipeHalfH * scale;
  },

  lift(isWipe: boolean, scale: number): number {
    const half = isWipe ? this.wipeHalfH : this.tapH / 2;
    return this.barLift + (scale - 1) * half;
  },

  hitHalf(scale: number): number {
    return this.hitHalfH * scale;
  },
} as const;

export const UIAdjustConstants = {
  stripWidthDefault: 145,
  stripWidthMax: 145 * 3,
  panelWidthDefault: 58,
  panelWidthMax: 58 * 3,
  panelWidthPhone: 82,
  minLaneWidth: 360,
} as const;

export const SeekPanelConstants = {
  seekWidth: 66,
  labelWidth: 38,
  get totalWidth(): number {
    return this.seekWidth + this.labelWidth;
  },
  hexCenterX: 60,
  playHexWidth: 100,
  playHexHeight: 86.6,
  playBorder: 2.8,
} as const;

export const RightPanelConstants = {
  width: UIAdjustConstants.panelWidthDefault,
  slotPitch: 68.5,
  edgeInsetBase: 10.75,
  bottomCount: 2,
  sideGap: 10.8,
  labelGap: 12.4,
  popupBottomInset: 2.5,
  compactEdgeExtra: 0,
  compactRightPad: 14,
  refIconHeight: 36,

  edgeInset(compact: boolean): number {
    return this.edgeInsetBase + (compact ? this.compactEdgeExtra : 0);
  },

  rightPad(compact: boolean): number {
    return compact ? this.compactRightPad : 0;
  },

  contentWidth(panelWidth: number, compact: boolean): number {
    return Math.max(this.width, panelWidth - this.rightPad(compact));
  },

  basePitch(height: number, editing: boolean, compact: boolean, editTopCount = 9): number {
    const topCount = editing ? editTopCount : 6;
    return Math.min(this.slotPitch, (height - this.edgeInset(compact) * 2) / (topCount + this.bottomCount));
  },

  iconScaleLimit(height: number, editing: boolean, compact: boolean, editTopCount = 9): number {
    const count = (editing ? editTopCount : 6) + this.bottomCount;
    const room = (height - this.edgeInset(compact) * 2) / count;
    const gap = this.basePitch(height, editing, compact, editTopCount) - this.refIconHeight;
    return Math.max(1, (room - gap) / this.refIconHeight);
  },

  effectiveIconScale(
    requested: number,
    height: number,
    editing: boolean,
    compact: boolean,
    editTopCount = 9
  ): number {
    return Math.max(1, Math.min(requested, this.iconScaleLimit(height, editing, compact, editTopCount)));
  },

  pitch(height: number, editing: boolean, compact = false, iconScale = 1, editTopCount = 9): number {
    const base = this.basePitch(height, editing, compact, editTopCount);
    return base + this.refIconHeight * Math.max(0, iconScale - 1);
  },

  moreCenterY(height: number, compact = false, iconScale = 1, editTopCount = 9): number {
    return this.edgeInset(compact) + this.pitch(height, true, compact, iconScale, editTopCount) * 7.5;
  },
} as const;

export interface StripButtonLayoutResult {
  scale: number;
  limited: boolean;
  jumped: boolean;
  minusTop: number;
  gap: number;
  labelFont: number;
  fxTop: number;
}

export const StripButtonLayout = {
  notchMargin: 8,
  bottomMargin: 8,

  hit(k: number, compact: boolean, designScale: number): { width: number; height: number } {
    const vw = 39 * k;
    const vh = 45 * k;
    return {
      width: Math.max(vw, DesignScreen.hitLength(vw, designScale, compact)),
      height: Math.max(vh, DesignScreen.hitLength(vh, designScale, compact)),
    };
  },

  make(
    k: number,
    compact: boolean,
    designScale: number,
    band: [number, number] | null
  ): { layout: StripButtonLayoutResult; fits: boolean } {
    const h = this.hit(k, compact, designScale);
    const visualH = 45 * k;
    const slack = (h.height - visualH) / 2;
    const top = compact ? 60 : 10.75;
    const gap = compact ? 4 : 12.25;
    const labelFont = (compact ? 17 : 10) * k;
    const labelBottom = top + h.height + gap + h.height + 3 + labelFont * 1.2;

    let fxTop = compact ? labelBottom + 4 : Math.max(159.5, labelBottom + 12);
    let jumped = false;
    if (band) {
      const visTop = fxTop + slack;
      const visBottom = visTop + visualH;
      if (visBottom > band[0] && visTop < band[1]) {
        fxTop = band[1] + this.notchMargin - slack;
        jumped = true;
      }
    }

    let fits = fxTop + slack + visualH <= DesignScreen.height - this.bottomMargin;
    if (band && labelBottom > band[0] - 2) fits = false;
    return {
      layout: { scale: k, limited: false, jumped, minusTop: top, gap, labelFont, fxTop },
      fits,
    };
  },

  resolve(
    requested: number,
    compact: boolean,
    designScale: number,
    band: [number, number] | null
  ): StripButtonLayoutResult {
    const want = Math.max(1, requested);
    let k = want;
    while (k > 1) {
      const res = this.make(k, compact, designScale, band);
      if (res.fits) {
        return { ...res.layout, limited: k < want - 0.005 };
      }
      k -= 0.01;
    }
    const base = this.make(1, compact, designScale, band).layout;
    return { ...base, limited: want > 1.005 };
  },
};

export function panelMenuFontCss(size: number, boost = 1): string {

  return `${size * boost}px "DIN Condensed", "DINCondensed-Bold", "Arial Narrow", sans-serif`;
}

export function panelLabelFontCss(size: number, boost = 1): string {

  return `${size * boost}px "Avenir Next Condensed", "AvenirNextCondensed-Medium", "Arial Narrow", sans-serif`;
}
