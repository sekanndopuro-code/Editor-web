// EditorView.swift :: DesignCanvas / FrameCanvas / EditorBackground / StripView / SeekPanel / LaneView / LaneWidthSlider / PopupLayer / EditorView
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SongPCM, unlockAudioContext } from '../audio/AudioEngine';
import { BACKGROUND_MAX_LONG_SIDE, prepareBackgroundImage } from '../core/ImageNormalize';
import { detectFileKind, pickMediaForChart, unpackMCZ } from '../core/MCZArchive';
import { drawAudioVisuals } from '../canvas/LaneAudioVisuals';
import { LaneRenderer } from '../canvas/LaneRenderer';
import { SeekRenderer, StripRenderer, TimeLabelRenderer } from '../canvas/StripAndSeekRenderer';
import {
  DesignScreen,
  RightPanelConstants,
  SeekPanelConstants,
  StripButtonLayout,
  SwiftColors,
  UIAdjustConstants,
  panelLabelFontCss,
  panelMenuFontCss,
} from '../state/EditorConstants';
import { EditorState, LaneGeo } from '../state/EditorState';
import { GridSettingsDialog } from './GridSettingsDialog';
import {
  MoreMenuIcon,
  type MoreMenuIconKind,
  PlayGlyph,
} from './PanelIcons';
import { ReviewNoticeLayer } from './ReviewNotice';
import { BPMDetectOverlay } from './BPMDetectOverlay';
import { acquireWakeLock, releaseWakeLock } from '../utils/wakeLock';
import { RightPanel } from './RightPanel';
import { AdvPanel, PluginDialogLayer } from './PluginPanel';
import { SidePanelLayer } from './SideWindow';
import { TouchEffectLayer } from './TouchEffectLayer';
import { UIAdjustLayer } from './UIAdjustLayer';
import { TestStartDialog } from '../testplay/TestStartDialog';
import TestPlayScreen from '../testplay/TestPlayScreen';

class TestPlayErrorBoundary extends React.Component<
  { onClose: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onClose: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 120,
            backgroundColor: '#000000',
            color: '#ffffff',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            padding: 24,
            fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 18, fontWeight: 600 }}>テストプレイの起動に失敗しました</div>
          <button
            type="button"
            onClick={this.props.onClose}
            style={{
              height: 40,
              padding: '0 22px',
              borderRadius: 10,
              border: '1px solid rgba(255, 255, 255, 0.35)',
              background: 'rgba(255, 255, 255, 0.12)',
              color: '#ffffff',
              fontSize: 15,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            エディタへ戻る
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Popup layout constants from EditorView.swift
const POPUP_WIDTH = 57.8; // EditorView.swift :: EditorView.popupWidth
const POPUP_ROW_HEIGHT = 51.6; // EditorView.swift :: EditorView.popupRowHeight
const POPUP_PAD = 10.4; // EditorView.swift :: EditorView.popupPad
const MORE_WIDTH = 275; // EditorView.swift :: EditorView.moreWidth
const MORE_ROW_HEIGHT = 45.6; // EditorView.swift :: EditorView.moreRowHeight
const MORE_PAD = 2; // EditorView.swift :: EditorView.morePad
const MORE_TEXT_X = 54.5; // EditorView.swift :: EditorView.moreTextX
const MORE_TOP_ABOVE_BUTTON = 263; // EditorView.swift :: EditorView.moreTopAboveButton
const MORE_ROW_COUNT = 10; // EditorView.swift :: EditorView.moreRowCount
const REVIEW_PAD = 4;
const REVIEW_ROW_COUNT = 2;

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, [contenteditable="true"]'));
}

/**
 * Suppresses iPadOS Safari's native long-press text-selection magnifying loupe ("虫眼鏡")
 * and callout menu on interactive canvas / drag surfaces. CSS `user-select: none` and
 * `touch-action: none` alone do not stop UIKit's gesture recognizer on PointerEvent-only
 * surfaces; a non-passive `touchstart`/`touchmove` `preventDefault()` cancels it while
 * leaving PointerEvents (`pointerdown`/`pointermove`/`pointerup`) intact.
 */
function useSuppressSafariLoupe(
  ref: React.RefObject<HTMLElement | null>,
  options?: { skipButtons?: boolean }
): void {
  const skipButtons = options?.skipButtons ?? false;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onTouchStart = (e: TouchEvent) => {
      if (skipButtons && e.target instanceof Element && e.target.closest('button')) {
        return;
      }
      if (document.activeElement && isTextEditableTarget(document.activeElement)) {
        (document.activeElement as HTMLElement).blur();
      }
      if (e.cancelable) e.preventDefault();
    };
    const onTouchMove = (e: TouchEvent) => {
      if (skipButtons && e.target instanceof Element && e.target.closest('button')) {
        return;
      }
      if (e.cancelable) e.preventDefault();
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('contextmenu', onContextMenu);
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('contextmenu', onContextMenu);
    };
  }, [ref, skipButtons]);
}

// MARK: - FrameCanvas (EditorView.swift :: FrameCanvas)

const FrameCanvas: React.FC<{
  state: EditorState;
  width: number;
  height: number;
  designScale: number;
  maxDpr?: number;
  paintKey?: () => string;
  draw: (ctx: CanvasRenderingContext2D, size: { width: number; height: number }) => void;
}> = ({ state, width, height, designScale, maxDpr, paintKey, draw }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const paintKeyRef = useRef(paintKey);
  paintKeyRef.current = paintKey;
  const lastKeyRef = useRef<string | null>(null);
  const dprCap = maxDpr !== undefined ? Math.min(state.renderDprCap, maxDpr) : state.renderDprCap;

  const isTestPlayOpen = state.testLaunch !== null;

  // Release canvas backing store immediately on unmount (e.g. toggling spectrogram OFF on iPhone Safari).
  useEffect(() => {
    return () => {
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  // Release hidden editor canvas backing stores while fullscreen TestPlay is active
  // to reduce peak GPU/RAM memory pressure on iPhone/iPad Safari.
  useEffect(() => {
    if (!isTestPlayOpen) return;
    const canvas = canvasRef.current;
    if (canvas && (canvas.width !== 0 || canvas.height !== 0)) {
      canvas.width = 0;
      canvas.height = 0;
      lastKeyRef.current = null;
    }
  }, [isTestPlayOpen]);

  const paint = useCallback(() => {
    if (state.testLaunch !== null) return;
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0) return;
    // 描画解像度の上限 (SETTING「描画の細かさ」)。端末の倍率がそれ以下ならそのまま。
    // iPad などの縮小表示 (designScale < 1) で 1.0 未満にぼやけないようにしつつ、
    // 物理ピクセル解像度 (deviceDpr * designScale) を超える過剰描画を防ぐ。
    const deviceDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const dpr = Math.min(deviceDpr, dprCap);
    const targetScale = dpr * Math.max(1, designScale);
    let backingScale =
      designScale < 1 ? Math.max(1, Math.min(deviceDpr * designScale, targetScale)) : targetScale;
    // Hard safety cap against Safari WebKit canvas OOM crashes on transient layout spikes
    const MAX_CANVAS_SIDE = 4096;
    const MAX_CANVAS_PIXELS = 12_000_000;
    const maxScaleBySide = Math.min(MAX_CANVAS_SIDE / width, MAX_CANVAS_SIDE / height);
    const maxScaleByArea = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
    const clampedScale = Math.min(backingScale, maxScaleBySide, maxScaleByArea);
    if (Number.isFinite(clampedScale) && clampedScale > 0) {
      backingScale = clampedScale;
    }
    const pw = Math.max(1, Math.min(MAX_CANVAS_SIDE, Math.round(width * backingScale)));
    const ph = Math.max(1, Math.min(MAX_CANVAS_SIDE, Math.round(height * backingScale)));
    const resized = canvas.width !== pw || canvas.height !== ph;
    if (resized) {
      canvas.width = pw;
      canvas.height = ph;
      lastKeyRef.current = null;
    }
    const keyFn = paintKeyRef.current;
    if (keyFn) {
      const nextKey = `${pw}x${ph}|${keyFn()}`;
      if (!resized && nextKey === lastKeyRef.current) return;
      lastKeyRef.current = nextKey;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(backingScale, 0, 0, backingScale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    drawRef.current(ctx, { width, height });
  }, [state, width, height, designScale, dprCap]);

  useEffect(() => {
    if (!isTestPlayOpen) paint();
    return state.subscribeFrame(() => {
      paint();
    });
  }, [state, paint, isTestPlayOpen]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width,
        height,
        display: 'block',
        pointerEvents: 'none',
      }}
    />
  );
};

// MARK: - EditorBackground (EditorView.swift :: EditorBackground)

const EditorBackground: React.FC<{ state: EditorState }> = ({ state }) => (
  <div
    style={{
      position: 'absolute',
      inset: 0,
      backgroundColor: '#000000', // EditorView.swift :: EditorBackground
      pointerEvents: 'none',
      overflow: 'hidden',
    }}
  >
    {state.bgUrl && (
      <>
        <img
          src={state.bgUrl}
          alt=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: `rgba(0, 0, 0, ${state.bgDim})`, // EditorView.swift :: EditorBackground
          }}
        />
      </>
    )}
  </div>
);

// MARK: - ZoomButton & FXButton

