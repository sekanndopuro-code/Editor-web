// Ported from Sources/UI/TestStartDialog.swift (mounted via Portal directly on document.body)
import React, { useEffect, useState } from 'react';
import { resetViewportScroll } from '../utils/viewportGuard';
import { createPortal } from 'react-dom';
import type { EditorState } from '../state/EditorState';

const BAR_W = 572;
const BAR_H = 50;
const BACK_W = 192.75;
const BACK_H = 50.75;
const DESIGN_W = 620;
const DESIGN_H = 360;

const CHOICE_CLIP = `polygon(0 0, calc(100% - 13.5px) 0, 100% 13.5px, 100% 100%, 8px 100%, 8px 26.5px, 0 18px)`;

export const TestStartDialog: React.FC<{
  state: EditorState;
  viewportW: number;
  viewportH: number;
}> = ({ state, viewportW, viewportH }) => {
  const [pressedIdx, setPressedIdx] = useState<number | null>(null);

  useEffect(() => {
    resetViewportScroll();
  }, []);
  const scale = Math.min(1, (viewportW - 24) / DESIGN_W, (viewportH - 24) / DESIGN_H);

  const choiceBar = (idx: number, title: string, onClick: () => void) => (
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
        position: 'relative',
        width: BAR_W,
        height: BAR_H,
        background: pressedIdx === idx ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.68)',
        border: 'none',
        clipPath: CHOICE_CLIP,
        color: '#ffffff',
        fontSize: 20,
        fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
        fontWeight: 400,
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.35)',
        padding: 0,
      }}
    >
      {title}
    </button>
  );

  const node = (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: 'var(--vv-top, 0px)',
        left: 'var(--vv-left, 0px)',
        width: 'var(--vv-width, 100%)',
        height: 'var(--vv-height, 100%)',
        zIndex: 90,
        backgroundColor: 'rgba(0, 0, 0, 0.45)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      <div
        style={{
          width: DESIGN_W,
          height: DESIGN_H,
          transform: `scale(${scale})`,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {choiceBar(0, 'この位置からテストする', () => state.startTestPlay(false))}
        <div style={{ height: 16 }} />
        {choiceBar(1, '曲の最初からテストする', () => state.startTestPlay(true))}
        <div style={{ height: 150 }} />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            state.showTestDialog = false;
            state.emitUI();
          }}
          style={{
            width: BACK_W,
            height: BACK_H,
            background: 'rgba(0, 0, 0, 0.28)',
            border: '1.75px solid #ffffff',
            color: '#ffffff',
            fontSize: 22,
            fontWeight: 300,
            fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
            cursor: 'pointer',
            boxSizing: 'border-box',
          }}
        >
          戻る
        </button>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
};
