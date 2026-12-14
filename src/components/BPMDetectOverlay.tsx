// BPMDetectOverlay.tsx — Responsive floating HUD for BPM Detection Mode
// Includes: ms display + direct edit + ±1/±5ms nudge, Anchor Beat edit, 1st-marker auto-snap toggle (default OFF),
// beat-span quick presets + custom input, calculated BPM + rounding helper, preview click toggle, commit 1 / commit all.
import React, { useEffect, useState } from 'react';
import { BPMDetectCalculator } from '../core/BPMDetectModel';
import { SwiftColors } from '../state/EditorConstants';
import type { EditorState } from '../state/EditorState';

const SPAN_PRESETS = ['1/4', '1/2', '3/4', '1', '2', '4', '8', '16'] as const;

type ActivePopover = 'none' | 'span' | 'ms' | 'anchor';

export const BPMDetectOverlay: React.FC<{ state: EditorState; designScale?: number }> = ({
  state,
  designScale = 1,
}) => {
  const [popover, setPopover] = useState<ActivePopover>('none');
  const [spanInput, setSpanInput] = useState('');
  const [msInput, setMsInput] = useState('');
  const [anchorInput, setAnchorInput] = useState('');
  const [useRounded, setUseRounded] = useState(false);
  const [, setFrameTick] = useState(0);

  useEffect(() => {
    let lastAt = 0;
    return state.subscribeFrame(() => {
      if (!state.bpmDetectMode) return;
      const now = performance.now();
      if (state.isPlaying && now - lastAt < 80) return;
      lastAt = now;
      setFrameTick((t) => (t + 1) & 0x7fffffff);
    });
  }, [state]);

  // Compensate for DesignCanvas downscaling on phones while keeping the HUD sleek in 2 horizontal rows.
  const compact = state.compactLayout;
  const baseK = compact ? Math.min(1.75, Math.max(1.35, 0.78 / Math.max(0.38, designScale))) : 1;
  const k = baseK * 1.1;
  const sz = (v: number) => Math.round(v * k * 10) / 10;
  const btnMinH = compact ? Math.round(28 * k) : undefined;

  const calc = state.bpmDetect.computed();
  const focused = state.bpmDetectFocusedMarker();
  const activeSeg = state.bpmDetectActiveSegment();
  const validSegmentCount = calc.segments.filter((s) => s.bpm !== null).length;

  const displayMs = focused ? focused.marker.timeMs : Math.max(0, state.currentSec() * 1000);
  const displayBeatLabel = focused
    ? `${focused.isFirst ? '★' : ''}${focused.beat.label}`
    : state.snapBeat(state.timeMap.beatAtSec(Math.max(0, state.currentSec()))).label;

  const rawBpm = activeSeg?.bpm ?? null;
  const roundedCand = rawBpm !== null ? BPMDetectCalculator.roundedCandidate(rawBpm) : null;

  // Reset rounded toggle when switching segments or when no rounding candidate applies
  useEffect(() => {
    if (!roundedCand) setUseRounded(false);
  }, [activeSeg?.id, roundedCand?.value]);

  // Keep open popover inputs synchronized when markers/selection/anchor change externally (nudge, Undo, tap, etc.)
  useEffect(() => {
    if (popover === 'span') {
      if (activeSeg) {
        setSpanInput(activeSeg.spanText);
      } else {
        setPopover('none');
      }
    }
  }, [popover, activeSeg?.id, activeSeg?.spanText]);

  useEffect(() => {
    if (popover === 'ms') {
      if (focused) {
        setMsInput(focused.marker.timeMs.toFixed(1));
      } else {
        setPopover('none');
      }
    }
  }, [popover, focused?.marker.id, focused?.marker.timeMs]);

  useEffect(() => {
    if (popover === 'anchor') {
      setAnchorInput(state.bpmDetect.anchor.label);
    }
  }, [popover, state.bpmDetect.anchor.label]);

  const effectiveCommitBpm =
    useRounded && roundedCand ? roundedCand.value : rawBpm !== null ? rawBpm : undefined;

  const stopProp = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const openSpanPopover = () => {
    if (!activeSeg) {
      state.showToast('ノーツを2つ以上置くと拍数を変更できます');
      return;
    }
    if (popover === 'span') {
      setPopover('none');
      return;
    }
    setSpanInput(activeSeg.spanText);
    setPopover('span');
  };

  const openMsPopover = () => {
    if (!focused) {
      state.showToast('測定ノーツを置くと時刻を微調整できます');
      return;
    }
    if (popover === 'ms') {
      setPopover('none');
      return;
    }
    setMsInput(focused.marker.timeMs.toFixed(1));
    setPopover('ms');
  };

  const openAnchorPopover = () => {
    if (popover === 'anchor') {
      setPopover('none');
      return;
    }
    setAnchorInput(state.bpmDetect.anchor.label);
    setPopover('anchor');
  };

  const applySpan = (text: string) => {
    if (!activeSeg) return;
    if (state.updateBPMDetectSegmentSpan(activeSeg.toID, text)) {
      setPopover('none');
    }
  };

  const applyMs = () => {
    const normalized = msInput.trim().replace(/[０-９．。]/g, (c) => {
      if (c === '．' || c === '。') return '.';
      return String.fromCharCode(c.charCodeAt(0) - 0xff10 + 0x30);
    });
    const val = normalized.length > 0 ? Number(normalized) : NaN;
    if (!Number.isFinite(val) || val < 0 || val > 3_600_000) {
      state.showToast('0〜3,600,000 の数値 (ms) を入力してください');
      return;
    }
    if (state.setFocusedBPMMarkerMs(val)) {
      setPopover('none');
    }
  };

  const applyAnchor = () => {
    if (state.updateBPMDetectAnchorBeat(anchorInput)) {
      setPopover('none');
    }
  };

  const chipBtnStyle: React.CSSProperties = {
    border: `${compact ? 1.5 : 1}px solid rgba(255,255,255,0.24)`,
    background: 'rgba(255,255,255,0.10)',
    color: '#ffffff',
    borderRadius: sz(5),
    padding: `${sz(3.5)}px ${sz(7)}px`,
    minHeight: btnMinH,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: sz(11.5),
    fontWeight: 600,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    cursor: 'pointer',
    lineHeight: 1.1,
    whiteSpace: 'nowrap',
    boxSizing: 'border-box',
  };

  return (
    <div
      style={{
        position: 'absolute',
        top: sz(6),
        left: sz(8),
        right: sz(8),
        zIndex: 20,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: sz(6),
        pointerEvents: 'none',
      }}
    >
      {/* Main responsive floating HUD */}
      <div
        onPointerDown={stopProp}
        onPointerUp={stopProp}
        onClick={stopProp}
        onWheel={stopProp}
        style={{
          maxWidth: '100%',
          pointerEvents: 'auto',
          background: 'rgba(10, 12, 16, 0.86)',
          border: `${compact ? 1.5 : 1}px solid rgba(255, 255, 255, 0.30)`,
          borderRadius: sz(10),
          padding: `${sz(5)}px ${sz(9)}px`,
          display: 'flex',
          flexDirection: 'column',
          gap: sz(5),
          backdropFilter: 'blur(6px)',
          boxShadow: '0 4px 16px rgba(0,0,0,0.45)',
          boxSizing: 'border-box',
        }}
      >
        {/* Row 1: ms + nudge + Beat (anchor edit) + 1st-marker snap toggle */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: sz(6),
          }}
        >
          {/* Time (ms) clickable for direct input */}
          <button
            type="button"
            onClick={openMsPopover}
            title="タップして時刻(ms)を直接入力"
            style={{
              ...chipBtnStyle,
              background: popover === 'ms' ? 'rgba(100,255,218,0.22)' : 'rgba(255,255,255,0.10)',
              borderColor: popover === 'ms' ? '#64ffda' : 'rgba(255,255,255,0.28)',
              padding: `${sz(3.5)}px ${sz(8)}px`,
              fontSize: sz(12.5),
            }}
          >
            {Math.max(0, displayMs).toFixed(1)} ms
          </button>

          {/* ±1ms / ±5ms nudge buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: sz(3.5) }}>
            {([-5, -1, 1, 5] as const).map((delta) => (
              <button
                key={delta}
                type="button"
                disabled={!focused}
                onClick={() => state.nudgeFocusedBPMMarker(delta)}
                style={{
                  ...chipBtnStyle,
                  opacity: focused ? 1 : 0.35,
                  cursor: focused ? 'pointer' : 'default',
                  padding: `${sz(3.5)}px ${sz(6)}px`,
                  minWidth: compact ? Math.round(34 * k) : undefined,
                  fontSize: sz(11.5),
                }}
              >
                {delta > 0 ? `+${delta}` : String(delta)}
              </button>
            ))}
          </div>

          <div style={{ width: 1, height: sz(18), background: 'rgba(255,255,255,0.22)' }} />

          {/* Beat (clickable to edit 1st marker Anchor Beat) */}
          <button
            type="button"
            onClick={openAnchorPopover}
            title="タップして1個目の基準Beatを変更"
            style={{
              ...chipBtnStyle,
              background: popover === 'anchor' ? 'rgba(255,215,64,0.22)' : 'rgba(255,255,255,0.08)',
              borderColor: popover === 'anchor' ? '#ffd740' : 'rgba(255,215,64,0.40)',
              color: '#ffe57f',
              padding: `${sz(3.5)}px ${sz(8)}px`,
              fontSize: sz(11.5),
            }}
          >
            Beat {displayBeatLabel}
          </button>

          {/* 1st marker auto-snap toggle (default OFF) */}
          <button
            type="button"
            onClick={() => state.toggleBPMDetectSnapFirstMarker()}
            title="1個目のノーツを既存BPM＋オフセットへ自動スナップするかどうか"
            style={{
              ...chipBtnStyle,
              background: state.bpmDetect.snapFirstMarker
                ? 'rgba(255, 215, 64, 0.90)'
                : 'rgba(255, 255, 255, 0.10)',
              color: state.bpmDetect.snapFirstMarker ? '#111111' : 'rgba(255,255,255,0.85)',
              borderColor: state.bpmDetect.snapFirstMarker
                ? '#ffd740'
                : 'rgba(255,255,255,0.24)',
              fontFamily: 'inherit',
              fontSize: sz(11),
              padding: `${sz(3.5)}px ${sz(8)}px`,
            }}
          >
            基準スナップ {state.bpmDetect.snapFirstMarker ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Row 2: Beat span + Calculated BPM (+ round helper) + Preview Click + Commit */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: sz(6),
          }}
        >
          {/* Beat Span selector */}
          <button
            type="button"
            onClick={openSpanPopover}
            style={{
              display: 'inline-flex',
              alignItems: 'baseline',
              justifyContent: 'center',
              gap: sz(4),
              minHeight: btnMinH,
              padding: `${sz(3.5)}px ${sz(8.5)}px`,
              borderRadius: sz(6),
              border: `${compact ? 1.5 : 1}px solid ${popover === 'span' ? SwiftColors.laneCyan : 'rgba(255,255,255,0.28)'}`,
              background: popover === 'span' ? 'rgba(102, 207, 237, 0.18)' : 'rgba(255,255,255,0.10)',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              boxSizing: 'border-box',
            }}
          >
            <span style={{ fontSize: sz(10), color: 'rgba(255,255,255,0.72)' }}>拍数</span>
            <span
              style={{
                fontSize: sz(13),
                fontWeight: 700,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                color: activeSeg ? SwiftColors.laneCyan : 'rgba(255,255,255,0.45)',
              }}
            >
              {activeSeg ? `${activeSeg.spanText} 拍` : '-- 拍'}
            </span>
          </button>

          {/* Calculated BPM readout */}
          <div style={{ display: 'flex', alignItems: 'center', gap: sz(5) }}>
            <span style={{ fontSize: sz(10), color: 'rgba(255,255,255,0.70)' }}>BPM</span>
            <span
              style={{
                fontSize: sz(15.5),
                fontWeight: 700,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                color: rawBpm !== null ? '#66ffd1' : 'rgba(255,255,255,0.40)',
                whiteSpace: 'nowrap',
              }}
            >
              {effectiveCommitBpm !== undefined ? effectiveCommitBpm.toFixed(3) : '---.---'}
            </span>
            {roundedCand && (
              <button
                type="button"
                onClick={() => setUseRounded((prev) => !prev)}
                title="整数/0.5刻みへの丸め候補を切り替え"
                style={{
                  ...chipBtnStyle,
                  background: useRounded ? '#66ffd1' : 'rgba(102,255,209,0.15)',
                  color: useRounded ? '#0b1512' : '#66ffd1',
                  borderColor: '#66ffd1',
                  fontSize: sz(11),
                  padding: `${sz(2.5)}px ${sz(7)}px`,
                }}
              >
                {useRounded ? `丸め中 ${roundedCand.label}` : `≈${roundedCand.label}`}
              </button>
            )}
          </div>

          <div style={{ width: 1, height: sz(18), background: 'rgba(255,255,255,0.22)' }} />

          {/* Preview Click / Grid toggle */}
          <button
            type="button"
            onClick={() => state.toggleBPMDetectPreviewClick()}
            style={{
              minHeight: btnMinH,
              padding: `${sz(4)}px ${sz(9)}px`,
              borderRadius: sz(6),
              fontSize: sz(11.5),
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: state.bpmDetect.previewClick ? '#66ffd1' : 'rgba(255,255,255,0.12)',
              color: state.bpmDetect.previewClick ? '#0b1512' : '#ffffff',
              border: state.bpmDetect.previewClick
                ? `${compact ? 1.5 : 1}px solid #66ffd1`
                : `${compact ? 1.5 : 1}px solid rgba(255,255,255,0.28)`,
              boxSizing: 'border-box',
            }}
          >
            仮クリック {state.bpmDetect.previewClick ? 'ON' : 'OFF'}
          </button>

          {/* Commit active segment */}
          <button
            type="button"
            disabled={rawBpm === null}
            onClick={() => state.commitSelectedBPMSegment({ useRounded })}
            style={{
              minHeight: btnMinH,
              padding: `${sz(4)}px ${sz(11)}px`,
              borderRadius: sz(6),
              fontSize: sz(12),
              fontWeight: 700,
              border: 'none',
              cursor: rawBpm !== null ? 'pointer' : 'default',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: rawBpm !== null ? SwiftColors.panelBlue : 'rgba(255,255,255,0.14)',
              color: '#ffffff',
              opacity: rawBpm !== null ? 1 : 0.55,
              whiteSpace: 'nowrap',
              boxSizing: 'border-box',
            }}
          >
            確定
          </button>

          {/* Commit all valid segments */}
          {validSegmentCount >= 2 && (
            <button
              type="button"
              onClick={() => state.commitAllBPMSegments(useRounded)}
              style={{
                minHeight: btnMinH,
                padding: `${sz(4)}px ${sz(9)}px`,
                borderRadius: sz(6),
                fontSize: sz(11.5),
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(71, 140, 240, 0.65)',
                border: `${compact ? 1.5 : 1}px solid ${SwiftColors.panelBlue}`,
                color: '#ffffff',
                whiteSpace: 'nowrap',
                boxSizing: 'border-box',
              }}
            >
              全確定({validSegmentCount})
            </button>
          )}
        </div>
      </div>

      {/* Inline Popover: Beat Span Presets + Custom Input */}
      {popover === 'span' && activeSeg && (
        <div
          onPointerDown={stopProp}
          onPointerUp={stopProp}
          onClick={stopProp}
          onWheel={stopProp}
          style={{
            pointerEvents: 'auto',
            maxWidth: '100%',
            background: 'rgba(14, 17, 24, 0.96)',
            border: `${compact ? 1.5 : 1}px solid rgba(102, 207, 237, 0.55)`,
            borderRadius: sz(10),
            padding: `${sz(8)}px ${sz(10)}px`,
            display: 'flex',
            flexDirection: 'column',
            gap: sz(6),
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
            minWidth: sz(240),
          }}
        >
          <div style={{ fontSize: sz(11.5), color: 'rgba(255,255,255,0.80)', fontWeight: 600 }}>
            ノーツ間の拍数を選択・入力
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: sz(5) }}>
            {SPAN_PRESETS.map((preset) => {
              const active = activeSeg.spanText === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applySpan(preset)}
                  style={{
                    ...chipBtnStyle,
                    background: active ? SwiftColors.laneCyan : 'rgba(255,255,255,0.12)',
                    color: active ? '#0b1518' : '#ffffff',
                    borderColor: active ? SwiftColors.laneCyan : 'rgba(255,255,255,0.26)',
                    padding: `${sz(4)}px ${sz(9)}px`,
                    minWidth: compact ? Math.round(38 * k) : undefined,
                    fontSize: sz(12.5),
                  }}
                >
                  {preset}
                </button>
              );
            })}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              applySpan(spanInput);
            }}
            style={{ display: 'flex', gap: sz(5), alignItems: 'center' }}
          >
            <input
              type="text"
              value={spanInput}
              onChange={(e) => setSpanInput(e.target.value)}
              placeholder="例: 4, 1/3, 1:1/4, 0.5"
              style={{
                flex: 1,
                minWidth: sz(120),
                minHeight: btnMinH,
                background: 'rgba(255,255,255,0.10)',
                border: `${compact ? 1.5 : 1}px solid rgba(255,255,255,0.28)`,
                borderRadius: sz(5),
                color: '#ffffff',
                padding: `${sz(4)}px ${sz(8)}px`,
                fontSize: Math.max(16, sz(12.5)),
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                boxSizing: 'border-box',
              }}
            />
            <button
              type="submit"
              style={{
                ...chipBtnStyle,
                background: SwiftColors.panelBlue,
                borderColor: SwiftColors.panelBlue,
                padding: `${sz(4)}px ${sz(10)}px`,
              }}
            >
              OK
            </button>
            <button
              type="button"
              onClick={() => setPopover('none')}
              style={{ ...chipBtnStyle, padding: `${sz(4)}px ${sz(8)}px` }}
            >
              ×
            </button>
          </form>
        </div>
      )}

      {/* Inline Popover: Direct ms input */}
      {popover === 'ms' && focused && (
        <form
          onPointerDown={stopProp}
          onPointerUp={stopProp}
          onClick={stopProp}
          onWheel={stopProp}
          onSubmit={(e) => {
            e.preventDefault();
            applyMs();
          }}
          style={{
            pointerEvents: 'auto',
            maxWidth: '100%',
            background: 'rgba(14, 17, 24, 0.96)',
            border: `${compact ? 1.5 : 1}px solid rgba(100, 255, 218, 0.55)`,
            borderRadius: sz(10),
            padding: `${sz(8)}px ${sz(10)}px`,
            display: 'flex',
            alignItems: 'center',
            gap: sz(6),
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
          }}
        >
          <span style={{ fontSize: sz(11.5), color: 'rgba(255,255,255,0.80)' }}>時刻 (ms)</span>
          <input
            type="text"
            inputMode="decimal"
            value={msInput}
            onChange={(e) => setMsInput(e.target.value)}
            style={{
              width: sz(104),
              minHeight: btnMinH,
              background: 'rgba(255,255,255,0.10)',
              border: `${compact ? 1.5 : 1}px solid rgba(255,255,255,0.28)`,
              borderRadius: sz(5),
              color: '#ffffff',
              padding: `${sz(4)}px ${sz(8)}px`,
              fontSize: Math.max(16, sz(12.5)),
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              boxSizing: 'border-box',
            }}
          />
          <button
            type="submit"
            style={{
              ...chipBtnStyle,
              background: SwiftColors.panelBlue,
              borderColor: SwiftColors.panelBlue,
              padding: `${sz(4)}px ${sz(10)}px`,
            }}
          >
            OK
          </button>
          <button
            type="button"
            onClick={() => setPopover('none')}
            style={{ ...chipBtnStyle, padding: `${sz(4)}px ${sz(8)}px` }}
          >
            ×
          </button>
        </form>
      )}

      {/* Inline Popover: Anchor Beat input */}
      {popover === 'anchor' && (
        <form
          onPointerDown={stopProp}
          onPointerUp={stopProp}
          onClick={stopProp}
          onWheel={stopProp}
          onSubmit={(e) => {
            e.preventDefault();
            applyAnchor();
          }}
          style={{
            pointerEvents: 'auto',
            maxWidth: '100%',
            background: 'rgba(14, 17, 24, 0.96)',
            border: `${compact ? 1.5 : 1}px solid rgba(255, 215, 64, 0.55)`,
            borderRadius: sz(10),
            padding: `${sz(8)}px ${sz(10)}px`,
            display: 'flex',
            alignItems: 'center',
            gap: sz(6),
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
          }}
        >
          <span style={{ fontSize: sz(11.5), color: '#ffe57f' }}>1個目の基準Beat</span>
          <input
            type="text"
            value={anchorInput}
            onChange={(e) => setAnchorInput(e.target.value)}
            placeholder="例: 0, 32, 16:1/2"
            style={{
              width: sz(104),
              minHeight: btnMinH,
              background: 'rgba(255,255,255,0.10)',
              border: `${compact ? 1.5 : 1}px solid rgba(255,255,255,0.28)`,
              borderRadius: sz(5),
              color: '#ffffff',
              padding: `${sz(4)}px ${sz(8)}px`,
              fontSize: Math.max(16, sz(12.5)),
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              boxSizing: 'border-box',
            }}
          />
          <button
            type="submit"
            style={{
              ...chipBtnStyle,
              background: SwiftColors.panelBlue,
              borderColor: SwiftColors.panelBlue,
              padding: `${sz(4)}px ${sz(10)}px`,
            }}
          >
            OK
          </button>
          <button
            type="button"
            onClick={() => setPopover('none')}
            style={{ ...chipBtnStyle, padding: `${sz(4)}px ${sz(8)}px` }}
          >
            ×
          </button>
        </form>
      )}
    </div>
  );
};