const ZoomButton: React.FC<{
  isPlus: boolean;
  scale: number;
  compact: boolean;
  designScale: number;
  onClick: () => void;
}> = ({ isPlus, scale, compact, designScale, onClick }) => {
  const hit = StripButtonLayout.hit(scale, compact, designScale);
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      style={{
        width: hit.width,
        height: hit.height,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        background: 'transparent',
        border: 'none',
        padding: 0,
        cursor: 'pointer',
      }}
    >
      <div
        style={{
          position: 'relative',
          marginLeft: 4 * scale,
          width: 38,
          height: 42,
          borderRadius: 10,
          backgroundColor: 'rgba(15, 23, 42, 0.86)',
          border: '1.5px solid rgba(148, 163, 184, 0.38)',
          boxShadow: '0 3px 10px rgba(0, 0, 0, 0.35)',
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transform: `scale(${scale})`,
          transformOrigin: 'left center',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: 18,
            height: 18,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <div style={{ width: 18, height: 2.8, borderRadius: 1.4, backgroundColor: '#f8fafc' }} />
          {isPlus && (
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: 2.8,
                height: 18,
                borderRadius: 1.4,
                backgroundColor: '#f8fafc',
                transform: 'translate(-50%, -50%)',
              }}
            />
          )}
        </div>
      </div>
    </button>
  );
};

const FXButton: React.FC<{
  isOn: boolean;
  scale: number;
  compact: boolean;
  designScale: number;
  fontBoost: number;
  onClick: () => void;
}> = ({ isOn, scale, compact, designScale, fontBoost, onClick }) => {
  const hit = StripButtonLayout.hit(scale, compact, designScale);
  const accentCyan = '#22D3EE';
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      style={{
        width: hit.width,
        height: hit.height,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        background: 'transparent',
        border: 'none',
        padding: 0,
        cursor: 'pointer',
      }}
    >
      <div
        style={{
          position: 'relative',
          marginLeft: 4 * scale,
          width: 38,
          height: 42,
          borderRadius: 10,
          backgroundColor: isOn ? 'rgba(34, 211, 238, 0.22)' : 'rgba(15, 23, 42, 0.86)',
          border: isOn ? `1.5px solid ${accentCyan}` : '1.5px solid rgba(148, 163, 184, 0.38)',
          boxShadow: isOn ? '0 0 12px rgba(34, 211, 238, 0.25)' : '0 3px 10px rgba(0, 0, 0, 0.35)',
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transform: `scale(${scale})`,
          transformOrigin: 'left center',
        }}
      >
        {isOn && (
          <span
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              width: 5,
              height: 5,
              borderRadius: 2.5,
              backgroundColor: accentCyan,
            }}
          />
        )}
        <span
          style={{
            font: panelMenuFontCss(16, Math.min(fontBoost, 1.2)),
            fontWeight: 700,
            color: isOn ? accentCyan : '#f8fafc',
            lineHeight: 1,
            pointerEvents: 'none',
          }}
        >
          FX
        </span>
      </div>
    </button>
  );
};

// MARK: - StripView (EditorView.swift :: StripView)

const StripView: React.FC<{
  state: EditorState;
  designHeight: number;
  designScale: number;
  compact: boolean;
  fontBoost: number;
  widthOverride?: number;
}> = ({ state, designHeight, designScale, compact, fontBoost, widthOverride }) => {
  const stripWidth = widthOverride ?? state.stripWidth;
  const dragRef = useRef<{ pointerId: number; startY: number; origin: number; scrollBeats: number } | null>(null);
  const stripElRef = useRef<HTMLDivElement | null>(null);
  const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelHandlerRef.current = (e: WheelEvent) => {
    e.preventDefault();
    if (state.isPlaying) state.pause();
    if (state.bpmDetectMode) {
      const pps = designHeight / Math.max(0.05, state.bpmDetect.visibleSec);
      state.setBPMDetectViewSec(state.bpmDetect.viewSec - e.deltaY / designScale / pps);
      return;
    }
    const ppb = designHeight / state.stripScrollBeats;
    state.scrollViewBeat(state.viewBeat - e.deltaY / designScale / ppb);
  };

  useEffect(() => {
    const el = stripElRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => wheelHandlerRef.current(e);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  useSuppressSafariLoupe(stripElRef, { skipButtons: true });

  const layout = StripButtonLayout.resolve(
    state.stripWidth / UIAdjustConstants.stripWidthDefault,
    compact,
    designScale,
    null
  );

  return (
    <div
      ref={stripElRef}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (dragRef.current !== null) return;
        if (state.isPlaying) state.pause();
        dragRef.current = {
          pointerId: e.pointerId,
          startY: e.clientY,
          origin: state.bpmDetectMode ? state.bpmDetect.viewSec : state.viewBeat,
          scrollBeats: state.bpmDetectMode ? Math.max(0.05, state.bpmDetect.visibleSec) : state.stripScrollBeats,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore Safari pointer capture edge cases
        }
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        const dyDesign = (e.clientY - d.startY) / designScale;
        if (dyDesign === 0) return;
        const ppb = designHeight / d.scrollBeats;
        if (state.bpmDetectMode) {
          state.setBPMDetectViewSec(d.origin + dyDesign / ppb);
        } else {
          state.scrollViewBeat(d.origin + dyDesign / ppb);
        }
      }}
      onPointerUp={(e) => {
        if (dragRef.current?.pointerId === e.pointerId) {
          dragRef.current = null;
        }
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore Safari pointer capture release errors
        }
      }}
      onPointerCancel={(e) => {
        if (dragRef.current?.pointerId === e.pointerId) {
          dragRef.current = null;
        }
      }}
      onLostPointerCapture={(e) => {
        if (dragRef.current?.pointerId === e.pointerId) {
          dragRef.current = null;
        }
      }}
      style={{
        position: 'relative',
        zIndex: 1, // EditorView.swift :: EditorView (above LaneView)
        width: stripWidth,
        height: designHeight,
        overflow: 'hidden',
        flexShrink: 0,
        touchAction: 'none',
      }}
    >
      <FrameCanvas
        state={state}
        width={stripWidth}
        height={designHeight}
        designScale={designScale}
        paintKey={() => {
          const isBpm = state.bpmDetectMode;
          const pos = isBpm ? state.currentSec() : state.currentBeat();
          const span = isBpm ? state.bpmDetect.visibleSec : state.stripBeats;
          return `${isBpm ? 1 : 0}|${pos.toFixed(4)}|${span.toFixed(4)}|${state.snapDen}|${state.compactLayout ? 1 : 0}`;
        }}
        draw={(ctx, size) => StripRenderer.draw(ctx, size, state)}
      />

      {/* Zoom - / + buttons and Zoom label */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: layout.minusTop,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
        }}
      >
        <ZoomButton
          isPlus={false}
          scale={layout.scale}
          compact={compact}
          designScale={designScale}
          onClick={() => state.zoomOut()}
        />
        <div style={{ height: layout.gap }} />
        <ZoomButton
          isPlus={true}
          scale={layout.scale}
          compact={compact}
          designScale={designScale}
          onClick={() => state.zoomIn()}
        />
        <div
          style={{
            marginLeft: 4 * layout.scale, // EditorView.swift :: StripView
            marginTop: 3, // EditorView.swift :: StripView
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: layout.labelFont,
            color: 'rgba(255, 255, 255, 0.7)', // EditorView.swift :: StripView
            lineHeight: 1.1,
            pointerEvents: 'none',
          }}
        >
          Zoom {state.zoomLabel}
        </div>
      </div>

      {/* FX button */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: layout.fxTop,
        }}
      >
        <FXButton
          isOn={state.fxMode}
          scale={layout.scale}
          compact={compact}
          designScale={designScale}
          fontBoost={fontBoost}
          onClick={() => state.toggleFX()}
        />
      </div>
    </div>
  );
};

// MARK: - SeekPanel + PlayToggleButton (EditorView.swift :: SeekPanel / SeekView / PlayToggleButton)

