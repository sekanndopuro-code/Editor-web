import React, { useRef, useState } from 'react';
import { DesignScreen, panelLabelFontCss, panelMenuFontCss } from '../state/EditorConstants';
import type { EditorState } from '../state/EditorState';

const MIN_LINES = 1;
const MAX_LINES = 64;
const DESIGN_W = 801.25;
const DESIGN_H = 356.25;
const LABEL_W = 166.5;
const LABEL_GAP = 20.5;
const BAR_W = 584;
const BAR_H = 35;
const BOX_SIZE = 36.5;
const BUTTON_W = 192.75;
const BUTTON_H = 50.75;

export const GridSettingsDialog: React.FC<{
  state: EditorState;
  designWidth: number;
  designHeight: number;
  compact: boolean;
}> = ({ state, designWidth, designHeight, compact }) => {
  const [lines, setLines] = useState<number>(state.gridLines);
  const [align, setAlign] = useState<boolean>(state.gridAlign);
  const barRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const fontBoost = compact ? DesignScreen.compactFontBoost : 1;
  const dialogScale = Math.min(1, (designWidth - 24) / DESIGN_W, (designHeight - 24) / DESIGN_H);

  const clamped = Math.min(Math.max(lines, MIN_LINES), MAX_LINES);
  const frac = (clamped - MIN_LINES) / (MAX_LINES - MIN_LINES);
  const fillW = BAR_W * frac;

  const updateBarFromClientX = (clientX: number) => {
    const el = barRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const localX = ((clientX - rect.left) / Math.max(rect.width, 1)) * BAR_W;
    const f = Math.min(Math.max(localX / BAR_W, 0), 1);
    const span = MAX_LINES - MIN_LINES;
    setLines(MIN_LINES + Math.round(f * span));
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0, 0, 0, 0.25)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: DESIGN_W,
          height: DESIGN_H,
          transform: `scale(${dialogScale})`,
          transformOrigin: 'center center',
        }}
      >

        <svg
          width={DESIGN_W}
          height={DESIGN_H}
          viewBox={`0 0 ${DESIGN_W} ${DESIGN_H}`}
          style={{ position: 'absolute', inset: 0, display: 'block' }}
        >
          <rect
            x={0.75}
            y={0.75}
            width={DESIGN_W - 1.5}
            height={DESIGN_H - 1.5}
            rx={4}
            ry={4}
            fill="rgba(18, 18, 20, 0.84)"
            stroke="rgba(255, 255, 255, 0.24)"
            strokeWidth={1.5}
          />
        </svg>

        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 46.25,
            height: BAR_H,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <div
            style={{
              width: LABEL_W,
              textAlign: 'right',
              color: '#ffffff',
              font: panelLabelFontCss(19, fontBoost),
              lineHeight: 1,
            }}
          >
            Grid lines
          </div>
          <div
            ref={barRef}
            onPointerDown={(e) => {
              e.stopPropagation();
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateBarFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return;
              updateBarFromClientX(e.clientX);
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
              marginLeft: LABEL_GAP,
              width: BAR_W,
              height: BAR_H,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              touchAction: 'none',
            }}
          >
            <svg
              width={BAR_W}
              height={BAR_H}
              viewBox={`0 0 ${BAR_W} ${BAR_H}`}
              style={{ position: 'absolute', inset: 0, display: 'block' }}
            >
              <defs>
                <clipPath id="gridBarClipMask">
                  <rect x={0} y={0} width={fillW} height={BAR_H} />
                </clipPath>
              </defs>
              <rect
                x={0.5}
                y={0.5}
                width={BAR_W - 1}
                height={BAR_H - 1}
                rx={3}
                ry={3}
                fill="rgba(16, 185, 129, 0.72)"
                clipPath="url(#gridBarClipMask)"
              />
              <rect
                x={0.5}
                y={0.5}
                width={BAR_W - 1}
                height={BAR_H - 1}
                rx={3}
                ry={3}
                fill="none"
                stroke="rgba(255, 255, 255, 0.45)"
                strokeWidth={1}
              />
            </svg>
            <span
              style={{
                position: 'relative',
                color: '#ffffff',
                font: panelMenuFontCss(23, fontBoost),
                lineHeight: 1,
                pointerEvents: 'none',
              }}
            >
              {lines}
            </span>
          </div>
        </div>

        <div
          onClick={() => setAlign((v) => !v)}
          style={{
            position: 'absolute',
            left: 0,
            top: 117.75,
            width: LABEL_W + LABEL_GAP + BOX_SIZE + 8,
            height: 44,
            display: 'flex',
            alignItems: 'center',
            cursor: 'pointer',
          }}
        >
          <div
            style={{
              width: LABEL_W,
              textAlign: 'right',
              color: '#ffffff',
              font: panelLabelFontCss(19, fontBoost),
              lineHeight: 1,
            }}
          >
            Grid align
          </div>
          <div
            style={{
              position: 'relative',
              marginLeft: LABEL_GAP,
              width: BOX_SIZE,
              height: BOX_SIZE,
              border: '2.4px solid #ffffff',
              boxSizing: 'border-box',
            }}
          >
            {align && (
              <svg
                width={BOX_SIZE}
                height={BOX_SIZE}
                viewBox={`0 0 ${BOX_SIZE} ${BOX_SIZE}`}
                style={{ position: 'absolute', inset: -2.4, display: 'block' }}
              >
                <polyline
                  points="8.2,19.5 14.2,25.5 28.5,11.5"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={3.2}
                  strokeLinecap="butt"
                  strokeLinejoin="miter"
                />
              </svg>
            )}
          </div>
        </div>

        <div
          style={{
            position: 'absolute',
            left: 197.5,
            top: 267,
            display: 'flex',
            gap: 21.5,
          }}
        >
          <GridActionButton
            title="戻る"
            onClick={() => {
              state.showGridDialog = false;
              state.emitUI();
            }}
          />
          <GridActionButton
            title="完了"
            onClick={() => {
              state.gridLines = lines;
              state.gridAlign = align;
              state.showGridDialog = false;
              state.emitUI();
            }}
          />
        </div>
      </div>
    </div>
  );
};

const GridActionButton: React.FC<{ title: string; onClick: () => void }> = ({ title, onClick }) => {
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
        width: BUTTON_W,
        height: BUTTON_H,
        backgroundColor: 'rgba(0, 0, 0, 0.25)',
        border: '1.75px solid #ffffff',
        color: '#ffffff',
        fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: 22,
        fontWeight: 300,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        opacity: pressed ? 0.55 : 1,
        padding: 0,
      }}
    >
      {title}
    </button>
  );
};
