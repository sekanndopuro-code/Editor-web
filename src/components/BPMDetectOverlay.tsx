// BPMDetectOverlay.tsx — Responsive floating HUD for BPM Detection Mode
// Includes: ms display + direct edit + ±1/±5ms nudge, Anchor Beat edit, 1st-marker auto-snap toggle (default OFF),
// beat-span quick presets + custom input, calculated BPM + rounding helper, preview click toggle, commit 1 / commit all.
import React, { useEffect, useState } from 'react';
import { BPMDetectCalculator } from '../core/BPMDetectModel';
import { SwiftColors } from '../state/EditorConstants';
import type { EditorState } from '../state/EditorState';

const SPAN_PRESETS = ['1/4', '1/2', '3/4', '1', '2', '4', '8', '16'] as const;

type ActivePopover = 'none' | 'span' | 'ms' | 'anchor';

export const BPMDetectOverlay: React.FC<{ state: EditorState }> = ({ state }) => {
  const [popover, setPopover] = useState<ActivePopover>('none');
  const [spanInput, setSpanInput] = useState('');
  const [msInput, setMsInput] = useState('');
  const [anchorInput, setAnchorInput] = useState('');
  const [useRounded, setUseRounded] = useState(false);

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
    const val = Number(normalized);
    if (!Number.isFinite(val) || val < 0) {
      state.showToast('0 以上の数値 (ms) を入力してください');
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
    border: '1px solid rgba(255,255,255,0.24)',
    background: 'rgba(255,255,255,0.10)',
    color: '#ffffff',
    borderRadius: 5,
    padding: '3px 6px',
    fontSize: 11,
    fontWeight: 600,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    cursor: 'pointer',
    lineHeight: 1.1,
    whiteSpace: 'nowrap',
  };

  return (
    <div
      onPointerDown={stopProp}
      onPointerUp={stopProp}
      onClick={stopProp}
      onWheel={stopProp}
      style={{
        position: 'absolute',
        top: 8,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 20,
        maxWidth: 'calc(100% - 16px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 6,
        pointerEvents: 'auto',
      }}
    >
      {/* Main responsive floating HUD */}
      <div
        style={{
          background: 'rgba(10, 12, 16, 0.84)',
          border: '1px solid rgba(255, 255, 255, 0.30)',
          borderRadius: 10,
          padding: '6px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          backdropFilter: 'blur(6px)',
          boxShadow: '0 4px 16px rgba(0,0,0,0.45)',
        }}
      >
        {/* Row 1: ms + nudge + Beat (anchor edit) + 1st-marker snap toggle */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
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
              padding: '3px 7px',
              fontSize: 12,
            }}
          >
            {Math.max(0, displayMs).toFixed(1)} ms
          </button>

          {/* ±1ms / ±5ms nudge buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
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
                  padding: '3px 5px',
                  fontSize: 10.5,
                }}
              >
                {delta > 0 ? `+${delta}` : String(delta)}
              </button>
            ))}
          </div>

          <div style={{ width: 1, height: 18, background: 'rgba(255,255,255,0.22)' }} />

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
              padding: '3px 7px',
              fontSize: 11,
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
              color: state.bpmDetect.snapFirstMarker ? '#111111' : 'rgba(255,255,255,0.78)',
              borderColor: state.bpmDetect.snapFirstMarker
                ? '#ffd740'
                : 'rgba(255,255,255,0.24)',
              fontFamily: 'inherit',
              fontSize: 10.5,
              padding: '3px 7px',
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
            gap: 6,
          }}
        >
          {/* Beat Span selector */}
          <button
            type="button"
            onClick={openSpanPopover}
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 4,
              padding: '3px 8px',
              borderRadius: 6,
              border: `1px solid ${popover === 'span' ? SwiftColors.laneCyan : 'rgba(255,255,255,0.28)'}`,
              background: popover === 'span' ? 'rgba(102, 207, 237, 0.18)' : 'rgba(255,255,255,0.10)',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <span style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.68)' }}>拍数</span>
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                color: activeSeg ? SwiftColors.laneCyan : 'rgba(255,255,255,0.45)',
              }}
            >
              {activeSeg ? `${activeSeg.spanText} 拍` : '-- 拍'}
            </span>
          </button>

          {/* Calculated BPM readout */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
            <span style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.65)' }}>BPM</span>
            <span
              style={{
                fontSize: 15,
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
                  fontSize: 10.5,
                  padding: '2px 6px',
                }}
              >
                {useRounded ? `丸め中 ${roundedCand.label}` : `≈${roundedCand.label}`}
              </button>
            )}
          </div>

          <div style={{ width: 1, height: 18, background: 'rgba(255,255,255,0.22)' }} />

          {/* Preview Click / Grid toggle */}
          <button
            type="button"
            onClick={() => state.toggleBPMDetectPreviewClick()}
            style={{
              padding: '4px 8px',
              borderRadius: 6,
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              background: state.bpmDetect.previewClick ? '#66ffd1' : 'rgba(255,255,255,0.12)',
              color: state.bpmDetect.previewClick ? '#0b1512' : '#ffffff',
              border: state.bpmDetect.previewClick
                ? '1px solid #66ffd1'
                : '1px solid rgba(255,255,255,0.28)',
            }}
          >
            仮クリック {state.bpmDetect.previewClick ? 'ON' : 'OFF'}
          </button>

          {/* Commit active segment */}
          <button
            type="button"
            disabled={rawBpm === null}
            onClick={() => state.commitSelectedBPMSegment(effectiveCommitBpm)}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              fontSize: 11.5,
              fontWeight: 700,
              border: 'none',
              cursor: rawBpm !== null ? 'pointer' : 'default',
              background: rawBpm !== null ? SwiftColors.panelBlue : 'rgba(255,255,255,0.14)',
              color: '#ffffff',
              opacity: rawBpm !== null ? 1 : 0.55,
              whiteSpace: 'nowrap',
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
                padding: '4px 8px',
                borderRadius: 6,
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                background: 'rgba(71, 140, 240, 0.65)',
                border: `1px solid ${SwiftColors.panelBlue}`,
                color: '#ffffff',
                whiteSpace: 'nowrap',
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
          style={{
            background: 'rgba(14, 17, 24, 0.96)',
            border: '1px solid rgba(102, 207, 237, 0.55)',
            borderRadius: 10,
            padding: '8px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
            minWidth: 240,
          }}
        >
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.75)', fontWeight: 600 }}>
            ノーツ間の拍数を選択・入力
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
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
                    padding: '4px 8px',
                    fontSize: 12,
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
            style={{ display: 'flex', gap: 5, alignItems: 'center' }}
          >
            <input
              type="text"
              value={spanInput}
              onChange={(e) => setSpanInput(e.target.value)}
              placeholder="例: 4, 1/3, 1:1/4, 0.5"
              style={{
                flex: 1,
                minWidth: 120,
                background: 'rgba(255,255,255,0.10)',
                border: '1px solid rgba(255,255,255,0.28)',
                borderRadius: 5,
                color: '#ffffff',
                padding: '4px 7px',
                fontSize: 12,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            />
            <button
              type="submit"
              style={{
                ...chipBtnStyle,
                background: SwiftColors.panelBlue,
                borderColor: SwiftColors.panelBlue,
                padding: '4px 9px',
              }}
            >
              OK
            </button>
            <button
              type="button"
              onClick={() => setPopover('none')}
              style={{ ...chipBtnStyle, padding: '4px 7px' }}
            >
              ×
            </button>
          </form>
        </div>
      )}

      {/* Inline Popover: Direct ms input */}
      {popover === 'ms' && focused && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyMs();
          }}
          style={{
            background: 'rgba(14, 17, 24, 0.96)',
            border: '1px solid rgba(100, 255, 218, 0.55)',
            borderRadius: 10,
            padding: '8px 10px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
          }}
        >
          <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.75)' }}>時刻 (ms)</span>
          <input
            type="text"
            inputMode="decimal"
            value={msInput}
            onChange={(e) => setMsInput(e.target.value)}
            style={{
              width: 96,
              background: 'rgba(255,255,255,0.10)',
              border: '1px solid rgba(255,255,255,0.28)',
              borderRadius: 5,
              color: '#ffffff',
              padding: '4px 7px',
              fontSize: 12,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          />
          <button
            type="submit"
            style={{
              ...chipBtnStyle,
              background: SwiftColors.panelBlue,
              borderColor: SwiftColors.panelBlue,
              padding: '4px 9px',
            }}
          >
            OK
          </button>
          <button
            type="button"
            onClick={() => setPopover('none')}
            style={{ ...chipBtnStyle, padding: '4px 7px' }}
          >
            ×
          </button>
        </form>
      )}

      {/* Inline Popover: Anchor Beat input */}
      {popover === 'anchor' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyAnchor();
          }}
          style={{
            background: 'rgba(14, 17, 24, 0.96)',
            border: '1px solid rgba(255, 215, 64, 0.55)',
            borderRadius: 10,
            padding: '8px 10px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
          }}
        >
          <span style={{ fontSize: 11, color: '#ffe57f' }}>1個目の基準Beat</span>
          <input
            type="text"
            value={anchorInput}
            onChange={(e) => setAnchorInput(e.target.value)}
            placeholder="例: 0, 32, 16:1/2"
            style={{
              width: 96,
              background: 'rgba(255,255,255,0.10)',
              border: '1px solid rgba(255,255,255,0.28)',
              borderRadius: 5,
              color: '#ffffff',
              padding: '4px 7px',
              fontSize: 12,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          />
          <button
            type="submit"
            style={{
              ...chipBtnStyle,
              background: SwiftColors.panelBlue,
              borderColor: SwiftColors.panelBlue,
              padding: '4px 9px',
            }}
          >
            OK
          </button>
          <button
            type="button"
            onClick={() => setPopover('none')}
            style={{ ...chipBtnStyle, padding: '4px 7px' }}
          >
            ×
          </button>
        </form>
      )}
    </div>
  );
};
