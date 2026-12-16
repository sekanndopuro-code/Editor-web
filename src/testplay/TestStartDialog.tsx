// Test play launch modal (mounted via Portal directly on document.body)
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EditorState } from '../state/EditorState';
import { resetViewportScroll } from '../utils/viewportGuard';

const CARD_W = 440;
const CARD_H = 310;
const ACCENT_CYAN = '#22D3EE';

export const TestStartDialog: React.FC<{
  state: EditorState;
  viewportW: number;
  viewportH: number;
}> = ({ state, viewportW, viewportH }) => {
  const [pressedIdx, setPressedIdx] = useState<number | null>(null);

  useEffect(() => {
    resetViewportScroll();
  }, []);

  const scale = Math.min(1, (viewportW - 24) / CARD_W, (viewportH - 24) / CARD_H);
  const curBeat = state.currentBeat();
  const curTime = state.timeString(state.currentSec());

  const close = () => {
    state.showTestDialog = false;
    state.emitUI();
  };

  const choiceBar = (
    idx: number,
    title: string,
    subtitle: string,
    primary: boolean,
    onClick: () => void
  ) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onPointerDown={() => setPressedIdx(idx)}
      onPointerUp={() => setPressedIdx(null)}
      onPointerLeave={() => setPressedIdx(null)}
      onPointerCancel={() => setPressedIdx(null)}
      style={{
        width: '100%',
        height: 54,
        padding: '0 18px',
        borderRadius: 12,
        backgroundColor:
          pressedIdx === idx
            ? 'rgba(34, 211, 238, 0.28)'
            : primary
              ? 'rgba(34, 211, 238, 0.16)'
              : 'rgba(30, 41, 59, 0.78)',
        border: primary ? `1.5px solid ${ACCENT_CYAN}` : '1px solid rgba(148, 163, 184, 0.30)',
        color: primary ? ACCENT_CYAN : '#f8fafc',
        fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: 16,
        fontWeight: 600,
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxSizing: 'border-box',
      }}
    >
      <span>{title}</span>
      <span
        style={{
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontSize: 13,
          fontWeight: 600,
          color: primary ? ACCENT_CYAN : 'rgba(203, 213, 225, 0.75)',
        }}
      >
        {subtitle}
      </span>
    </button>
  );

  const node = (
    <div
      onClick={close}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        backgroundColor: 'rgba(2, 6, 23, 0.55)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: CARD_W,
          padding: 24,
          boxSizing: 'border-box',
          borderRadius: 18,
          backgroundColor: 'rgba(15, 23, 42, 0.95)',
          border: '1px solid rgba(148, 163, 184, 0.30)',
          boxShadow: '0 18px 44px rgba(0, 0, 0, 0.55)',
          transform: `scale(${scale})`,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 4 }}>
          <span
            style={{
              fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
              fontSize: 20,
              fontWeight: 700,
              color: '#f8fafc',
            }}
          >
            Test Play
          </span>
          <span
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 13,
              color: 'rgba(203, 213, 225, 0.78)',
            }}
          >
            {`Beat ${curBeat.toFixed(2)}  ·  ${curTime}`}
          </span>
        </div>

        {choiceBar(0, 'From Current Position', curTime, true, () => state.startTestPlay(false))}
        {choiceBar(1, 'From Start', '0:00', false, () => state.startTestPlay(true))}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            close();
          }}
          style={{
            marginTop: 6,
            height: 42,
            borderRadius: 10,
            backgroundColor: 'rgba(30, 41, 59, 0.55)',
            border: '1px solid rgba(148, 163, 184, 0.25)',
            color: '#cbd5e1',
            fontSize: 15,
            fontWeight: 600,
            fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
            cursor: 'pointer',
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
};

