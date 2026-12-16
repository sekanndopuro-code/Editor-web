// ReviewNotice.swift :: ReviewNoticeShape + ReviewNoticeLayer
import React, { useEffect, useRef, useState } from 'react';
import { DesignScreen, panelLabelFontCss } from '../state/EditorConstants';

const FADE_IN_MS = 80; // ReviewNotice.swift :: ReviewNoticeLayer.fadeIn (0.08s)
const HOLD_MS = 400; // ReviewNotice.swift :: ReviewNoticeLayer.hold (0.4s)
const FADE_OUT_MS = 220; // ReviewNotice.swift :: ReviewNoticeLayer.fadeOut (0.22s)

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
  const W = 168; // ReviewNotice.swift :: ReviewNoticeLayer (width: 168)
  const H = 34; // ReviewNotice.swift :: ReviewNoticeLayer (height: 34)

  return (
    <div
      style={{
        position: 'absolute',
        top: 22, // ReviewNotice.swift :: ReviewNoticeLayer (padding .top 22)
        left: '50%',
        transform: 'translateX(-50%)',
        width: W,
        height: H,
        opacity,
        transition: `opacity ${durationMs}ms ${easing}`,
        pointerEvents: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        style={{ position: 'absolute', inset: 0, display: 'block' }}
      >
        <rect
          x={0.5}
          y={0.5}
          width={W - 1}
          height={H - 1}
          rx={4}
          ry={4}
          fill="rgba(18, 18, 20, 0.82)"
          stroke="rgba(255, 255, 255, 0.24)"
          strokeWidth={1}
        />
      </svg>
      <span
        style={{
          position: 'relative',
          font: panelLabelFontCss(16, fontBoost), // ReviewNotice.swift :: ReviewNoticeLayer (font 16)
          color: '#ffffff',
          lineHeight: 1,
        }}
      >
        0 issue found
      </span>
    </div>
  );
};
