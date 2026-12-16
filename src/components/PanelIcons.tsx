import React from 'react';
import { SwiftColors } from '../state/EditorConstants';

export type PanelIconKind =
  | 'edit'
  | 'bpm'
  | 'effect'
  | 'test'
  | 'meta'
  | 'setting'
  | 'back'
  | 'note'
  | 'wipe'
  | 'slide'
  | 'done'
  | 'remove'
  | 'adv'
  | 'more'
  | 'undo'
  | 'redo'
  | 'speed'
  | 'divide';

function buildGearPath(): string {
  const teeth = 8;
  const tip = 15.6;
  const root = 12.0;
  const tipHalf = 9.0;
  const rootHalf = 13.5;
  const step = 360.0 / teeth;
  const pt = (r: number, deg: number) => {
    const a = (deg * Math.PI) / 180.0;
    return `${(r * Math.cos(a)).toFixed(3)} ${(r * Math.sin(a)).toFixed(3)}`;
  };
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const c0 = -90.0 + i * step;
    const a = pt(root, c0 - rootHalf);
    d += i === 0 ? `M ${a}` : ` L ${a}`;
    d += ` L ${pt(tip, c0 - tipHalf)}`;
    d += ` L ${pt(tip, c0 + tipHalf)}`;
    d += ` L ${pt(root, c0 + rootHalf)}`;
    const gap = step - rootHalf * 2;
    for (let k = 1; k <= 2; k++) {
      d += ` L ${pt(root, c0 + rootHalf + (gap * k) / 3.0)}`;
    }
  }
  return d + ' Z';
}

const GEAR_PATH = buildGearPath();

function buildSpeedArcPath(): string {
  const cx = 0;
  const cy = 2;
  const r = 13.5;
  const s = (150 * Math.PI) / 180;
  const e = (390 * Math.PI) / 180;
  const x0 = (cx + r * Math.cos(s)).toFixed(3);
  const y0 = (cy + r * Math.sin(s)).toFixed(3);
  const x1 = (cx + r * Math.cos(e)).toFixed(3);
  const y1 = (cy + r * Math.sin(e)).toFixed(3);
  return `M ${x0} ${y0} A ${r} ${r} 0 1 1 ${x1} ${y1} M 0 2 L 7.5 -6.5`;
}

const SPEED_ARC_PATH = buildSpeedArcPath();

