// Clean capsule review status notice
import React, { useEffect, useRef, useState } from 'react';
import { DesignScreen, panelLabelFontCss } from '../state/EditorConstants';

const FADE_IN_MS = 80;
const HOLD_MS = 400;
const FADE_OUT_MS = 220;

export const ReviewNoticeLayer: React.FC<{ tick: number; compact: boolean }> = ({ tick, compact }) => {
  const [opacity, setOpacity] = useState(0);
  const [durationMs, setDurationMs] = useState(FADE_IN_MS);
  const [easing, setEasing] = useState<'ease-out' | 'ease-in'>('ease-out');
  const genRef = useRef(0);

  useEffect(() => {
    if (tick <= 0) return;
    genRef.current += 1;
    const mine = genRef.current;

    setDurationMs(FADE_IN_MS);
    setEasing('ease-out');
    setOpacity(1);

    const timer = window.setTimeout(() => {
      if (genRef.current !== mine) return;
      setDurationMs(FADE_OUT_MS);
      setEasing('ease-in');
      setOpacity(0);
    }, FADE_IN_MS + HOLD_MS);

    return () => window.clearTimeout(timer);
  }, [tick]);

  const fontBoost = compact ? DesignScreen.compactFontBoost : 1;

  return (
    <div
      style={{
        position: 'absolute',
        top: 22,
        left: '50%',
        transform: 'translateX(-50%)',
        padding: '7px 16px',
        borderRadius: 999,
        backgroundColor: 'rgba(15, 23, 42, 0.92)',
        border: '1px solid rgba(52, 211, 153, 0.45)',
        boxShadow: '0 6px 20px rgba(0, 0, 0, 0.45)',
        opacity,
        transition: `opacity ${durationMs}ms ${easing}`,
        pointerEvents: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        whiteSpace: 'nowrap',
      }}
    >
      <svg width={15} height={15} viewBox="0 0 16 16" fill="none" style={{ display: 'block', flexShrink: 0 }}>
        <circle cx={8} cy={8} r={7} stroke="#34D399" strokeWidth={1.6} />
        <path d="M 4.8 8.2 L 7.0 10.4 L 11.4 5.8" stroke="#34D399" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span
        style={{
          font: panelLabelFontCss(14, fontBoost),
          fontWeight: 600,
          color: '#f8fafc',
          lineHeight: 1,
        }}
      >
        0 issues found
      </span>
    </div>
  );
};

