// Exact visual constants and colors verbatim from Swift sources (Renderers.swift, EditorView.swift, PanelIcons.swift, UIAdjust.swift, ReviewNotice.swift, GridSettingsDialog.swift)

/** Helper converting 0.0...1.0 RGB + optional alpha into CSS rgba string while preserving exact Swift literals */
export function rgba01(r: number, g: number, b: number, a = 1): string {
  return `rgba(${r * 255}, ${g * 255}, ${b * 255}, ${a})`;
}

/** Helper converting 0...255 RGB + optional alpha into CSS rgba string while preserving exact Swift literals */
export function rgba255(r: number, g: number, b: number, a = 1): string {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export const SwiftColors = {
  laneCyan: rgba255(45, 212, 191, 1),
  tapOuter: rgba01(0.220, 0.741, 0.973, 1),
  tapMid: rgba01(0.055, 0.455, 0.565, 1),
  tapCore: rgba01(0.878, 0.949, 0.996, 1),
  tapGlow: rgba01(0.220, 0.741, 0.973, 0.24),
  wipeOuter: rgba01(0.639, 0.902, 0.208, 1),
  wipeMid: rgba01(0.302, 0.486, 0.059, 1),
  wipeCore: rgba01(0.925, 0.988, 0.796, 1),
  wipeGlow: rgba01(0.639, 0.902, 0.208, 0.24),
  dotOuter: rgba255(224.0, 242.0, 254.0, 0.88),
  dotRing: rgba255(45.0, 212.0, 191.0, 0.68),
  dotCenter: rgba255(240.0, 253.0, 250.0, 0.96),
  ribbonFill: rgba01(0.550, 0.950, 0.920, 0.38),

  selTapOuter: rgba01(0.984, 0.443, 0.522, 1),
  selTapMid: rgba01(0.624, 0.071, 0.224, 1),
  selTapCore: rgba01(1.000, 0.894, 0.902, 1),
  selTapGlow: rgba01(0.984, 0.443, 0.522, 0.28),
  selWipeOuter: rgba01(0.961, 0.620, 0.043, 1),
  selWipeMid: rgba01(0.573, 0.251, 0.055, 1),
  selWipeCore: rgba01(0.996, 0.953, 0.780, 1),
  selWipeGlow: rgba01(0.961, 0.620, 0.043, 0.28),
  selDotOuter: rgba01(1.000, 0.894, 0.902, 0.90),
  selDotRing: rgba01(0.984, 0.443, 0.522, 0.72),
  selDotCenter: rgba01(1.000, 0.945, 0.949, 0.96),
  selRibbon: rgba01(0.984, 0.443, 0.522, 0.42),

  timePanel: rgba255(13.0, 19.0, 31.0, 0.68),
  panelBlue: rgba255(34.0, 211.0, 238.0, 1),

  playGlyphTint: rgba01(0.955, 0.955, 0.955, 1),

  stripFace: 'rgba(13, 19, 31, 0.72)',
  seekBar: rgba255(45.0, 212.0, 191.0, 0.92),
  seekCap: rgba255(34.0, 211.0, 238.0, 1),
} as const;

export const DesignScreen = {
  height: 820, // EditorView.swift :: DesignScreen.height
  compactThreshold: 0.62, // EditorView.swift :: DesignScreen.compactThreshold
  compactFontBoost: 1.45, // EditorView.swift :: DesignScreen.compactFontBoost
  scaleForHeight(h: number): number {
    return Math.max(h, 1) / this.height; // EditorView.swift :: DesignScreen.scale(forHeight:)
  },
  isCompact(h: number): boolean {
    return this.scaleForHeight(h) < this.compactThreshold; // EditorView.swift :: DesignScreen.isCompact(forHeight:)
  },
  hitLength(visual: number, scale: number, compact: boolean): number {
    if (!compact) return visual; // EditorView.swift :: DesignScreen.hitLength(_:scale:compact:)
    return Math.min(92, Math.max(visual, 31 / Math.max(scale, 0.2))); // EditorView.swift :: DesignScreen.hitLength(_:scale:compact:)
  },
} as const;

/**
 * ノーツ (タップ / ワイプ) の縦幅の倍率。見た目と当たり判定の両方に使う。
 * 100% が従来の大きさ (最小)、240% まで伸ばせる。
 * 下端 (タイミング線のすぐ上) は動かさず、上方向へ伸ばす。
 */
export const NoteHeightConstants = {
  min: 1.0,
  max: 2.4,
  step: 0.05,
  tapH: 11.5, // Renderers.swift :: LaneRenderer.tapH
  wipeHalfH: 6.0, // Renderers.swift :: LaneRenderer.drawWipe (h)
  barLift: 8.0, // Renderers.swift :: LaneRenderer.barLift
  hitHalfH: 14.0, // EditorState+Tools.swift :: noteHit tolerance 14

  clamp(v: number): number {
    if (!Number.isFinite(v)) return this.min;
    return Math.min(Math.max(v, this.min), this.max);
  },

  /** タップの高さ (px) */
  tapHeight(scale: number): number {
    return this.tapH * scale;
  },

  /** ワイプの半分の高さ (px) */
  wipeHalfHeight(scale: number): number {
    return this.wipeHalfH * scale;
  },

  /** ノーツの中心を、拍の線から上へ持ち上げる量 (下端の位置が変わらないようにする) */
  lift(isWipe: boolean, scale: number): number {
    const half = isWipe ? this.wipeHalfH : this.tapH / 2;
    return this.barLift + (scale - 1) * half;
  },

  /** 当たり判定の上下の半分の幅 (px) */
  hitHalf(scale: number): number {
    return this.hitHalfH * scale;
  },
} as const;

export const UIAdjustConstants = {
  stripWidthDefault: 145, // UIAdjust.swift :: UIAdjust.stripWidthDefault
  stripWidthMax: 145 * 3, // UIAdjust.swift :: UIAdjust.stripWidthMax
  panelWidthDefault: 58, // UIAdjust.swift :: UIAdjust.panelWidthDefault
  panelWidthMax: 58 * 3, // UIAdjust.swift :: UIAdjust.panelWidthMax
  panelWidthPhone: 82, // UIAdjust.swift :: UIAdjust.panelWidthPhone
  minLaneWidth: 360, // UIAdjust.swift :: UIAdjust.minLaneWidth
} as const;

export const SeekPanelConstants = {
  seekWidth: 66,
  labelWidth: 38,
  get totalWidth(): number {
    return this.seekWidth + this.labelWidth;
  },
} as const;

export const RightPanelConstants = {
  width: UIAdjustConstants.panelWidthDefault, // EditorView.swift :: RightPanel.width
  slotPitch: 68.5, // EditorView.swift :: RightPanel.slotPitch
  edgeInsetBase: 10.75, // EditorView.swift :: RightPanel.edgeInset
  bottomCount: 2, // EditorView.swift :: RightPanel.bottomCount
  sideGap: 10.8, // EditorView.swift :: RightPanel.sideGap
  labelGap: 12.4, // EditorView.swift :: RightPanel.labelGap
  popupBottomInset: 2.5, // EditorView.swift :: RightPanel.popupBottomInset
  compactEdgeExtra: 0, // スマホでは上下を削らず縦幅確保を優先し、角丸は右余白 (compactRightPad) で避ける
  compactRightPad: 14, // スマホ時に右端の角丸を避けるための右余白
  refIconHeight: 36, // PanelIcons.swift :: PanelIconView.refHeight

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
    const topCount = editing ? editTopCount : 6; // EditorView.swift :: RightPanel.basePitch (9 EDIT slots, 6 MAIN slots)
    return Math.min(this.slotPitch, (height - this.edgeInset(compact) * 2) / (topCount + this.bottomCount)); // EditorView.swift :: RightPanel.basePitch
  },

  iconScaleLimit(height: number, editing: boolean, compact: boolean, editTopCount = 9): number {
    const count = (editing ? editTopCount : 6) + this.bottomCount; // EditorView.swift :: RightPanel.iconScaleLimit
    const room = (height - this.edgeInset(compact) * 2) / count; // EditorView.swift :: RightPanel.iconScaleLimit
    const gap = this.basePitch(height, editing, compact, editTopCount) - this.refIconHeight; // EditorView.swift :: RightPanel.iconScaleLimit
    return Math.max(1, (room - gap) / this.refIconHeight); // EditorView.swift :: RightPanel.iconScaleLimit
  },

  effectiveIconScale(
    requested: number,
    height: number,
    editing: boolean,
    compact: boolean,
    editTopCount = 9
  ): number {
    return Math.max(1, Math.min(requested, this.iconScaleLimit(height, editing, compact, editTopCount))); // EditorView.swift :: RightPanel.effectiveIconScale
  },

  pitch(height: number, editing: boolean, compact = false, iconScale = 1, editTopCount = 9): number {
    const base = this.basePitch(height, editing, compact, editTopCount);
    return base + this.refIconHeight * Math.max(0, iconScale - 1); // EditorView.swift :: RightPanel.pitch
  },

  moreCenterY(height: number, compact = false, iconScale = 1, editTopCount = 9): number {
    return this.edgeInset(compact) + this.pitch(height, true, compact, iconScale, editTopCount) * 7.5; // EditorView.swift :: RightPanel.moreCenterY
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
  notchMargin: 8, // UIAdjust.swift :: StripButtonLayout.notchMargin
  bottomMargin: 8, // UIAdjust.swift :: StripButtonLayout.bottomMargin

  hit(k: number, compact: boolean, designScale: number): { width: number; height: number } {
    const vw = 39 * k; // UIAdjust.swift :: StripButtonLayout.hit
    const vh = 45 * k; // UIAdjust.swift :: StripButtonLayout.hit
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
    const visualH = 45 * k; // UIAdjust.swift :: StripButtonLayout.make
    const slack = (h.height - visualH) / 2; // UIAdjust.swift :: StripButtonLayout.make
    const top = compact ? 60 : 10.75; // UIAdjust.swift :: StripButtonLayout.make
    const gap = compact ? 4 : 12.25; // UIAdjust.swift :: StripButtonLayout.make
    const labelFont = (compact ? 17 : 10) * k; // UIAdjust.swift :: StripButtonLayout.make
    const labelBottom = top + h.height + gap + h.height + 3 + labelFont * 1.2; // UIAdjust.swift :: StripButtonLayout.make

    let fxTop = compact ? labelBottom + 4 : Math.max(159.5, labelBottom + 12); // UIAdjust.swift :: StripButtonLayout.make
    let jumped = false;
    if (band) {
      const visTop = fxTop + slack;
      const visBottom = visTop + visualH;
      if (visBottom > band[0] && visTop < band[1]) {
        fxTop = band[1] + this.notchMargin - slack; // UIAdjust.swift :: StripButtonLayout.make
        jumped = true;
      }
    }

    let fits = fxTop + slack + visualH <= DesignScreen.height - this.bottomMargin; // UIAdjust.swift :: StripButtonLayout.make
    if (band && labelBottom > band[0] - 2) fits = false; // UIAdjust.swift :: StripButtonLayout.make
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
    const want = Math.max(1, requested); // UIAdjust.swift :: StripButtonLayout.resolve
    let k = want;
    while (k > 1) {
      const res = this.make(k, compact, designScale, band);
      if (res.fits) {
        return { ...res.layout, limited: k < want - 0.005 }; // UIAdjust.swift :: StripButtonLayout.resolve
      }
      k -= 0.01; // UIAdjust.swift :: StripButtonLayout.resolve
    }
    const base = this.make(1, compact, designScale, band).layout;
    return { ...base, limited: want > 1.005 }; // UIAdjust.swift :: StripButtonLayout.resolve
  },
};

export function panelMenuFontCss(size: number, boost = 1): string {
  return `600 ${size * boost}px ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;
}

export function panelLabelFontCss(size: number, boost = 1): string {
  return `500 ${size * boost}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif`;
}