export const PanelIconView: React.FC<{ kind: PanelIconKind; color: string; compact?: boolean }> = ({
  kind,
  color,
  compact = false,
}) => {
  const sw = 3.2;
  const h = compact ? 30 : 42;
  const w = compact ? 36 : 50;

  const renderShape = () => {
    switch (kind) {
      case 'setting':
        return (
          <>
            <path d={GEAR_PATH} fill="none" stroke={color} strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round" />
            <circle cx={0} cy={0} r={5.2} fill="none" stroke={color} strokeWidth={3.6} />
          </>
        );
      case 'edit':
        return (
          <path
            d="M -13 13 L -10.5 5.5 L 7.5 -12.5 L 12.5 -7.5 L -5.5 10.5 Z M 4.5 -9.5 L 9.5 -4.5 M 1 13.5 L 15 13.5"
            fill="none"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'bpm':
        return (
          <>
            <path
              d="M -6.5 -14 L 6.5 -14 L 12.5 14 L -12.5 14 Z M -9 7.5 L 9 7.5 M 0 10.5 L 9.5 -9.5"
              fill="none"
              stroke={color}
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx={6} cy={-2.5} r={2.8} fill={color} />
          </>
        );
      case 'effect':
        return (
          <>
            <path
              d="M -15 -6.5 L 0.5 -6.5 M 9.5 -6.5 L 15 -6.5 M -15 6.5 L -9.5 6.5 M -0.5 6.5 L 15 6.5"
              fill="none"
              stroke={color}
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <circle cx={5} cy={-6.5} r={4.2} fill="none" stroke={color} strokeWidth={sw} />
            <circle cx={-5} cy={6.5} r={4.2} fill="none" stroke={color} strokeWidth={sw} />
          </>
        );
      case 'test':
        return (
          <>
            <rect x={-15.5} y={-12.5} width={31} height={25} rx={5.5} fill="none" stroke={color} strokeWidth={sw} strokeLinejoin="round" />
            <path d="M -3.5 -6 L -3.5 6 L 7.0 0 Z" fill="none" stroke={color} strokeWidth={sw} strokeLinejoin="round" />
          </>
        );
      case 'meta':
        return (
          <>
            <rect x={-14.5} y={-14} width={29} height={28} rx={5.5} fill="none" stroke={color} strokeWidth={sw} strokeLinejoin="round" />
            <path
              d="M -7.5 -6 L 7.5 -6 M -7.5 0 L 7.5 0 M -7.5 6 L 7.5 6"
              fill="none"
              stroke={color}
              strokeWidth={sw}
              strokeLinecap="round"
            />
          </>
        );
      case 'back':
        return (
          <path
            d="M 13 0 L -12 0 M -3.5 -9.5 L -13 0 L -3.5 9.5"
            fill="none"
            stroke={color}
            strokeWidth={3.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'note':
        return (
          <>
            <rect x={-17} y={-6.5} width={34} height={13} rx={6.5} fill="none" stroke={color} strokeWidth={sw} />
            <line x1={-9.5} y1={0} x2={9.5} y2={0} stroke={color} strokeWidth={sw} strokeLinecap="round" />
          </>
        );
      case 'wipe':
        return (
          <path
            d="M -17 0 L -9.5 0 M 9.5 0 L 17 0 M 0 -8.5 L 8.5 0 L 0 8.5 L -8.5 0 Z"
            fill="none"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'slide':
        return (
          <>
            <path
              d="M -11 11 L 8 0 L -5 -11"
              fill="none"
              stroke={color}
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx={-11} cy={11} r={3.6} fill={color} />
            <circle cx={8} cy={0} r={3.6} fill={color} />
            <circle cx={-5} cy={-11} r={3.6} fill={color} />
          </>
        );
      case 'done':
        return (
          <>
            <circle cx={0} cy={0} r={13.5} fill="none" stroke={color} strokeWidth={sw} />
            <path
              d="M -6 0.5 L -1.5 5 L 7 -4.5"
              fill="none"
              stroke={color}
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        );
      case 'remove':
        return (
          <path
            d="M -4.5 -10.5 L -4.5 -14 L 4.5 -14 L 4.5 -10.5 M -12.5 -10.5 L 12.5 -10.5 M -9.5 -10.5 L -8 13.5 L 8 13.5 L 9.5 -10.5 M -3.2 -5 L -2.8 8 M 3.2 -5 L 2.8 8"
            fill="none"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'adv':
        return (
          <path
            d="M -7.5 -8.5 L -15 0 L -7.5 8.5 M 7.5 -8.5 L 15 0 L 7.5 8.5 M 2.5 -10 L -2.5 10"
            fill="none"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'more':
        return (
          <>
            <circle cx={-12} cy={0} r={3.3} fill={color} />
            <circle cx={0} cy={0} r={3.3} fill={color} />
            <circle cx={12} cy={0} r={3.3} fill={color} />
          </>
        );
      case 'undo':
        return (
          <path
            d="M -10 -4 L 1.5 -4 A 7 7 0 0 1 1.5 10 L -5 10 M -4.5 -9 L -10.5 -4 L -4.5 1"
            fill="none"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'redo':
        return (
          <path
            d="M 10 -4 L -1.5 -4 A 7 7 0 0 0 -1.5 10 L 5 10 M 4.5 -9 L 10.5 -4 L 4.5 1"
            fill="none"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'speed':
        return (
          <>
            <path d={SPEED_ARC_PATH} fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
            <circle cx={0} cy={2} r={2.6} fill={color} />
          </>
        );
      case 'divide':
        return (
          <>
            <rect x={-8.5} y={-14.5} width={17} height={29} rx={3.5} fill="none" stroke={color} strokeWidth={sw} strokeLinejoin="round" />
            <path
              d="M -8.5 -7.5 L -1.5 -7.5 M -8.5 -2.5 L -4 -2.5 M -8.5 2.5 L 1.5 2.5 M -8.5 7.5 L -4 7.5"
              fill="none"
              stroke={color}
              strokeWidth={2.8}
              strokeLinecap="round"
            />
          </>
        );
    }
  };

  return (
    <svg width={w} height={h} viewBox="-25 -21 50 42" style={{ display: 'block', overflow: 'visible' }}>
      {renderShape()}
    </svg>
  );
};

function buildOrderTwoArcPath(): string {
  const boxW = 19;
  const gap = 5;
  const x2 = (boxW + gap) / 2;
  const r = 4.2;
  const arcY = -3.3;
  let d = '';
  for (let deg = 190.0; deg <= 385.0; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const px = x2 + r * Math.cos(rad);
    const py = arcY + r * Math.sin(rad);
    d += deg === 190.0 ? `M ${px.toFixed(3)} ${py.toFixed(3)}` : ` L ${px.toFixed(3)} ${py.toFixed(3)}`;
  }
  d += ` L ${x2 - 4.2} 7.5 L ${x2 + 4.4} 7.5`;
  return d;
}

const ORDER_TWO_PATH = buildOrderTwoArcPath();

export const OrderIcon: React.FC<{ color: string }> = ({ color }) => {
  const boxW = 19;
  const boxH = 34;
  const gap = 5;
  const x1 = -(boxW + gap) / 2;
  const x2 = (boxW + gap) / 2;

  return (
    <svg width={50} height={42} viewBox="-25 -21 50 42" style={{ display: 'block', overflow: 'visible' }}>
      <rect
        x={x1 - boxW / 2}
        y={-boxH / 2}
        width={boxW}
        height={boxH}
        rx={4.5}
        fill="none"
        stroke={color}
        strokeWidth={3.2}
        strokeLinejoin="round"
      />
      <rect
        x={x2 - boxW / 2}
        y={-boxH / 2}
        width={boxW}
        height={boxH}
        rx={4.5}
        fill="none"
        stroke={color}
        strokeWidth={3.2}
        strokeLinejoin="round"
      />
      <path
        d={`M ${x1 - 3.4} -4.4 L ${x1 + 1.0} -7.5 L ${x1 + 1.0} 7.5`}
        fill="none"
        stroke={color}
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={ORDER_TWO_PATH}
        fill="none"
        stroke={color}
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const InfoIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={42} height={36} viewBox="-21 -18 42 36" style={{ display: 'block', overflow: 'visible' }}>
    <rect x={-16} y={-15} width={32} height={30} rx={7} fill="none" stroke={color} strokeWidth={3.6} strokeLinejoin="round" />
    <circle cx={0} cy={0} r={7.5} fill="none" stroke={color} strokeWidth={3.2} />
    <circle cx={0} cy={0} r={2.6} fill={color} />
  </svg>
);

function buildPowerArcPath(): string {
  const cy = 2;
  const r = 12.5;
  let d = '';
  for (let deg = -50.0; deg <= 230.0; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const px = r * Math.cos(rad);
    const py = cy + r * Math.sin(rad);
    d += deg === -50.0 ? `M ${px.toFixed(3)} ${py.toFixed(3)}` : ` L ${px.toFixed(3)} ${py.toFixed(3)}`;
  }
  return d;
}

const POWER_ARC_PATH = buildPowerArcPath();

export const PowerIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={42} height={36} viewBox="-21 -18 42 36" style={{ display: 'block', overflow: 'visible' }}>
    <path
      d={POWER_ARC_PATH}
      fill="none"
      stroke={color}
      strokeWidth={3.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <line x1={0} y1={2 - 12.5 - 4} x2={0} y2={2 - 1} stroke={color} strokeWidth={3.6} strokeLinecap="round" />
  </svg>
);

export const ReviewIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={42} height={36} viewBox="-21 -18 42 36" style={{ display: 'block', overflow: 'visible' }}>
    <rect x={-15} y={-15} width={30} height={30} rx={6} fill="none" stroke={color} strokeWidth={3.6} strokeLinejoin="round" />
    <rect x={-5.5} y={-5.5} width={11} height={11} rx={2} fill="none" stroke={color} strokeWidth={3.2} strokeLinejoin="round" />
  </svg>
);

export type MoreMenuIconKind =
  | 'copy'
  | 'paste'
  | 'timeRange'
  | 'lasso'
  | 'flip'
  | 'grid'
  | 'slideModify'
  | 'addSegment'
  | 'slideToWipe'
  | 'wipeToSlide';

export const MoreMenuIcon: React.FC<{ kind: MoreMenuIconKind; color: string; rowHeight: number }> = ({
  kind,
  color,
  rowHeight,
}) => {
  const originX = 25;
  const halfH = rowHeight / 2;
  const viewBox = `${-originX} ${-halfH} 64 ${rowHeight}`;
  const lw = 3.1;

  const renderShape = () => {
    switch (kind) {
      case 'copy':
        return (
          <g fill="none" stroke={color} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round">
            <rect x={-11} y={-6} width={17} height={20} rx={3} />
            <path d="M -5 -6 L -5 -13 L 12 -13 L 12 7 L 6 7" />
            <line x1={-6.5} y1={0} x2={1.5} y2={0} />
            <line x1={-6.5} y1={5.5} x2={1.5} y2={5.5} />
          </g>
        );
      case 'paste':
        return (
          <g fill="none" stroke={color} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round">
            <rect x={-11} y={-9} width={22} height={23} rx={3} />
            <path d="M -5 -9 L -5 -13.5 L 5 -13.5 L 5 -9" />
            <line x1={-5.5} y1={-1} x2={5.5} y2={-1} />
            <line x1={-5.5} y1={4.5} x2={5.5} y2={4.5} />
            <line x1={-5.5} y1={10} x2={1.5} y2={10} />
          </g>
        );
      case 'flip':
        return (
          <g fill="none" stroke={color} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round">
            <path d="M 0 -13.5 L 0 -6.5 M 0 -2 L 0 2 M 0 6.5 L 0 13.5" />
            <path d="M -13 -8 L -4.5 0 L -13 8 Z" />
            <path d="M 13 -8 L 4.5 0 L 13 8 Z" />
          </g>
        );
      case 'grid': {
        const coords = [-8.5, 0, 8.5];
        return (
          <g fill={color}>
            {coords.flatMap((y) =>
              coords.map((x) => <rect key={`${x}_${y}`} x={x - 2.3} y={y - 2.3} width={4.6} height={4.6} rx={1.2} />)
            )}
          </g>
        );
      }
      case 'slideModify':
        return (
          <>
            <g fill="none" stroke={color} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round">
              <path d="M -12 10 L -5.2 3.8 M 1.2 -1.2 L 12 -9" />
              <rect x={-5} y={-2} width={6} height={6} rx={1.2} />
            </g>
            <circle cx={-12} cy={10} r={2.5} fill={color} />
            <circle cx={12} cy={-9} r={2.5} fill={color} />
          </>
        );
      case 'addSegment':
        return (
          <g fill="none" stroke={color} strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round">
            <line x1={-11.5} y1={11.5} x2={-3.5} y2={3.5} />
            <line x1={3.5} y1={-3.5} x2={11.5} y2={-11.5} />
            <circle cx={0} cy={0} r={4.5} />
            <line x1={4.0} y1={8.5} x2={13.0} y2={8.5} />
            <line x1={8.5} y1={4.0} x2={8.5} y2={13.0} />
          </g>
        );
      case 'slideToWipe':
        return (
          <g fill="none" stroke={color} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round">
            <rect x={-13} y={-3} width={7} height={17} rx={2} />
            <path d="M -8 -11 L 9 -11 M 4 -15 L 9.5 -11 L 4 -7" />
            <path d="M 3 -2 L 13 -2 M 3 4 L 13 4 M 3 10 L 13 10" />
          </g>
        );
      case 'wipeToSlide':
        return (
          <g fill="none" stroke={color} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round">
            <path d="M -13 -2 L -3 -2 M -13 4 L -3 4 M -13 10 L -3 10" />
            <path d="M -8 -11 L 9 -11 M 4 -15 L 9.5 -11 L 4 -7" />
            <rect x={5} y={-3} width={7} height={17} rx={2} />
          </g>
        );
      case 'timeRange': {
        const half = 14.5 - 3.6 / 2;
        return (
          <g fill="none" stroke={color} strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round">
            <rect x={-half} y={-half} width={half * 2} height={half * 2} rx={4} />
            <path d="M 0 7.5 L 0 -7.5 M -6.5 -1 L 0 -7.5 L 6.5 -1" />
          </g>
        );
      }
      case 'lasso':
        return (
          <g fill="none" stroke={color} strokeWidth={3.4} strokeLinecap="round">
            <ellipse cx={0} cy={-4.5} rx={13} ry={8.5} strokeDasharray="4.4 3.4" />
            <path d="M -6.5 3.5 Q -11 9 -3 13" />
          </g>
        );
    }
  };

  return (
    <svg width={64} height={rowHeight} viewBox={viewBox} style={{ display: 'block', overflow: 'visible' }}>
      {renderShape()}
    </svg>
  );
};

export const ZoomButtonShapeSvg: React.FC<{
  fill: string;
  stroke: string;
  strokeWidth?: number;
}> = ({ fill, stroke, strokeWidth = 1.5 }) => (
  <svg width={39} height={45} viewBox="0 0 39 45" style={{ position: 'absolute', inset: 0, display: 'block' }}>
    <polygon
      points="0.5,0.75 24.65,0.75 37.7,22.5 24.65,44.25 0.5,44.25"
      fill={fill}
      stroke={stroke}
      strokeWidth={strokeWidth}
      strokeLinejoin="miter"
    />
  </svg>
);

export const HexagonShapeSvg: React.FC<{
  width: number;
  height: number;
  fill: string;
  innerWidth?: number;
  innerHeight?: number;
  innerFill?: string;
}> = ({ width, height, fill, innerWidth, innerHeight, innerFill }) => {
  const hexPoints = (x0: number, y0: number, w: number, h: number): string => {
    const q = w * 0.25;
    const midY = y0 + h / 2;
    return `${x0},${midY} ${x0 + q},${y0} ${x0 + w - q},${y0} ${x0 + w},${midY} ${x0 + w - q},${y0 + h} ${x0 + q},${y0 + h}`;
  };

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: 'absolute', inset: 0, display: 'block' }}
    >
      <polygon points={hexPoints(0, 0, width, height)} fill={fill} />
      {innerWidth !== undefined && innerHeight !== undefined && innerFill !== undefined && (
        <polygon
          points={hexPoints((width - innerWidth) / 2, (height - innerHeight) / 2, innerWidth, innerHeight)}
          fill={innerFill}
        />
      )}
    </svg>
  );
};

export const PlayGlyph: React.FC<{ isPlaying: boolean }> = ({ isPlaying }) => {

  const tint = SwiftColors.playGlyphTint;
  if (isPlaying) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>

        <div style={{ width: 9.5, height: 28, borderRadius: 2.5, backgroundColor: tint }} />
        <div style={{ width: 9.5, height: 28, borderRadius: 2.5, backgroundColor: tint }} />
      </div>
    );
  }
  return (
    <svg
      width={26}
      height={22}
      viewBox="0 0 26 22"
      style={{ display: 'block', overflow: 'visible', transform: 'translateX(1.7px)' }}
    >
      <polygon
        points="0,0 0,22 26,11"
        fill={tint}
        stroke={tint}
        strokeWidth={6}
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const BPMDetectIcon: React.FC<{ color: string; compact?: boolean }> = ({ color, compact = false }) => {
  const size = compact ? 20 : 34;
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" style={{ display: 'block' }}>
      <circle cx="18" cy="18" r="14" stroke={color} strokeWidth="2.1" strokeDasharray="3.5 2.5" opacity="0.72" />
      <line x1="18" y1="2.5" x2="18" y2="7.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
      <line x1="18" y1="28.5" x2="18" y2="33.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
      <line x1="2.5" y1="18" x2="7.5" y2="18" stroke={color} strokeWidth="2" strokeLinecap="round" />
      <line x1="28.5" y1="18" x2="33.5" y2="18" stroke={color} strokeWidth="2" strokeLinecap="round" />
      <ellipse cx="15" cy="22.5" rx="3.4" ry="2.5" transform="rotate(-18 15 22.5)" fill={color} />
      <path d="M18 22V11.2L24.5 9.6V13.4L18 15" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};