const SeekPanel: React.FC<{
  state: EditorState;
  designHeight: number;
  designScale: number;
}> = ({ state, designHeight, designScale }) => {
  const [seeking, setSeeking] = useState(false);
  const [pressed, setPressed] = useState(false);
  const seekDivRef = useRef<HTMLDivElement | null>(null);
  const seekPointerIdRef = useRef<number | null>(null);
  const playPointerIdRef = useRef<number | null>(null);

  const H = designHeight;
  const btnH = Math.min(H / 5, Math.max(60, H - 340));
  const btnW = SeekPanelConstants.totalWidth - 2;
  const playWidth = 76;
  const playHeight = 56;
  const playOffsetX = 56 - btnW / 2;
  useSuppressSafariLoupe(seekDivRef);

  const updateSeekFromClientY = (clientY: number) => {
    const el = seekDivRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const localY = (clientY - rect.top) / designScale;
    const regionTop = SeekRenderer.touchTopPad;
    const regionBottom = Math.max(regionTop + 1, H - SeekRenderer.touchBottomPad);
    const f = 1.0 - (localY - regionTop) / (regionBottom - regionTop); // Aligned with SeekRenderer.yOf
    state.seek(f);
  };

  return (
    <div
      style={{
        position: 'relative',
        zIndex: 1, // EditorView.swift :: EditorView (above LaneView)
        width: SeekPanelConstants.totalWidth,
        height: designHeight,
        flexShrink: 0,
      }}
    >
      <div style={{ display: 'flex', width: '100%', height: '100%' }}>
        <div
          ref={seekDivRef}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (seekPointerIdRef.current !== null) return;
            seekPointerIdRef.current = e.pointerId;
            setSeeking(true);
            state.seekBegin();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore Safari pointer capture edge cases
            }
            updateSeekFromClientY(e.clientY);
          }}
          onPointerMove={(e) => {
            if (seekPointerIdRef.current !== e.pointerId) return;
            updateSeekFromClientY(e.clientY);
          }}
          onPointerUp={(e) => {
            if (seekPointerIdRef.current === e.pointerId) {
              seekPointerIdRef.current = null;
              setSeeking(false);
              state.seekEnd();
            }
            try {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            } catch {
              // Ignore Safari pointer capture release errors
            }
          }}
          onPointerCancel={(e) => {
            if (seekPointerIdRef.current === e.pointerId) {
              seekPointerIdRef.current = null;
              setSeeking(false);
              state.seekEnd();
            }
          }}
          onLostPointerCapture={(e) => {
            if (seekPointerIdRef.current === e.pointerId) {
              seekPointerIdRef.current = null;
              setSeeking(false);
              state.seekEnd();
            }
          }}
          style={{
            width: SeekPanelConstants.seekWidth,
            height: H,
            overflow: 'hidden',
            cursor: 'ns-resize',
            touchAction: 'none',
          }}
        >
          <FrameCanvas
            state={state}
            width={SeekPanelConstants.seekWidth}
            height={H}
            designScale={designScale}
            paintKey={() => {
              const span = Math.max(1.0, state.totalSec - state.minSec);
              const pyQuant = Math.round(((state.currentSec() - state.minSec) / span) * H * 2);
              return `${pyQuant}|${state.minSec.toFixed(2)}|${state.totalSec.toFixed(2)}|${state.chart.notesRevision}|${state.chartTimingRevision}`;
            }}
            draw={(ctx, size) => SeekRenderer.draw(ctx, size, state)}
          />
        </div>
        <div style={{ width: SeekPanelConstants.labelWidth, height: H, pointerEvents: 'none' }}>
          <FrameCanvas
            state={state}
            width={SeekPanelConstants.labelWidth}
            height={H}
            designScale={designScale}
            paintKey={() => {
              const cur = state.currentSec();
              // Throttle time-label redraws to ~20fps during playback to keep low-end Android UI threads responsive
              const curKey = state.isPlaying ? String(Math.floor(cur * 20)) : state.timeString(cur);
              return `${state.compactLayout ? 1 : 0}|${state.timeString(state.totalSec)}|${curKey}`;
            }}
            draw={(ctx, size) => TimeLabelRenderer.draw(ctx, size, state)}
          />
        </div>
      </div>

      {/* PlayToggleButton */}
      <div
        onPointerDown={(e) => {
          if (seeking) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.stopPropagation();
          if (playPointerIdRef.current === null) {
            playPointerIdRef.current = e.pointerId;
            setPressed(true);
            state.togglePlay();
          }
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore Safari pointer capture edge cases
          }
        }}
        onPointerUp={(e) => {
          if (playPointerIdRef.current === e.pointerId) {
            playPointerIdRef.current = null;
            setPressed(false);
          }
          state.nudgeAudioFromGesture();
          try {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          } catch {
            // Ignore Safari pointer capture release errors
          }
        }}
        onClick={() => {
          state.nudgeAudioFromGesture();
        }}
        onPointerCancel={(e) => {
          if (playPointerIdRef.current === e.pointerId) {
            playPointerIdRef.current = null;
            setPressed(false);
          }
        }}
        onLostPointerCapture={(e) => {
          if (playPointerIdRef.current === e.pointerId) {
            playPointerIdRef.current = null;
            setPressed(false);
          }
        }}
        style={{
          position: 'absolute',
          left: 0,
          top: H / 2 - btnH / 2,
          width: btnW,
          height: btnH,
          opacity: seeking ? 0 : 1,
          transition: 'opacity 0.12s ease-out',
          pointerEvents: seeking ? 'none' : 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          touchAction: 'none',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: playWidth,
            height: playHeight,
            borderRadius: 16,
            backgroundColor: state.isPlaying
              ? pressed
                ? 'rgba(34, 211, 238, 0.34)'
                : 'rgba(34, 211, 238, 0.22)'
              : pressed
                ? 'rgba(15, 23, 42, 0.94)'
                : 'rgba(15, 23, 42, 0.84)',
            border: state.isPlaying
              ? '1.5px solid #22D3EE'
              : '1.5px solid rgba(226, 232, 240, 0.45)',
            boxShadow: state.isPlaying
              ? '0 4px 16px rgba(34, 211, 238, 0.28)'
              : '0 4px 14px rgba(0, 0, 0, 0.45)',
            boxSizing: 'border-box',
            transform: `translateX(${playOffsetX}px)`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <div style={{ transform: 'scale(0.82)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <PlayGlyph isPlaying={state.isPlaying} />
          </div>
        </div>
      </div>
    </div>
  );
};

// MARK: - LaneWidthSlider (EditorView.swift :: LaneWidthSlider)

const WIDTH_TOUCH_HEIGHT = 60; // EditorView.swift :: LaneWidthSlider.touchHeight
const WIDTH_BAR_HEIGHT = 18; // EditorView.swift :: LaneWidthSlider.barHeight
const WIDTH_BAR_BOTTOM = 19; // EditorView.swift :: LaneWidthSlider.barBottom

const LaneWidthSlider: React.FC<{
  state: EditorState;
  laneWidth: number;
  designHeight: number;
  designScale: number;
}> = ({ state, laneWidth, designHeight, designScale }) => {
  const g = new LaneGeo(laneWidth, designHeight, 0, 1);
  // 判定線 (playY) より下をすべて幅スライダーの当たり判定にする
  const touchHeight = Math.max(WIDTH_TOUCH_HEIGHT, designHeight - g.playY);
  const trackL = g.trackL;
  const trackW = g.trackW;
  const value = state.snapWidth(state.widthUnits);
  const hx = trackL + (value / 255.0) * trackW;

  const grabRef = useRef<{ pointerId: number; offset: number } | null>(null);
  const activeAreaRef = useRef<HTMLDivElement | null>(null);
  useSuppressSafariLoupe(activeAreaRef);

  const toLocalX = (clientX: number): number => {
    const el = activeAreaRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return (clientX - rect.left) / designScale;
  };

  return (
    <div
      ref={activeAreaRef}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        if (grabRef.current !== null) return;
        const lx = toLocalX(e.clientX);
        const tx = trackL + (state.snapWidth(state.widthUnits) / 255.0) * trackW;
        const offset = Math.abs(lx - tx) <= 26 ? tx - lx : 0; // EditorView.swift :: LaneWidthSlider (26pt)
        grabRef.current = { pointerId: e.pointerId, offset };
        state.widthSliderBegan();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore Safari pointer capture edge cases
        }
        const u = Math.round(((lx + offset - trackL) / trackW) * 255.0);
        const nv = Math.min(255, Math.max(1, u));
        if (nv !== state.snapWidth(state.widthUnits)) state.widthSliderMoved(nv);
      }}
      onPointerMove={(e) => {
        const g = grabRef.current;
        if (!g || g.pointerId !== e.pointerId) return;
        const lx = toLocalX(e.clientX);
        const px = lx + g.offset;
        const u = Math.round(((px - trackL) / trackW) * 255.0);
        const nv = Math.min(255, Math.max(1, u));
        if (nv !== state.snapWidth(state.widthUnits)) state.widthSliderMoved(nv);
      }}
      onPointerUp={(e) => {
        if (grabRef.current?.pointerId === e.pointerId) {
          grabRef.current = null;
          state.widthSliderEnded();
        }
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore Safari pointer capture release errors
        }
      }}
      onPointerCancel={(e) => {
        if (grabRef.current?.pointerId === e.pointerId) {
          grabRef.current = null;
          state.widthSliderEnded();
        }
      }}
      onLostPointerCapture={(e) => {
        if (grabRef.current?.pointerId === e.pointerId) {
          grabRef.current = null;
          state.widthSliderEnded();
        }
      }}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: touchHeight,
        paddingBottom: WIDTH_BAR_BOTTOM,
        display: 'flex',
        alignItems: 'flex-end',
        cursor: 'ew-resize',
        touchAction: 'none',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          position: 'relative',
          marginLeft: trackL,
          width: trackW,
          height: WIDTH_BAR_HEIGHT,
          borderRadius: 9,
          backgroundColor: 'rgba(15, 23, 42, 0.78)',
          border: '1px solid rgba(148, 163, 184, 0.30)',
          boxSizing: 'border-box',
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            width: Math.max(0, Math.min(trackW, hx - trackL)),
            height: '100%',
            borderRadius: 8,
            background: 'linear-gradient(90deg, rgba(45, 212, 191, 0.52), rgba(34, 211, 238, 0.78))',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: Math.max(0, Math.min(trackW, hx - trackL)) - 5,
            top: -3,
            width: 10,
            height: WIDTH_BAR_HEIGHT + 6,
            borderRadius: 5,
            backgroundColor: '#f8fafc',
            border: '1.5px solid #22D3EE',
            boxShadow: '0 2px 6px rgba(0, 0, 0, 0.45)',
            boxSizing: 'border-box',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: Math.max(0, Math.min(Math.max(0, trackW - 54), hx - trackL - 27)),
            bottom: WIDTH_BAR_HEIGHT + 6,
            padding: '1px 6px',
            borderRadius: 6,
            backgroundColor: 'rgba(15, 23, 42, 0.88)',
            border: '1px solid rgba(148, 163, 184, 0.28)',
            color: '#e2e8f0',
            fontSize: 11,
            fontWeight: 600,
            lineHeight: 1.3,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
          }}
        >
          W: {value}
        </div>
      </div>
    </div>
  );
};

