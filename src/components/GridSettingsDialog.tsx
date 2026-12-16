// Clean rounded GridSettingsDialog modal
import React, { useRef, useState } from 'react';
import { DesignScreen, panelLabelFontCss, panelMenuFontCss } from '../state/EditorConstants';
import type { EditorState } from '../state/EditorState';

const MIN_LINES = 1;
const MAX_LINES = 64;
const PRESETS = [4, 8, 12, 16, 24, 32, 64] as const;
const CARD_W = 540;
const CARD_H = 336;
const ACCENT_CYAN = '#22D3EE';

export const GridSettingsDialog: React.FC<{
  state: EditorState;
  designWidth: number;
  designHeight: number;
  compact: boolean;
}> = ({ state, designWidth, designHeight, compact }) => {
  const [lines, setLines] = useState<number>(state.gridLines);
  const [align, setAlign] = useState<boolean>(state.gridAlign);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const fontBoost = compact ? DesignScreen.compactFontBoost : 1;
  const dialogScale = Math.min(1, (designWidth - 24) / CARD_W, (designHeight - 24) / CARD_H);

  const clamped = Math.min(Math.max(lines, MIN_LINES), MAX_LINES);
  const frac = (clamped - MIN_LINES) / (MAX_LINES - MIN_LINES);

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const f = Math.min(Math.max((clientX - rect.left) / Math.max(rect.width, 1), 0), 1);
    setLines(MIN_LINES + Math.round(f * (MAX_LINES - MIN_LINES)));
  };

  const close = () => {
    state.showGridDialog = false;
    state.emitUI();
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={close}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 50,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(2, 6, 23, 0.52)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: CARD_W,
          padding: '24px 28px',
          boxSizing: 'border-box',
          borderRadius: 16,
          backgroundColor: 'rgba(15, 23, 42, 0.94)',
          border: '1px solid rgba(148, 163, 184, 0.30)',
          boxShadow: '0 18px 44px rgba(0, 0, 0, 0.55)',
          transform: `scale(${dialogScale})`,
          transformOrigin: 'center center',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          color: '#f8fafc',
        }}
      >
        {/* Header + value + steppers */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ font: panelLabelFontCss(20, fontBoost), fontWeight: 700, color: '#f8fafc' }}>
            Grid Settings
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ font: panelLabelFontCss(15, fontBoost), color: 'rgba(203, 213, 225, 0.8)' }}>
              Grid lines
            </span>
            <StepperBtn
              label="−"
              onClick={() => setLines((v) => Math.max(MIN_LINES, v - 1))}
            />
            <span
              style={{
                minWidth: 38,
                textAlign: 'center',
                font: panelMenuFontCss(22, fontBoost),
                color: ACCENT_CYAN,
              }}
            >
              {lines}
            </span>
            <StepperBtn
              label="+"
              onClick={() => setLines((v) => Math.min(MAX_LINES, v + 1))}
            />
          </div>
        </div>

        {/* Full-width interactive track */}
        <div
          ref={trackRef}
          onPointerDown={(e) => {
            e.stopPropagation();
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            updateFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            draggingRef.current = false;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
          }}
          style={{
            position: 'relative',
            height: 28,
            display: 'flex',
            alignItems: 'center',
            cursor: 'pointer',
            touchAction: 'none',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: 8,
              borderRadius: 4,
              backgroundColor: 'rgba(30, 41, 59, 0.95)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${(frac * 100).toFixed(2)}%`,
                height: '100%',
                borderRadius: 4,
                backgroundColor: ACCENT_CYAN,
              }}
            />
          </div>
          <div
            style={{
              position: 'absolute',
              left: `${(frac * 100).toFixed(2)}%`,
              top: '50%',
              width: 20,
              height: 20,
              borderRadius: 10,
              transform: 'translate(-50%, -50%)',
              backgroundColor: '#f8fafc',
              border: `2.5px solid ${ACCENT_CYAN}`,
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.45)',
              pointerEvents: 'none',
            }}
          />
        </div>

        {/* Quick presets */}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
          {PRESETS.map((p) => {
            const active = lines === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => setLines(p)}
                style={{
                  flex: 1,
                  height: 34,
                  borderRadius: 8,
                  backgroundColor: active ? 'rgba(34, 211, 238, 0.20)' : 'rgba(30, 41, 59, 0.72)',
                  border: active ? `1.2px solid ${ACCENT_CYAN}` : '1px solid rgba(148, 163, 184, 0.25)',
                  color: active ? ACCENT_CYAN : '#e2e8f0',
                  font: panelMenuFontCss(15, fontBoost),
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                {p}
              </button>
            );
          })}
        </div>

        {/* Grid align switch row */}
        <button
          type="button"
          onClick={() => setAlign((v) => !v)}
          style={{
            height: 46,
            padding: '0 14px',
            borderRadius: 10,
            backgroundColor: 'rgba(30, 41, 59, 0.62)',
            border: '1px solid rgba(148, 163, 184, 0.22)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
            color: '#f8fafc',
          }}
        >
          <span style={{ font: panelLabelFontCss(17, fontBoost), color: '#f8fafc' }}>
            Grid align
          </span>
          <span
            style={{
              width: 44,
              height: 24,
              borderRadius: 12,
              backgroundColor: align ? ACCENT_CYAN : 'rgba(71, 85, 105, 0.75)',
              padding: 2,
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              justifyContent: align ? 'flex-end' : 'flex-start',
              transition: 'background-color 0.14s ease',
            }}
          >
            <span
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                backgroundColor: '#ffffff',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.35)',
              }}
            />
          </span>
        </button>

        {/* Cancel / Apply actions */}
        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', marginTop: 2 }}>
          <GridActionButton title="Cancel" onClick={close} />
          <GridActionButton
            title="Apply"
            primary
            onClick={() => {
              state.gridLines = lines;
              state.gridAlign = align;
              close();
            }}
          />
        </div>
      </div>
    </div>
  );
};

const StepperBtn: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    style={{
      width: 32,
      height: 32,
      borderRadius: 8,
      backgroundColor: 'rgba(30, 41, 59, 0.85)',
      border: '1px solid rgba(148, 163, 184, 0.32)',
      color: '#f8fafc',
      fontSize: 18,
      fontWeight: 600,
      lineHeight: 1,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      cursor: 'pointer',
      padding: 0,
    }}
  >
    {label}
  </button>
);

const GridActionButton: React.FC<{ title: string; primary?: boolean; onClick: () => void }> = ({
  title,
  primary = false,
  onClick,
}) => {
  const [pressed, setPressed] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      style={{
        minWidth: 112,
        height: 42,
        padding: '0 20px',
        borderRadius: 10,
        backgroundColor: primary ? 'rgba(34, 211, 238, 0.22)' : 'rgba(30, 41, 59, 0.78)',
        border: primary ? `1.5px solid ${ACCENT_CYAN}` : '1px solid rgba(148, 163, 184, 0.30)',
        color: primary ? ACCENT_CYAN : '#e2e8f0',
        fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: 16,
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        opacity: pressed ? 0.65 : 1,
      }}
    >
      {title}
    </button>
  );
};