// MARK: - LaneView (EditorView.swift :: LaneView)

const LaneView: React.FC<{
  state: EditorState;
  laneWidth: number;
  designHeight: number;
  designScale: number;
  spillL: number;
  spillR: number;
}> = ({ state, laneWidth, designHeight, designScale, spillL, spillR }) => {
  const laneRef = useRef<HTMLDivElement | null>(null);
  const pointerStateRef = useRef<{
    pointerId: number | null;
    session: 'idle' | 'tool' | 'pan';
    startX: number;
    startY: number;
    scrollOrigin: number | null;
  }>({ pointerId: null, session: 'idle', startX: 0, startY: 0, scrollOrigin: null });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startVisibleBeats: number;
    startClientDist: number;
    active: boolean;
  } | null>(null);
  const panBlockedRef = useRef(false);
  const multiTapRef = useRef<{
    maxCount: number;
    eligible: boolean;
    firstDownMs: number;
    origins: Map<number, { clientX: number; clientY: number }>;
  }>({
    maxCount: 0,
    eligible: false,
    firstDownMs: 0,
    origins: new Map(),
  });

  const TAP_MOVE_THRESHOLD_PX = 22;
  const PINCH_START_DELTA_PX = 12;
  const TAP_MAX_DURATION_MS = 550;
  const CONCURRENT_JOIN_WINDOW_MS = 350;

  const hitSurfaceRef = useRef<HTMLDivElement | null>(null);
  const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelHandlerRef.current = (e: WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      if (!state.laneToolActive) {
        const factor = Math.exp(-e.deltaY * 0.004);
        state.pinchZoom(state.bpmDetectMode ? state.bpmDetect.visibleSec : state.visibleBeats, factor);
      }
      return;
    }
    if (state.isPlaying) state.pause();
    if (state.bpmDetectMode) {
      const pps = designHeight / Math.max(0.05, state.bpmDetect.visibleSec);
      state.setBPMDetectViewSec(state.bpmDetect.viewSec - e.deltaY / designScale / pps);
      return;
    }
    const ppb = designHeight / state.visibleBeats;
    state.scrollViewBeat(state.viewBeat - e.deltaY / designScale / ppb);
  };

  useEffect(() => {
    const el = hitSurfaceRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => wheelHandlerRef.current(e);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  useSuppressSafariLoupe(hitSurfaceRef);

  const resetAllLanePointers = () => {
    if (pointerStateRef.current.session === 'tool') {
      state.cancelLaneTouch();
    }
    state.holdCancel();
    activePointersRef.current.clear();
    pinchRef.current = null;
    panBlockedRef.current = false;
    pointerStateRef.current = {
      pointerId: null,
      session: 'idle',
      startX: 0,
      startY: 0,
      scrollOrigin: null,
    };
    multiTapRef.current.maxCount = 0;
    multiTapRef.current.eligible = false;
    multiTapRef.current.origins.clear();
  };

  useEffect(() => {
    if (state.testLaunch !== null) {
      resetAllLanePointers();
    }
  }, [state.testLaunch]);

  useEffect(() => {
    const onBlurOrHide = () => {
      if (document.hidden || !document.hasFocus()) {
        resetAllLanePointers();
      }
    };
    window.addEventListener('blur', resetAllLanePointers);
    document.addEventListener('visibilitychange', onBlurOrHide);
    return () => {
      window.removeEventListener('blur', resetAllLanePointers);
      document.removeEventListener('visibilitychange', onBlurOrHide);
    };
  }, [state]);

  const toLocalPt = (clientX: number, clientY: number) => {
    const el = laneRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const sx = rect.width > 0 ? laneWidth / rect.width : 1 / designScale;
    const sy = rect.height > 0 ? designHeight / rect.height : 1 / designScale;
    return {
      x: (clientX - rect.left) * sx,
      y: (clientY - rect.top) * sy,
    };
  };

  const endActivePointer = (e: React.PointerEvent<HTMLDivElement>, isCancel = false) => {
    if (!activePointersRef.current.has(e.pointerId) && pointerStateRef.current.pointerId !== e.pointerId) {
      return;
    }
    const mt = multiTapRef.current;
    if (isCancel) {
      mt.eligible = false;
    } else if (mt.eligible) {
      const orig = mt.origins.get(e.pointerId);
      if (!orig || Math.hypot(e.clientX - orig.clientX, e.clientY - orig.clientY) > TAP_MOVE_THRESHOLD_PX) {
        mt.eligible = false;
      }
    }
    mt.origins.delete(e.pointerId);
    activePointersRef.current.delete(e.pointerId);
    const ps = pointerStateRef.current;
    if (ps.pointerId === e.pointerId) {
      state.holdCancel();
      const p = toLocalPt(e.clientX, e.clientY);
      if (ps.session === 'tool') {
        if (isCancel) {
          state.cancelLaneTouch();
        } else {
          state.laneTouch(
            { x: ps.startX, y: ps.startY },
            p,
            { width: laneWidth, height: designHeight },
            'ended'
          );
        }
      }
      pointerStateRef.current = {
        pointerId: null,
        session: 'idle',
        startX: 0,
        startY: 0,
        scrollOrigin: null,
      };
    }
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (activePointersRef.current.size === 0) {
      panBlockedRef.current = false;
      if (
        state.touchUndoRedo &&
        mt.eligible &&
        performance.now() - mt.firstDownMs <= TAP_MAX_DURATION_MS
      ) {
        if (mt.maxCount === 2) {
          state.undo();
        } else if (mt.maxCount >= 3) {
          state.redo();
        }
      }
      mt.maxCount = 0;
      mt.eligible = false;
      mt.origins.clear();
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic/Safari pointer capture release errors
    }
  };

  return (
    <div
      ref={laneRef}
      style={{
        position: 'relative',
        width: laneWidth,
        height: designHeight,
        zIndex: 0, // EditorView.swift :: EditorView (LaneView .zIndex(-1) -> below Strip/Seek/RightPanel at zIndex 1 without falling behind flex container)
        flexShrink: 0,
      }}
    >
      {/* Dedicated cached canvas strictly for spectrogram/waveform: only repaints on scroll/zoom/visual changes, never on note edits */}
      {(state.showSpectrogram || state.showWaveform) && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: laneWidth,
            height: designHeight,
            pointerEvents: 'none',
          }}
        >
          <FrameCanvas
            state={state}
            width={laneWidth}
            height={designHeight}
            designScale={designScale}
            maxDpr={state.showSpectrogram ? 1.0 : undefined}
            paintKey={() => {
              const isBpm = state.bpmDetectMode;
              const pos = isBpm ? state.currentSec() : state.currentBeat();
              const zoom = isBpm ? state.bpmDetect.visibleSec : state.visibleBeats;
              const spec = state.audioVisuals.spectrogram;
              const wf = state.audioVisuals.waveform;
              return [
                isBpm ? 1 : 0,
                state.fxMode ? 1 : 0,
                pos.toFixed(5),
                zoom.toFixed(4),
                state.chart.offsetMs,
                state.chartTimingRevision,
                state.audioVisualRevision,
                state.showSpectrogram ? 1 : 0,
                state.showWaveform ? 1 : 0,
                spec ? spec.renderedParamsKey : '',
                state.spectrogramOpacity.toFixed(3),
                wf ? wf.duration.toFixed(2) : '',
                state.waveformOpacity.toFixed(3),
                state.waveformContrast.toFixed(3),
              ].join('|');
            }}
            draw={(ctx) => {
              const g = state.geo(laneWidth, designHeight);
              drawAudioVisuals(ctx, g, state);
            }}
          />
        </div>
      )}

      {/* Expanded canvas spilling under StripView, SeekPanel, and RightPanel */}
      <div
        style={{
          position: 'absolute',
          left: -spillL,
          top: 0,
          width: laneWidth + spillL + spillR,
          height: designHeight,
          pointerEvents: 'none',
        }}
      >
        <FrameCanvas
          state={state}
          width={laneWidth + spillL + spillR}
          height={designHeight}
          designScale={designScale}
          draw={(ctx) => {
            ctx.save();
            ctx.translate(spillL, 0);
            LaneRenderer.draw(ctx, { width: laneWidth, height: designHeight }, state, true);
            ctx.restore();
          }}
        />
      </div>

      {/* Hit testing surface strictly inside Lane bounds */}
      <div
        ref={hitSurfaceRef}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const p = toLocalPt(e.clientX, e.clientY);
          const now = performance.now();
          const mt = multiTapRef.current;
          activePointersRef.current.set(e.pointerId, p);
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore Safari pointer capture edge cases
          }

          if (state.touchUndoRedo && e.pointerType !== 'mouse') {
            if (activePointersRef.current.size === 1) {
              mt.maxCount = 1;
              mt.eligible = true;
              mt.firstDownMs = now;
              mt.origins.clear();
              mt.origins.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
            } else {
              mt.origins.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
              if (now - mt.firstDownMs > CONCURRENT_JOIN_WINDOW_MS) {
                mt.eligible = false;
              }
              if (mt.eligible) {
                mt.maxCount = Math.max(mt.maxCount, activePointersRef.current.size);
              }
            }
          } else {
            mt.eligible = false;
          }

          if (activePointersRef.current.size >= 2 && (mt.eligible || !state.laneToolActive)) {
            if (pointerStateRef.current.session === 'tool') {
              state.cancelLaneTouch();
            } else if (
              mt.eligible &&
              pointerStateRef.current.session === 'pan' &&
              pointerStateRef.current.scrollOrigin !== null
            ) {
              if (state.bpmDetectMode) state.setBPMDetectViewSec(pointerStateRef.current.scrollOrigin);
              else state.setViewBeat(pointerStateRef.current.scrollOrigin);
            }
            panBlockedRef.current = true;
            state.holdCancel();
            pointerStateRef.current = {
              pointerId: null,
              session: 'idle',
              startX: 0,
              startY: 0,
              scrollOrigin: null,
            };

            if (activePointersRef.current.size === 2 && !state.laneToolActive) {
              const pts = Array.from(activePointersRef.current.values());
              const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
              pinchRef.current = {
                startDist: Math.max(1, dist),
                startVisibleBeats: state.bpmDetectMode ? state.bpmDetect.visibleSec : state.visibleBeats,
                startClientDist: dist * designScale,
                active: !(state.touchUndoRedo && mt.eligible),
              };
            } else {
              pinchRef.current = null;
            }
            return;
          }

          if (pointerStateRef.current.session !== 'idle' || panBlockedRef.current) return;

          const session = state.laneToolActive ? 'tool' : 'pan';
          pointerStateRef.current = {
            pointerId: e.pointerId,
            session,
            startX: p.x,
            startY: p.y,
            scrollOrigin: null,
          };
          state.holdCancel();
          if (session === 'tool') {
            state.laneTouch(p, p, { width: laneWidth, height: designHeight }, 'began');
          } else {
            state.holdBegan();
          }
        }}
        onPointerMove={(e) => {
          const p = toLocalPt(e.clientX, e.clientY);
          if (activePointersRef.current.has(e.pointerId)) {
            activePointersRef.current.set(e.pointerId, p);
          }

          const mt = multiTapRef.current;
          if (mt.eligible) {
            const orig = mt.origins.get(e.pointerId);
            if (orig && Math.hypot(e.clientX - orig.clientX, e.clientY - orig.clientY) > TAP_MOVE_THRESHOLD_PX) {
              mt.eligible = false;
            }
          }

          if (pinchRef.current && activePointersRef.current.size === 2 && !state.laneToolActive) {
            const pts = Array.from(activePointersRef.current.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            if (!pinchRef.current.active) {
              const clientDist = dist * designScale;
              if (Math.abs(clientDist - pinchRef.current.startClientDist) > PINCH_START_DELTA_PX) {
                pinchRef.current.active = true;
                pinchRef.current.startDist = Math.max(1, dist);
                pinchRef.current.startVisibleBeats = state.bpmDetectMode ? state.bpmDetect.visibleSec : state.visibleBeats;
                mt.eligible = false;
              } else {
                return;
              }
            }
            const scale = dist / pinchRef.current.startDist;
            state.pinchZoom(pinchRef.current.startVisibleBeats, scale);
            return;
          }

          const ps = pointerStateRef.current;
          if (ps.session === 'idle' || ps.pointerId !== e.pointerId) return;
          if (ps.session === 'tool') {
            state.laneTouch(
              { x: ps.startX, y: ps.startY },
              p,
              { width: laneWidth, height: designHeight },
              'changed'
            );
          } else if (ps.session === 'pan') {
            if (panBlockedRef.current) return;
            const dx = p.x - ps.startX;
            const dy = p.y - ps.startY;
            if (Math.hypot(dx, dy) > state.tapDragThreshold) state.holdCancel();
            if (ps.scrollOrigin === null) {
              if (state.isPlaying) state.pause();
              ps.scrollOrigin = state.bpmDetectMode ? state.bpmDetect.viewSec : state.viewBeat;
            }
            if (state.bpmDetectMode) {
              const pps = designHeight / Math.max(0.05, state.bpmDetect.visibleSec);
              if (dy !== 0) {
                state.setBPMDetectViewSec(ps.scrollOrigin + dy / pps);
              }
            } else {
              const ppb = designHeight / state.visibleBeats;
              if (dy !== 0) {
                state.scrollViewBeat(ps.scrollOrigin + dy / ppb);
              }
            }
          }
        }}
        onPointerUp={(e) => endActivePointer(e, false)}
        onPointerCancel={(e) => endActivePointer(e, true)}
        onLostPointerCapture={(e) => endActivePointer(e, true)}
        style={{
          position: 'absolute',
          inset: 0,
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
      />

      {(state.editing || state.bpmDetectMode) && (
        <LaneWidthSlider
          state={state}
          laneWidth={laneWidth}
          designHeight={designHeight}
          designScale={designScale}
        />
      )}
      {state.bpmDetectMode && <BPMDetectOverlay state={state} designScale={designScale} />}
    </div>
  );
};

// MARK: - Main EditorView (EditorView.swift :: DesignCanvas + EditorView)

export const EditorView: React.FC<{ state: EditorState }> = ({ state }) => {
  const [, setVersion] = useState(0);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 1180, h: 820 });
  const [showDivideInput, setShowDivideInput] = useState(false);
  const showDivideInputRef = useRef(showDivideInput);
  showDivideInputRef.current = showDivideInput;
  const [divideText, setDivideText] = useState('');
  const targetAdvW = state.editing && state.advOpen ? state.advPanelWidth : 0;
  const [animAdvW, setAnimAdvW] = useState(targetAdvW);
  const animAdvWRef = useRef(animAdvW);
  animAdvWRef.current = animAdvW;
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const startW = animAdvWRef.current;
    if (Math.abs(startW - targetAdvW) < 0.25) {
      setAnimAdvW(targetAdvW);
      return;
    }
    let rafId = 0;
    const durationMs = 220; // EditorView.swift :: withAnimation(.easeInOut(duration: 0.22))
    const startTime = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setAnimAdvW(startW + (targetAdvW - startW) * ease);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setAnimAdvW(targetAdvW);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [targetAdvW]);

  useEffect(() => {
    state.emitFrame();
  }, [state, animAdvW]);

  useEffect(() => {
    let gestureArmed = false;
    const onGestureWake = () => {
      if (!gestureArmed) return;
      gestureArmed = false;
      window.removeEventListener('touchend', onGestureWake, true);
      window.removeEventListener('click', onGestureWake, true);
      state.nudgeAudioFromGesture();
    };
    const armGestureWake = () => {
      if (gestureArmed) return;
      gestureArmed = true;
      window.addEventListener('touchend', onGestureWake, true);
      window.addEventListener('click', onGestureWake, true);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        state.handleAppBackground();
      } else {
        state.handleAppForeground();
        armGestureWake();
      }
    };
    const onPageHide = () => {
      state.handleAppBackground();
    };
    const onPageShow = () => {
      state.handleAppForeground();
      armGestureWake();
    };
    const onBeforeUnload = () => {
      state.flushPendingSave();
    };
    const onSelectStart = (e: Event) => {
      if (isTextEditableTarget(e.target)) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
    };
    const onContextMenu = (e: MouseEvent) => {
      if (isTextEditableTarget(e.target)) return;
      e.preventDefault();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('selectstart', onSelectStart);
    document.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('selectstart', onSelectStart);
      document.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (gestureArmed) {
        window.removeEventListener('touchend', onGestureWake, true);
        window.removeEventListener('click', onGestureWake, true);
      }
    };
  }, [state]);

  useEffect(() => {
    return state.subscribeUI(() => {
      setVersion((v) => v + 1);
    });
  }, [state]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      // Ignore transient collapsed dimensions during iOS rotation/toolbar transitions
      // so designW = viewport.w / scaleForHeight(viewport.h) never explodes.
      if (r.width < 32 || r.height < 32) return;
      setViewport({ w: r.width, h: r.height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep screen awake during chart playback in the editor
  useEffect(() => {
    if (state.isPlaying) {
      acquireWakeLock('editor-play');
    } else {
      releaseWakeLock('editor-play');
    }
    return () => {
      releaseWakeLock('editor-play');
    };
  }, [state.isPlaying]);

  // Android PWA back-gesture guard: close open overlays first, or require double-back to exit
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.history?.pushState !== 'function') return;
    if (!window.history.state || !window.history.state.editorGuard) {
      window.history.pushState({ editorGuard: true }, '');
    }
    let lastBackAt = 0;
    const onPopState = () => {
      if (state.testLaunch !== null) {
        state.closeTestPlay();
        window.history.pushState({ editorGuard: true }, '');
        return;
      }
      if (state.pluginDialog) {
        state.resolvePluginDialog(null);
        window.history.pushState({ editorGuard: true }, '');
        return;
      }
      if (showDivideInputRef.current) {
        setShowDivideInput(false);
        window.history.pushState({ editorGuard: true }, '');
        return;
      }
      if (state.showGridDialog) {
        state.showGridDialog = false;
        state.emitUI();
        window.history.pushState({ editorGuard: true }, '');
        return;
      }
      if (state.showTestDialog) {
        state.showTestDialog = false;
        state.emitUI();
        window.history.pushState({ editorGuard: true }, '');
        return;
      }
      if (state.uiAdjustMode) {
        state.exitUIAdjust();
        window.history.pushState({ editorGuard: true }, '');
        return;
      }
      if (state.sidePanel !== null) {
        state.closeSidePanel();
        window.history.pushState({ editorGuard: true }, '');
        return;
      }
      if (state.popup !== 'none') {
        state.popup = 'none';
        state.emitUI();
        window.history.pushState({ editorGuard: true }, '');
        return;
      }

      const now = Date.now();
      if (now - lastBackAt < 2500) {
        return;
      }
      lastBackAt = now;
      window.history.pushState({ editorGuard: true }, '');
      state.showToast('もう一度戻ると終了します（自動保存済み）');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [state]);

  // Keyboard shortcuts: Space (play/pause), Cmd/Ctrl+Z (undo), Cmd/Ctrl+Shift+Z (redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (state.testLaunch !== null) return;
      if (state.pluginDialog) {
        if (e.key === 'Escape' || (e.key === 'Enter' && state.pluginDialog.kind === 'message')) {
          e.preventDefault();
          state.resolvePluginDialog(null);
        }
        return;
      }
      if (showDivideInput || state.showGridDialog) {
        if (e.key === 'Escape') {
          setShowDivideInput(false);
          if (state.showGridDialog) {
            state.showGridDialog = false;
            state.emitUI();
          }
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      const inEditableField =
        target !== null &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape' && state.uiAdjustMode) {
        state.exitUIAdjust();
        return;
      }
      if (state.uiAdjustMode) return;
      if (e.key === 'Escape' && state.sidePanel !== null) {
        state.closeSidePanel();
        return;
      }
      if (inEditableField) return;
      if (e.code === 'Space') {
        e.preventDefault();
        state.togglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) state.redo();
        else state.undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, showDivideInput]);

  const s = DesignScreen.scaleForHeight(viewport.h);
  const compact = s < DesignScreen.compactThreshold;
  const designH = DesignScreen.height; // 820
  const designW = Math.min(4096, viewport.w / s);
  const fontBoost = compact ? DesignScreen.compactFontBoost : 1;

  useEffect(() => {
    if (state.compactLayout !== compact) {
      state.compactLayout = compact;
      state.emitFrame();
    }
  }, [state, compact]);

  let stripW = state.stripWidth;
  const seekTotalW = SeekPanelConstants.totalWidth;
  let advW = animAdvW;
  let rightW = state.rightPanelWidth;
  const minLaneW = 10;
  const maxPanelsW = Math.max(0, designW - seekTotalW - minLaneW);
  const totalPanelsW = stripW + advW + rightW;
  if (totalPanelsW > maxPanelsW) {
    let excess = totalPanelsW - maxPanelsW;
    const cutAdv = Math.min(advW, excess);
    advW -= cutAdv;
    excess -= cutAdv;
    if (excess > 0 && stripW + rightW > 0) {
      const ratio = Math.max(0, (stripW + rightW - excess) / (stripW + rightW));
      stripW = Math.floor(stripW * ratio);
      rightW = Math.floor(rightW * ratio);
    }
  }
  const laneW = Math.max(minLaneW, designW - stripW - seekTotalW - advW - rightW);

  const maxPopupRoomW = Math.max(200, designW - rightW - RightPanelConstants.sideGap - 12);
  const reviewPopupWidth = Math.min(compact ? 320 : 264, maxPopupRoomW);
  const morePopupWidth = Math.min(
    fontBoost > 1 ? Math.round(MORE_WIDTH * fontBoost) : MORE_WIDTH,
    maxPopupRoomW
  );
  const reviewRowHeight = compact ? 74 : 58;

  // Popup geometry calculations verbatim from EditorView.swift :: EditorView.popupScale / moreMenuTop
  const popupScale = (): number => {
    const want = state.menuScale;
    const listH = (rows: number) => rows * POPUP_ROW_HEIGHT + POPUP_PAD * 2;
    let base: number;
    let room: number;
    switch (state.popup) {
      case 'speed':
        base = listH(EditorState.speeds.length);
        room = designH - RightPanelConstants.popupBottomInset - 4;
        break;
      case 'divide':
        base = listH(EditorState.divides.length + 1);
        room = designH - RightPanelConstants.popupBottomInset - 4;
        break;
      case 'more': {
        const moreRows = state.bpmDetectMode ? 3 : MORE_ROW_COUNT;
        base = MORE_ROW_HEIGHT * moreRows + MORE_PAD * 2;
        room = designH - 8;
        const maxWidthScale = Math.max(1, maxPopupRoomW / morePopupWidth);
        return Math.max(1, Math.min(want, room / base, maxWidthScale));
      }
      case 'review': {
        base = reviewRowHeight * REVIEW_ROW_COUNT + REVIEW_PAD * 2;
        room = designH - 8;
        const maxWidthScale = Math.max(
          1,
          (designW - rightW - RightPanelConstants.sideGap - 12) / reviewPopupWidth
        );
        return Math.max(1, Math.min(want, room / base, maxWidthScale));
      }
      default:
        return 1;
    }
    return Math.max(1, Math.min(want, room / base));
  };

  const moreMenuTop = (scale: number): number => {
    if (state.bpmDetectMode) {
      const iconScale = RightPanelConstants.effectiveIconScale(
        RightPanelConstants.contentWidth(rightW, compact) / RightPanelConstants.width,
        designH,
        false,
        compact
      );
      const pitch = RightPanelConstants.pitch(designH, false, compact, iconScale);
      const centerY = RightPanelConstants.edgeInset(compact) + pitch * 3.5;
      const menuH = (MORE_ROW_HEIGHT * 3 + MORE_PAD * 2) * scale;
      const top = centerY - menuH / 2;
      return Math.max(4, Math.min(top, designH - menuH - 4));
    }
    const editTopCount = state.touchUndoRedo ? 8 : 9;
    const iconScale = RightPanelConstants.effectiveIconScale(
      RightPanelConstants.contentWidth(rightW, compact) / RightPanelConstants.width,
      designH,
      true,
      compact,
      editTopCount
    );
    const top = RightPanelConstants.moreCenterY(designH, compact, iconScale, editTopCount) - MORE_TOP_ABOVE_BUTTON;
    const menuH = (MORE_ROW_HEIGHT * MORE_ROW_COUNT + MORE_PAD * 2) * scale;
    return Math.max(4, Math.min(top, designH - menuH - 4));
  };

  const reviewMenuTop = (scale: number): number => {
    const iconScale = RightPanelConstants.effectiveIconScale(
      RightPanelConstants.contentWidth(rightW, compact) / RightPanelConstants.width,
      designH,
      false,
      compact
    );
    const pitch = RightPanelConstants.pitch(designH, false, compact, iconScale);
    const reviewCenterY = RightPanelConstants.edgeInset(compact) + pitch * 3.5;
    const menuH = (reviewRowHeight * REVIEW_ROW_COUNT + REVIEW_PAD * 2) * scale;
    return Math.max(4, Math.min(reviewCenterY - menuH / 2, designH - menuH - 4));
  };

  const dropSeqRef = useRef(0);

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const seq = ++dropSeqRef.current;

    for (const file of files) {
      const kind = detectFileKind(file.name, file.type);
      if (kind === 'mc') {
        const text = await file.text();
        if (seq !== dropSeqRef.current) return;
        state.loadChartJSON(text, file.name);
        state.showToast(`譜面を読み込みました (${file.name})`);
        return;
      }
      if (kind === 'mcz') {
        unlockAudioContext();
        const buf = await file.arrayBuffer();
        const unpacked = await unpackMCZ(buf, file.name);
        if (seq !== dropSeqRef.current) return;
        if (unpacked.charts.length === 0) {
          state.showToast('MCZの中に .mc が見つかりません');
          return;
        }
        const entry = unpacked.charts[0];
        const media = pickMediaForChart(entry.text, unpacked.fileNames);
        const rawImgBytes = media.imageName ? unpacked.files.get(media.imageName) ?? null : null;
        let resolvedImgBytes: Uint8Array | null = rawImgBytes;
        let resolvedImgName = rawImgBytes && media.imageName ? media.imageName : '';
        if (rawImgBytes) {
          try {
            const prepared = await prepareBackgroundImage(rawImgBytes, {
              fileName: resolvedImgName,
              maxLongSide: BACKGROUND_MAX_LONG_SIDE,
            });
            if (seq !== dropSeqRef.current) return;
            resolvedImgBytes = prepared.bytes;
            if (prepared.fileName) resolvedImgName = prepared.fileName;
          } catch {
            if (seq !== dropSeqRef.current) return;
            resolvedImgBytes = null;
            resolvedImgName = '';
          }
        }
        state.setBackgroundBytes(resolvedImgBytes, resolvedImgName);

        let song: SongPCM | null = null;
        let audioBytes: Uint8Array | null = null;
        let audioName = '';
        let audioErr = '';
        if (media.audioName) {
          const rawAudio = unpacked.files.get(media.audioName) ?? null;
          if (rawAudio) {
            audioBytes = rawAudio;
            audioName = media.audioName;
            try {
              song = await SongPCM.decode(rawAudio, media.audioName);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              audioErr = `音源を読み込めませんでした(無音で開きます): ${msg}`;
            }
            if (seq !== dropSeqRef.current) return;
          }
        }
        state.setAudio(song, audioBytes, audioName);
        state.loadChartJSON(entry.text, entry.name);
        if (
          resolvedImgName &&
          /\.(heic|heif)$/i.test(state.chart.metaString(['background']))
        ) {
          state.chart.setMetaString(['background'], resolvedImgName);
          state.metaChanged();
        }
        state.showToast(audioErr || `MCZを読み込みました (${entry.name})`);
        return;
      }
      if (kind === 'audio') {
        unlockAudioContext();
        try {
          const buf = await file.arrayBuffer();
          const bytes = new Uint8Array(buf);
          const song = await SongPCM.decode(bytes, file.name);
          if (seq !== dropSeqRef.current) return;
          state.setAudio(song, bytes, file.name);
          state.showToast(`音源を読み込みました (${file.name})`);
        } catch (err) {
          if (seq !== dropSeqRef.current) return;
          const msg = err instanceof Error ? err.message : String(err);
          state.showToast(`音源を読み込めませんでした: ${msg}`);
        }
        return;
      }
      if (kind === 'image') {
        try {
          const buf = await file.arrayBuffer();
          const prepared = await prepareBackgroundImage(new Uint8Array(buf), {
            fileName: file.name,
            mimeType: file.type,
            maxLongSide: BACKGROUND_MAX_LONG_SIDE,
          });
          if (seq !== dropSeqRef.current) return;
          state.setBackgroundBytes(prepared.bytes, prepared.fileName);
          state.showToast(`背景画像を読み込みました (${prepared.fileName})`);
        } catch {
          if (seq !== dropSeqRef.current) return;
          state.showToast('背景画像を読み込めませんでした');
        }
        return;
      }
    }
  };

  const pScale = popupScale();
  const isMore = state.popup === 'more';
  const isReview = state.popup === 'review';
  const isTopAnchored = isMore || isReview;

  return (
    <div
      ref={rootRef}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        void handleDrop(e);
      }}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        backgroundColor: '#000000',
        touchAction: 'none',
      }}
    >
      {/* Hide editor background & canvas tree while fullscreen TestPlay portal is open so Safari does zero background hit-testing/compositing */}
      {state.testLaunch === null && <EditorBackground state={state} />}

      {/* DesignCanvas scaling 820pt height verbatim from EditorView.swift :: DesignCanvas */}
      <div
        style={{
          display: state.testLaunch !== null ? 'none' : undefined,
          position: 'relative',
          width: designW,
          height: designH,
          transform: `scale(${s})`,
          transformOrigin: 'top left',
        }}
      >
        <div
          style={{
            position: 'relative',
            isolation: 'isolate',
            width: designW,
            height: designH,
            display: 'flex',
            flexDirection: 'row',
          }}
        >
          <StripView
            state={state}
            designHeight={designH}
            designScale={s}
            compact={compact}
            fontBoost={fontBoost}
            widthOverride={stripW}
          />
          <SeekPanel state={state} designHeight={designH} designScale={s} />
          <AdvPanel state={state} width={advW} designHeight={designH} />
          <LaneView
            state={state}
            laneWidth={laneW}
            designHeight={designH}
            designScale={s}
            spillL={stripW + seekTotalW + advW}
            spillR={rightW}
          />
          <RightPanel
            state={state}
            designHeight={designH}
            compact={compact}
            fontBoost={fontBoost}
            widthOverride={rightW}
          />
        </div>

        {/* Popup layer: Speed / Divide / More / Review */}
        {state.popup !== 'none' && (
          <div
            onClick={() => {
              state.popup = 'none';
              state.emitUIOnly();
            }}
            style={{
              position: 'absolute',
              inset: 0,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                right: rightW + RightPanelConstants.sideGap, // EditorView.swift :: popupLayer
                top: isMore ? moreMenuTop(pScale) : isReview ? reviewMenuTop(pScale) : undefined,
                bottom: isTopAnchored ? undefined : RightPanelConstants.popupBottomInset, // EditorView.swift :: popupLayer
                transform: `scale(${pScale})`,
                transformOrigin: isTopAnchored ? 'top right' : 'bottom right',
              }}
            >
              {state.popup === 'speed' && (
                <PopupList
                  items={EditorState.speeds.map((v) => ({
                    title: `${v}x`,
                    selected: Math.abs(v - state.playSpeed) < 0.0001,
                    action: () => state.setSpeed(v),
                  }))}
                  fontBoost={fontBoost}
                />
              )}
              {state.popup === 'divide' && (
                <PopupList
                  items={[
                    ...EditorState.divides.map((d) => ({
                      title: `1/${d}`,
                      selected: d === state.snapDen,
                      action: () => state.setDivide(d),
                    })),
                    {
                      title: '入力…',
                      selected: !EditorState.divides.includes(state.snapDen),
                      action: () => {
                        state.popup = 'none';
                        state.emitUI();
                        setDivideText('');
                        setShowDivideInput(true);
                      },
                    },
                  ]}
                  fontBoost={fontBoost}
                />
              )}
              {state.popup === 'more' && <MoreList state={state} width={morePopupWidth} fontBoost={fontBoost} />}
              {state.popup === 'review' && (
                <ReviewList
                  state={state}
                  width={reviewPopupWidth}
                  rowHeight={reviewRowHeight}
                  fontBoost={fontBoost}
                />
              )}
            </div>
          </div>
        )}

        {/* PluginDialogLayer: Lua error / message modal (EditorView.swift :: above popupLayer) */}
        <PluginDialogLayer state={state} />

        {/* GridSettingsDialog */}
        {state.showGridDialog && (
          <GridSettingsDialog
            state={state}
            designWidth={designW}
            designHeight={designH}
            compact={compact}
          />
        )}

        {state.showTestDialog && (
          <TestStartDialog state={state} viewportW={viewport.w} viewportH={viewport.h} />
        )}


        {/* SidePanelLayer: BPM list / Effect list (EditorView.swift :: SidePanelLayer above gridDialogLayer, below toastLayer) */}
        <SidePanelLayer
          state={state}
          designWidth={designW}
          designHeight={designH}
          designScale={s}
          compact={compact}
          fontBoost={fontBoost}
        />

        {/* UIAdjustLayer (UIAdjust.swift :: UIAdjustLayer / EditorView.swift :: above SidePanelLayer) */}
        <UIAdjustLayer
          state={state}
          designWidth={designW}
          designHeight={designH}
          designScale={s}
          compact={compact}
        />

        {/* Custom 1/n divide modal (replaces SwiftUI .alert without window.prompt) */}
        {showDivideInput && (
          <div
            onClick={() => setShowDivideInput(false)}
            style={{
              position: 'absolute',
              inset: 0,
              backgroundColor: 'rgba(0, 0, 0, 0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                setShowDivideInput(false);
                state.applyDivideInput(divideText);
              }}
              style={{
                width: 300,
                backgroundColor: 'rgba(28, 28, 30, 0.96)',
                border: '1px solid rgba(255, 255, 255, 0.35)',
                borderRadius: 12,
                padding: 18,
                color: '#ffffff',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 17, fontWeight: 600 }}>分割 (1/n)</div>
              <div style={{ fontSize: 13, color: 'rgba(255, 255, 255, 0.72)' }}>
                n を 2〜1024 の整数で (例: 48 → 1/48)
              </div>
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                placeholder="2〜1024"
                value={divideText}
                onChange={(e) => setDivideText(e.target.value)}
                style={{
                  backgroundColor: 'rgba(0, 0, 0, 0.6)',
                  border: '1px solid rgba(255, 255, 255, 0.3)',
                  borderRadius: 6,
                  padding: '8px 10px',
                  color: '#ffffff',
                  fontSize: 16,
                  outline: 'none',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setShowDivideInput(false)}
                  style={{
                    padding: '6px 14px',
                    backgroundColor: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.3)',
                    borderRadius: 6,
                    color: '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  style={{
                    padding: '6px 14px',
                    backgroundColor: SwiftColors.panelBlue,
                    border: 'none',
                    borderRadius: 6,
                    color: '#000000',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  OK
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Toast layer (EditorView.swift :: EditorView.toastLayer) */}
        {state.toast && (
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 60, // EditorView.swift :: toastLayer
              display: 'flex',
              justifyContent: 'center',
              paddingLeft: 24, // EditorView.swift :: toastLayer
              paddingRight: 24, // EditorView.swift :: toastLayer
              pointerEvents: 'none',
            }}
          >
            <div
              style={{
                padding: '10px 16px', // EditorView.swift :: toastLayer
                borderRadius: 20, // EditorView.swift :: toastLayer
                backgroundColor: 'rgba(38, 38, 38, 0.95)', // EditorView.swift :: toastLayer (Color(white: 0.15).opacity(0.95))
                border: '1px solid rgba(255, 255, 255, 0.3)', // EditorView.swift :: toastLayer
                color: '#ffffff',
                fontSize: compact ? 17 : 14, // EditorView.swift :: toastLayer
                textAlign: 'center',
                lineHeight: 1.35,
              }}
            >
              {state.toast}
            </div>
          </div>
        )}

        {/* Review notice (0 issue found) */}
        <ReviewNoticeLayer tick={state.reviewNoticeTick} compact={compact} />
      </div>

      {state.testLaunch !== null && (
        <TestPlayErrorBoundary key={state.testLaunch.id} onClose={() => state.closeTestPlay()}>
          <TestPlayScreen launch={state.testLaunch} onClose={() => state.closeTestPlay()} />
        </TestPlayErrorBoundary>
      )}

      {/* Touch effect overlay (EditorView.swift :: TouchEffectInstaller) */}
      <TouchEffectLayer
        enabled={state.touchEffect && state.testLaunch === null}
        containerRef={rootRef}
        dprCap={state.renderDprCap}
      />
    </div>
  );
};

// MARK: - Popups (EditorView.swift :: popupList / moreList)

const PopupList: React.FC<{
  items: { title: string; selected: boolean; action: () => void }[];
  fontBoost: number;
}> = ({ items, fontBoost }) => {
  const minW = fontBoost > 1 ? Math.round(POPUP_WIDTH * fontBoost * 1.35) : POPUP_WIDTH;
  const padX = fontBoost > 1 ? 10 : 6;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        minWidth: minW,
        paddingTop: POPUP_PAD + 2,
        paddingBottom: POPUP_PAD + 2,
        borderRadius: 12,
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        border: '1px solid rgba(148, 163, 184, 0.28)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.48)',
        overflow: 'hidden',
        boxSizing: 'border-box',
      }}
    >
      {items.map((item, idx) => (
        <button
          key={idx}
          type="button"
          onClick={item.action}
          style={{
            width: 'calc(100% - 10px)',
            minWidth: minW - 10,
            height: POPUP_ROW_HEIGHT,
            margin: '1px 5px',
            borderRadius: 8,
            paddingLeft: padX,
            paddingRight: padX,
            backgroundColor: item.selected ? 'rgba(34, 211, 238, 0.16)' : 'transparent',
            border: 'none',
            color: item.selected ? '#22D3EE' : '#f1f5f9',
            font: panelMenuFontCss(29, fontBoost),
            lineHeight: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            whiteSpace: 'nowrap',
            cursor: 'pointer',
            boxSizing: 'border-box',
          }}
        >
          {item.title}
        </button>
      ))}
    </div>
  );
};

const MoreList: React.FC<{ state: EditorState; width: number; fontBoost: number }> = ({
  state,
  width,
  fontBoost,
}) => {
  const moreItem = (
    title: string,
    icon: MoreMenuIconKind,
    opts: { active?: boolean; dim?: boolean; action: () => void }
  ) => {
    const fg = opts.active
      ? '#22D3EE'
      : opts.dim
        ? 'rgba(148, 163, 184, 0.48)'
        : '#f1f5f9';
    return (
      <button
        key={title}
        type="button"
        onClick={opts.action}
        style={{
          position: 'relative',
          width: 'calc(100% - 10px)',
          height: MORE_ROW_HEIGHT,
          backgroundColor: opts.active ? 'rgba(34, 211, 238, 0.16)' : 'transparent',
          border: 'none',
          borderRadius: 8,
          padding: 0,
          margin: '1px 5px',
          display: 'flex',
          alignItems: 'center',
          cursor: 'pointer',
          boxSizing: 'border-box',
        }}
      >
        <div style={{ position: 'absolute', left: -5, top: 0, width: 64, height: MORE_ROW_HEIGHT }}>
          <MoreMenuIcon kind={icon} color={fg} rowHeight={MORE_ROW_HEIGHT} />
        </div>
        <span
          style={{
            paddingLeft: MORE_TEXT_X - 5,
            paddingRight: 14,
            font: panelLabelFontCss(22, fontBoost),
            color: fg,
            lineHeight: 1,
            whiteSpace: 'nowrap',
          }}
        >
          {title}
        </span>
      </button>
    );
  };

  return (
    <div
      style={{
        minWidth: width,
        paddingTop: MORE_PAD + 2,
        paddingBottom: MORE_PAD + 2,
        borderRadius: 12,
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        border: '1px solid rgba(148, 163, 184, 0.28)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.48)',
        overflow: 'hidden',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {state.bpmDetectMode ? (
        <>
          {moreItem('Time range', 'timeRange', {
            active: state.bpmDetect.tool === 'selectRange',
            action: () => {
              state.popup = 'none';
              state.beginBPMDetectSelectRange();
            },
          })}
          {moreItem('Lasso', 'lasso', {
            active: state.bpmDetect.tool === 'lasso',
            action: () => {
              state.popup = 'none';
              state.toggleBPMDetectTool('lasso');
              if (state.bpmDetect.tool === 'lasso') {
                state.showToast('指でなぞって囲んだ測定ノーツを選択に追加します (タップで解除)');
              }
            },
          })}
          {moreItem('Clear all', 'grid', {
            dim: state.bpmDetect.markers.length === 0,
            action: () => {
              state.popup = 'none';
              state.clearAllBPMMarkers();
            },
          })}
        </>
      ) : (
        <>
      {moreItem('Copy', 'copy', {
        dim: state.selectedIDs.size === 0,
        action: () => {
          state.popup = 'none';
          state.copySelection();
        },
      })}
      {moreItem('Paste', 'paste', {
        dim: state.clip.length === 0,
        action: () => {
          state.popup = 'none';
          state.paste();
        },
      })}
      {moreItem('Time range', 'timeRange', {
        active: state.tool === 'selectRange',
        action: () => {
          state.popup = 'none';
          state.beginSelectRange();
        },
      })}
      {moreItem('Lasso', 'lasso', {
        active: state.tool === 'lasso',
        action: () => {
          state.popup = 'none';
          state.toggleTool('lasso');
          if (state.tool === 'lasso') {
            state.showToast('指でなぞって囲んだノーツを選択に追加します (タップで解除)');
          }
        },
      })}
      {moreItem('Flip notes horizontal', 'flip', {
        action: () => {
          state.popup = 'none';
          state.flipHorizontal();
        },
      })}
      {moreItem('Grid settings', 'grid', {
        action: () => {
          state.popup = 'none';
          state.showGridDialog = true;
          state.emitUI();
        },
      })}
      {moreItem('Slide modify', 'slideModify', {
        active: state.tool === 'slideModify',
        action: () => {
          state.popup = 'none';
          state.tool = 'slideModify';
          state.emitUI();
        },
      })}
      {moreItem('Add segment', 'addSegment', {
        active: state.tool === 'addSegment',
        action: () => {
          state.popup = 'none';
          state.toggleTool('addSegment');
          if (state.tool === 'addSegment' && state.modifySlideID === null) {
            state.showToast('中継点を追加するスライドをタップして選択してください');
          }
          state.emitUI();
        },
      })}
      {moreItem('Slide to Wipe', 'slideToWipe', {
        action: () => {
          state.popup = 'none';
          state.slideToWipe();
        },
      })}
      {moreItem('Wipe to Slide', 'wipeToSlide', {
        action: () => {
          state.popup = 'none';
          state.wipeToSlide();
        },
      })}
        </>
      )}
    </div>
  );
};

const ReviewList: React.FC<{
  state: EditorState;
  width: number;
  rowHeight: number;
  fontBoost: number;
}> = ({ state, width, rowHeight, fontBoost }) => {
  const items: { title: string; subtitle: string; action: () => void }[] = [
    {
      title: 'ノーツの重なり',
      subtitle: '(該当箇所へジャンプ)',
      action: () => state.reviewChart(),
    },
    {
      title: '中継点のタイミング重複',
      subtitle: '(一括修正)',
      action: () => state.fixDuplicateSegBeats(),
    },
  ];

  return (
    <div
      style={{
        width,
        paddingTop: REVIEW_PAD + 2,
        paddingBottom: REVIEW_PAD + 2,
        borderRadius: 12,
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        border: '1px solid rgba(148, 163, 184, 0.28)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.48)',
        overflow: 'hidden',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {items.map((item, idx) => (
        <button
          key={item.title}
          type="button"
          onClick={item.action}
          style={{
            width: '100%',
            height: rowHeight,
            paddingLeft: 14,
            paddingRight: 14,
            background: 'transparent',
            border: 'none',
            borderTop: idx > 0 ? '1px solid rgba(148, 163, 184, 0.2)' : 'none',
            margin: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            justifyContent: 'center',
            gap: 4,
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <span
            style={{
              font: panelLabelFontCss(17, fontBoost),
              color: '#f1f5f9',
              lineHeight: 1.15,
              whiteSpace: 'nowrap',
            }}
          >
            {item.title}
          </span>
          <span
            style={{
              font: panelLabelFontCss(12, fontBoost),
              color: 'rgba(148, 163, 184, 0.85)',
              lineHeight: 1.15,
              whiteSpace: 'nowrap',
            }}
          >
            {item.subtitle}
          </span>
        </button>
      ))}
    </div>
  );
};
