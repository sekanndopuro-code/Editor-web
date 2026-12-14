// SideWindow.swift :: SidePanelLayer / SideWindowShape / SideWindow / BPMWindowContent / EffectWindowContent
import React, { useEffect, useRef, useState } from 'react';
import { KeySound, NOTE_SOUND_OPTIONS } from '../audio/KeySound';
import {
  SPECTROGRAM_CHANNEL_OPTIONS,
  SPECTROGRAM_MODE_OPTIONS,
  VISUAL_RANGES,
} from '../audio/SpectrogramDSP';
import { Beat, normalizeNumberInput } from '../core/Beat';
import { BPMDetectIcon } from './PanelIcons';
import { EffectKind, formatEffectValue, parseEffectValue } from '../core/ChartModel';
import { BACKGROUND_MAX_LONG_SIDE, prepareBackgroundImage } from '../core/ImageNormalize';
import {
  DesignScreen,
  NoteHeightConstants,
  SwiftColors,
  panelLabelFontCss,
} from '../state/EditorConstants';
import type { EditorState, SidePanel } from '../state/EditorState';
import {
  SETTING_ITEM_BY_ID,
  SETTING_TABS,
  getVisibleSettingItems,
  isSettingModified,
  itemsInSettingTab,
  type SettingItemID,
  type SettingTab,
} from './SettingCatalog';
import { StorageManager } from './StorageManager';

const SIDE_WINDOW_WIDTH = 445.5; // SideWindow.swift :: SideWindow.width
const SIDE_WINDOW_WIDTH_MAX_RATIO = 0.62; // SideWindow.swift :: SidePanelLayer (size.width * 0.62)
const SIDE_WINDOW_TOP_RATIO = 23.4 / 820; // SideWindow.swift :: SideWindow.topRatio
const SIDE_WINDOW_BOTTOM_RATIO = 22.7 / 820; // SideWindow.swift :: SideWindow.bottomRatio
const SIDE_WINDOW_MIN_HEIGHT = 240; // SideWindow.swift :: SidePanelLayer (min height 240)
const SIDE_WINDOW_OPEN_DURATION_S = 0.16; // SideWindow.swift :: SideWindow.openAnimation
const SIDE_WINDOW_CLOSE_DURATION_S = 0.12; // SideWindow.swift :: SideWindow.closeAnimation
const SIDE_WINDOW_LEADING_PAD = 34; // SideWindow.swift :: SideWindow.leadingPad
const SIDE_WINDOW_TRAILING_PAD = 34; // SideWindow.swift :: SideWindow.trailingPad
const SIDE_WINDOW_FORM_TRAILING_EXTRA = 12; // SideWindow.swift :: SideWindow.formTrailingExtra

function sideWindowHitExtra(scale: number, compact: boolean): number {
  // SideWindow.swift :: SideWindow.hitExtra(scale:phoneCompact:)
  return Math.max(0, (DesignScreen.hitLength(44, scale, compact) - 44) / 2); // SideWindow.swift :: SideWindow.hitExtra (44pt)
}

function sideWindowFormSpacing(hitExtra: number): number {
  // SideWindow.swift :: SideWindow.formSpacing(hitExtra:)
  return Math.max(12, hitExtra * 2); // SideWindow.swift :: SideWindow.formSpacing (12pt)
}

const SideWindowShapeSvg: React.FC<{ width: number; height: number }> = ({ width, height }) => {
  // SideWindow.swift :: SideWindowShape + SideWindow.body
  const cham = 12; // SideWindow.swift :: SideWindowShape.cham
  const points = [
    `0,0`,
    `${width - cham},0`,
    `${width},${cham}`,
    `${width},${height - cham}`,
    `${width - cham},${height}`,
    `7.5,${height}`, // SideWindow.swift :: SideWindowShape (r.minX + 7.5)
    `7.5,99.75`, // SideWindow.swift :: SideWindowShape (r.minX + 7.5, r.minY + 99.75)
    `0,92.25`, // SideWindow.swift :: SideWindowShape (r.minX, r.minY + 92.25)
  ].join(' ');

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'block',
        overflow: 'visible',
        pointerEvents: 'none',
      }}
    >
      <polygon
        points={points}
        fill="rgba(0, 0, 0, 0.72)" // SideWindow.swift :: SideWindow.body (Color.black.opacity(0.72))
        stroke="rgba(255, 255, 255, 0.35)" // SideWindow.swift :: SideWindow.body (Color.white.opacity(0.35))
        strokeWidth={1} // SideWindow.swift :: SideWindow.body (lineWidth: 1)
      />
    </svg>
  );
};

const SideTitle: React.FC<{ text: string; fontBoost: number }> = ({ text, fontBoost }) => (
  // SideWindow.swift :: SideTitle
  <div
    style={{
      font: panelLabelFontCss(22, fontBoost), // SideWindow.swift :: SideTitle (PanelFont.label(22))
      color: '#ffffff',
      width: '100%',
      textAlign: 'left',
      paddingTop: 47, // SideWindow.swift :: SideTitle
      paddingBottom: 2, // SideWindow.swift :: SideTitle
      lineHeight: 1.2,
      flexShrink: 0,
    }}
  >
    {text}
  </div>
);

const SideListRow: React.FC<{
  selected: boolean;
  fontBoost: number;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ selected, fontBoost, onClick, children }) => {
  const rowH = fontBoost > 1 ? 52 : 31; // スマホ縮小時は指で押しやすい高さに広げる
  return (
  // SideWindow.swift :: SideListRow
  <button
    type="button"
    onClick={onClick}
    style={{
      width: '100%',
      height: rowH, // SideWindow.swift :: SideListRow
      minHeight: rowH, // SideWindow.swift :: SideListRow
      paddingTop: 0,
      paddingBottom: 0,
      paddingRight: 0,
      paddingLeft: 16.5, // SideWindow.swift :: SideListRow
      border: 'none',
      backgroundColor: selected ? 'rgba(255, 255, 255, 0.41)' : 'transparent', // SideWindow.swift :: SideListRow
      color: selected ? '#ffffff' : SwiftColors.panelBlue, // SideWindow.swift :: SideListRow
      font: panelLabelFontCss(15, fontBoost), // SideWindow.swift :: SideListRow (PanelFont.label(15))
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'flex-start',
      textAlign: 'left',
      cursor: 'pointer',
      boxSizing: 'border-box',
      flexShrink: 0,
    }}
  >
    {children}
  </button>
  );
};

const SideFormRow: React.FC<{
  label: string;
  fontBoost: number;
  children: React.ReactNode;
}> = ({ label, fontBoost, children }) => (
  // SideWindow.swift :: SideFormRow
  <div
    style={{
      display: 'flex',
      flexDirection: 'row',
      alignItems: 'center',
      width: '100%',
    }}
  >
    <div
      style={{
        width: 70, // SideWindow.swift :: SideFormRow
        font: panelLabelFontCss(22, fontBoost), // SideWindow.swift :: SideFormRow (PanelFont.label(22))
        color: '#ffffff',
        textAlign: 'left',
        lineHeight: 1.2,
        flexShrink: 0,
      }}
    >
      {label}
    </div>
    <div style={{ flex: 1, minWidth: 0 }} />
    {children}
  </div>
);

const SideField: React.FC<{
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  fontBoost: number;
  hitExtra: number;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
}> = ({ value, onChange, placeholder, fontBoost, hitExtra, inputMode }) => {
  // SideWindow.swift :: SideField
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        inputRef.current?.focus();
      }}
      style={{
        position: 'relative',
        width: 170, // SideWindow.swift :: SideField
        height: 44, // SideWindow.swift :: SideField
        paddingLeft: 6, // SideWindow.swift :: SideField
        paddingRight: 6, // SideWindow.swift :: SideField
        border: '2px solid #ffffff', // SideWindow.swift :: SideField (lineWidth: 2)
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'text',
        flexShrink: 0,
      }}
    >
      {hitExtra > 0 && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: -hitExtra,
            bottom: -hitExtra,
          }}
        />
      )}
      <input
        ref={inputRef}
        type="text"
        inputMode={inputMode}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          background: 'transparent',
          border: 'none',
          outline: 'none',
          padding: 0,
          margin: 0,
          textAlign: 'center',
          font: panelLabelFontCss(22, fontBoost), // SideWindow.swift :: SideField (PanelFont.label(22))
          color: '#ffffff',
          caretColor: '#ffffff',
        }}
      />
      {value.length === 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            font: panelLabelFontCss(18, fontBoost), // SideWindow.swift :: SideField (PanelFont.label(18))
            color: 'rgba(255, 255, 255, 0.3)', // SideWindow.swift :: SideField
            pointerEvents: 'none',
          }}
        >
          {placeholder}
        </div>
      )}
    </div>
  );
};

const SideButton: React.FC<{
  title: string;
  fontBoost: number;
  hitExtra: number;
  fullWidth?: boolean;
  onClick: () => void;
}> = ({ title, fontBoost, hitExtra, fullWidth = false, onClick }) => {
  // SideWindow.swift :: SideButton + SidePressStyle
  const [pressed, setPressed] = useState(false);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      style={{
        position: 'relative',
        flex: fullWidth ? 'none' : 1,
        width: fullWidth ? '100%' : undefined,
        minHeight: 44, // SideWindow.swift :: SideButton
        paddingTop: 6, // SideWindow.swift :: SideButton
        paddingBottom: 6, // SideWindow.swift :: SideButton
        paddingLeft: 0,
        paddingRight: 0,
        border: '2px solid #ffffff', // SideWindow.swift :: SideButton (lineWidth: 2)
        background: 'transparent',
        color: '#ffffff',
        font: panelLabelFontCss(26, fontBoost), // SideWindow.swift :: SideButton (PanelFont.label(26))
        lineHeight: 1.1,
        textAlign: 'center',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        cursor: 'pointer',
        opacity: pressed ? 0.55 : 1, // SideWindow.swift :: SidePressStyle
        flexShrink: 0,
      }}
    >
      {hitExtra > 0 && (
        <span
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: -hitExtra,
            bottom: -hitExtra,
          }}
        />
      )}
      {title}
    </button>
  );
};

const SideSmallButton: React.FC<{
  title: string;
  fontBoost: number;
  hitExtra: number;
  onClick: () => void;
}> = ({ title, fontBoost, hitExtra, onClick }) => {
  // SideWindow.swift :: SideSmallButton + SidePressStyle
  const [pressed, setPressed] = useState(false);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      style={{
        position: 'relative',
        height: 44, // SideWindow.swift :: SideSmallButton
        paddingLeft: 10, // SideWindow.swift :: SideSmallButton
        paddingRight: 10, // SideWindow.swift :: SideSmallButton
        paddingTop: 0,
        paddingBottom: 0,
        border: '1.5px solid rgba(255, 255, 255, 0.7)', // SideWindow.swift :: SideSmallButton
        background: 'transparent',
        color: '#ffffff',
        font: panelLabelFontCss(16, fontBoost), // SideWindow.swift :: SideSmallButton (PanelFont.label(16))
        lineHeight: 1.1,
        whiteSpace: 'nowrap',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        cursor: 'pointer',
        opacity: pressed ? 0.55 : 1, // SideWindow.swift :: SidePressStyle
        flexShrink: 0,
      }}
    >
      {hitExtra > 0 && (
        <span
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: -hitExtra,
            bottom: -hitExtra,
          }}
        />
      )}
      {title}
    </button>
  );
};

const SideChoice: React.FC<{
  title: string;
  selected: boolean;
  fontBoost: number;
  hitExtra: number;
  onClick: () => void;
}> = ({ title, selected, fontBoost, hitExtra, onClick }) => {
  // SideWindow.swift :: SideChoice + SidePressStyle
  const [pressed, setPressed] = useState(false);
  const fg = selected ? SwiftColors.panelBlue : '#ffffff'; // SideWindow.swift :: SideChoice

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      style={{
        position: 'relative',
        flex: 1,
        height: 44, // SideWindow.swift :: SideChoice
        padding: 0,
        border: `2px solid ${fg}`, // SideWindow.swift :: SideChoice (lineWidth: 2)
        background: 'transparent',
        color: fg,
        font: panelLabelFontCss(22, fontBoost), // SideWindow.swift :: SideChoice (PanelFont.label(22))
        lineHeight: 1.1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        cursor: 'pointer',
        opacity: pressed ? 0.55 : 1, // SideWindow.swift :: SidePressStyle
      }}
    >
      {hitExtra > 0 && (
        <span
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: -hitExtra,
            bottom: -hitExtra,
          }}
        />
      )}
      {title}
    </button>
  );
};

const BPMWindowContent: React.FC<{
  state: EditorState;
  designScale: number;
  compact: boolean;
  fontBoost: number;
}> = ({ state, designScale, compact, fontBoost }) => {
  // SideWindow.swift :: BPMWindowContent
  const [selected, setSelected] = useState(0); // SideWindow.swift :: BPMWindowContent.selected
  const [beatText, setBeatText] = useState(() => state.snapBeat(state.currentBeat()).label); // SideWindow.swift :: BPMWindowContent.init
  const [bpmText, setBpmText] = useState(() => {
    const first = state.chart.times[0];
    return first ? first.bpm.toFixed(3) : ''; // SideWindow.swift :: BPMWindowContent.init ("%.3f")
  });

  const hitExtra = sideWindowHitExtra(designScale, compact);
  const formSpacing = sideWindowFormSpacing(hitExtra);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      <div style={{ position: 'relative', width: '100%' }}>
        <SideTitle text="BPM list" fontBoost={fontBoost} />
        <button
          type="button"
          title="BPM特定モードを開く"
          onClick={() => state.enterBPMDetectMode()}
          style={{
            position: 'absolute',
            right: 4,
            top: '50%',
            transform: 'translateY(-50%)',
            padding: 5,
            background: 'rgba(255, 255, 255, 0.10)',
            border: `1px solid ${SwiftColors.laneCyan}`,
            borderRadius: 6,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <BPMDetectIcon color={SwiftColors.laneCyan} compact />
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', width: '100%', touchAction: 'pan-y' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {state.chart.times.map((entry, idx) => (
            <SideListRow
              key={`${entry.beat.label}-${idx}`}
              selected={idx === selected}
              fontBoost={fontBoost}
              onClick={() => {
                setSelected(idx);
                setBeatText(entry.beat.label);
                setBpmText(entry.bpm.toFixed(3));
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                <span
                  style={{
                    width: 57, // SideWindow.swift :: BPMWindowContent
                    textAlign: 'left',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {entry.beat.label}
                </span>
                <span style={{ flex: 1, textAlign: 'center' }}>{entry.bpm.toFixed(3)}</span>
              </div>
            </SideListRow>
          ))}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: formSpacing,
          paddingRight: SIDE_WINDOW_FORM_TRAILING_EXTRA, // SideWindow.swift :: SideWindow.formTrailingExtra (12)
          paddingTop: 10, // SideWindow.swift :: BPMWindowContent
          paddingBottom: 35, // SideWindow.swift :: BPMWindowContent (35 when not compact keyboard)
          flexShrink: 0,
        }}
      >
        <SideFormRow label="Beat" fontBoost={fontBoost}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}> {/* SideWindow.swift :: BPMWindowContent (spacing: 8) */}
            <SideSmallButton
              title="現在位置"
              fontBoost={fontBoost}
              hitExtra={hitExtra}
              onClick={() => setBeatText(state.snapBeat(state.currentBeat()).label)}
            />
            <SideField
              value={beatText}
              onChange={setBeatText}
              placeholder="8:0/4"
              fontBoost={fontBoost}
              hitExtra={hitExtra}
            />
          </div>
        </SideFormRow>

        <SideFormRow label="BPM" fontBoost={fontBoost}>
          <SideField
            value={bpmText}
            onChange={setBpmText}
            placeholder="132"
            fontBoost={fontBoost}
            hitExtra={hitExtra}
            inputMode="decimal"
          />
        </SideFormRow>

        <div
          style={{
            display: 'flex',
            gap: 24, // SideWindow.swift :: BPMWindowContent (spacing: 24)
            paddingTop: 52, // SideWindow.swift :: BPMWindowContent (compact ? 0 : 52)
          }}
        >
          <SideButton
            title="Add"
            fontBoost={fontBoost}
            hitExtra={hitExtra}
            onClick={() => {
              const b = Beat.parse(beatText);
              const t = normalizeNumberInput(bpmText);
              const v = t.length > 0 ? Number(t) : NaN;
              if (b && Number.isFinite(v)) {
                state.addOrReplaceBPM(b, v);
                const nextIdx = state.chart.times.findIndex((t) => t.beat.equals(b));
                if (nextIdx >= 0) setSelected(nextIdx);
              } else {
                state.showToast('Beat か BPM の形式が不正です');
              }
            }}
          />
          <SideButton
            title="Remove"
            fontBoost={fontBoost}
            hitExtra={hitExtra}
            onClick={() => {
              state.removeBPM(selected);
              setSelected(0); // SideWindow.swift :: BPMWindowContent
            }}
          />
        </div>
      </div>
    </div>
  );
};

const EffectWindowContent: React.FC<{
  state: EditorState;
  designScale: number;
  compact: boolean;
  fontBoost: number;
}> = ({ state, designScale, compact, fontBoost }) => {
  // SideWindow.swift :: EffectWindowContent
  const [selected, setSelected] = useState(-1); // SideWindow.swift :: EffectWindowContent.selected
  const [beatText, setBeatText] = useState(() => state.snapBeat(state.currentBeat()).label); // SideWindow.swift :: EffectWindowContent.init
  const [kind, setKind] = useState<EffectKind>('scroll'); // SideWindow.swift :: EffectWindowContent.kind
  const [valueText, setValueText] = useState('1'); // SideWindow.swift :: EffectWindowContent.valueText

  const hitExtra = sideWindowHitExtra(designScale, compact);
  const formSpacing = sideWindowFormSpacing(hitExtra);
  const effects = state.chart.effects;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      <SideTitle text="Effect list" fontBoost={fontBoost} />

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', width: '100%', touchAction: 'pan-y' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {effects.length === 0 && (
            <div
              style={{
                font: panelLabelFontCss(15, fontBoost), // SideWindow.swift :: EffectWindowContent (PanelFont.label(15))
                color: 'rgba(255, 255, 255, 0.5)', // SideWindow.swift :: EffectWindowContent
                paddingLeft: 16.5, // SideWindow.swift :: EffectWindowContent
                height: 31, // SideWindow.swift :: EffectWindowContent
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-start',
              }}
            >
              effect はまだありません
            </div>
          )}
          {effects.map((e, i) => (
            <SideListRow
              key={`${e.beat.label}-${e.kind}-${i}`}
              selected={i === selected}
              fontBoost={fontBoost}
              onClick={() => {
                setSelected(i);
                setBeatText(e.beat.label);
                setKind(e.kind);
                setValueText(formatEffectValue(e.value));
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                <span
                  style={{
                    width: 100, // SideWindow.swift :: EffectWindowContent
                    textAlign: 'left',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {e.beat.label}
                </span>
                <span
                  style={{
                    width: 70, // SideWindow.swift :: EffectWindowContent
                    textAlign: 'left',
                    flexShrink: 0,
                  }}
                >
                  {e.kind}
                </span>
                <span
                  style={{
                    flex: 1,
                    textAlign: 'right',
                    paddingRight: 16.5, // SideWindow.swift :: EffectWindowContent
                  }}
                >
                  {formatEffectValue(e.value)}
                </span>
              </div>
            </SideListRow>
          ))}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: formSpacing,
          paddingRight: SIDE_WINDOW_FORM_TRAILING_EXTRA, // SideWindow.swift :: SideWindow.formTrailingExtra (12)
          paddingTop: 10, // SideWindow.swift :: EffectWindowContent
          paddingBottom: 35, // SideWindow.swift :: EffectWindowContent (35 when not compact keyboard)
          flexShrink: 0,
        }}
      >
        <SideFormRow label="Beat" fontBoost={fontBoost}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}> {/* SideWindow.swift :: EffectWindowContent (spacing: 8) */}
            <SideSmallButton
              title="現在位置"
              fontBoost={fontBoost}
              hitExtra={hitExtra}
              onClick={() => setBeatText(state.snapBeat(state.currentBeat()).label)}
            />
            <SideField
              value={beatText}
              onChange={setBeatText}
              placeholder="8:0/4"
              fontBoost={fontBoost}
              hitExtra={hitExtra}
            />
          </div>
        </SideFormRow>

        <div style={{ display: 'flex', gap: 24 }}> {/* SideWindow.swift :: EffectWindowContent (spacing: 24) */}
          <SideChoice
            title="scroll"
            selected={kind === 'scroll'}
            fontBoost={fontBoost}
            hitExtra={hitExtra}
            onClick={() => setKind('scroll')}
          />
          <SideChoice
            title="jump"
            selected={kind === 'jump'}
            fontBoost={fontBoost}
            hitExtra={hitExtra}
            onClick={() => setKind('jump')}
          />
        </div>

        <SideFormRow label="Value" fontBoost={fontBoost}>
          <SideField
            value={valueText}
            onChange={setValueText}
            placeholder={kind === 'scroll' ? '0.5 / -1 / 1e32' : '1000 / -1e46'}
            fontBoost={fontBoost}
            hitExtra={hitExtra}
          />
        </SideFormRow>

        <div
          style={{
            fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
            fontSize: 11 * state.smallTextBoost, // SideWindow.swift :: EffectWindowContent (11 * state.smallTextBoost)
            color: 'rgba(255, 255, 255, 0.55)', // SideWindow.swift :: EffectWindowContent
            lineHeight: 1.35,
            textAlign: 'left',
          }}
        >
          {kind === 'scroll'
            ? 'scroll: その拍から、譜面の流れる速さが 値 倍になります (1 = 普通 / 0 = 止まる / マイナス = 逆走・1e32 等の指数表記可)。'
            : 'jump: その拍になった瞬間、譜面が先へ一気に飛びます。値は ms で、1000 = 1 秒間に進む距離ぶん (そのときの scroll の値に比例 / -1e46 等の指数表記可)。'}
        </div>

        <div style={{ display: 'flex', gap: 24 }}> {/* SideWindow.swift :: EffectWindowContent (spacing: 24) */}
          <SideButton
            title="Add"
            fontBoost={fontBoost}
            hitExtra={hitExtra}
            onClick={() => {
              const b = Beat.parse(beatText);
              const v = parseEffectValue(valueText);
              if (b && v !== null) {
                state.addOrReplaceEffect(b, kind, v);
                setValueText(formatEffectValue(v));
                const i = state.chart.effects.findIndex((e) => e.beat.equals(b) && e.kind === kind);
                if (i >= 0) setSelected(i);
              } else {
                state.showToast('Beat か 値の形式が不正です');
              }
            }}
          />
          <SideButton
            title="Remove"
            fontBoost={fontBoost}
            hitExtra={hitExtra}
            onClick={() => {
              if (selected >= 0 && selected < state.chart.effects.length) {
                state.removeEffect(selected);
                setSelected(-1);
              } else {
                state.showToast('消す effect を一覧から選んでください');
              }
            }}
          />
        </div>
      </div>
    </div>
  );
};

// MARK: - Information (META -> Information) (SideWindow.swift :: SideWideField / InformationWindowContent)

const SideWideField: React.FC<{
  value: string;
  onChange: (next: string) => void;
  fontBoost: number;
  isFileName?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  flex?: boolean;
}> = ({ value, onChange, fontBoost, isFileName = false, inputMode, flex = false }) => {
  // SideWindow.swift :: SideWideField
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        inputRef.current?.focus();
      }}
      style={{
        width: flex ? undefined : '100%',
        flex: flex ? 1 : undefined,
        minWidth: 0,
        height: 44, // SideWindow.swift :: SideWideField (.frame(height: 44))
        paddingLeft: 12, // SideWindow.swift :: SideWideField (.padding(.horizontal, 12))
        paddingRight: 12, // SideWindow.swift :: SideWideField (.padding(.horizontal, 12))
        border: '2px solid #ffffff', // SideWindow.swift :: SideWideField (lineWidth: 2)
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        cursor: 'text',
      }}
    >
      <input
        ref={inputRef}
        type="text"
        inputMode={inputMode}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize={isFileName ? 'none' : 'sentences'}
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          height: '100%',
          background: 'transparent',
          border: 'none',
          outline: 'none',
          padding: 0,
          margin: 0,
          textAlign: 'left', // SideWindow.swift :: SideWideField (.multilineTextAlignment(.leading))
          font: panelLabelFontCss(22, fontBoost), // SideWindow.swift :: SideWideField (PanelFont.label(22))
          color: '#ffffff',
          caretColor: '#ffffff',
        }}
      />
    </div>
  );
};

const InformationWindowContent: React.FC<{
  state: EditorState;
  fontBoost: number;
}> = ({ state, fontBoost }) => {
  // SideWindow.swift :: InformationWindowContent
  const [offsetText, setOffsetText] = useState(() => String(state.chart.offsetMs));
  const [soundText, setSoundText] = useState(() => {
    const sound = state.chart.soundFile;
    return sound ? sound : state.oggFileName;
  });
  const [backgroundText, setBackgroundText] = useState(() => {
    const bg = state.chart.metaString(['background']);
    return bg ? bg : state.bgFileName;
  });
  const [photoBtnPressed, setPhotoBtnPressed] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const labeled = (label: string, content: React.ReactNode) => (
    // SideWindow.swift :: InformationWindowContent.labeled
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 6, // SideWindow.swift :: labeled VStack(spacing: 6)
        paddingBottom: 13, // SideWindow.swift :: labeled (.padding(.bottom, 13))
        width: '100%',
      }}
    >
      <div
        style={{
          font: panelLabelFontCss(22, fontBoost), // SideWindow.swift :: labeled (PanelFont.label(22))
          color: '#ffffff',
          width: '100%',
          height: 26, // SideWindow.swift :: labeled (.frame(height: 26))
          display: 'flex',
          alignItems: 'center',
          textAlign: 'left',
          lineHeight: 1.1,
        }}
      >
        {label}
      </div>
      {content}
    </div>
  );

  const updateMeta = (path: string[], value: string) => {
    state.chart.setMetaString(path, value);
    state.metaChanged();
  };

  const nudgeOffset = (delta: number) => {
    // SideWindow.swift :: InformationWindowContent.nudgeOffset(_:)
    const next = state.chart.offsetMs + delta;
    setOffsetText(String(next));
    state.setOffset(next);
  };

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        width: '100%',
        overflowY: 'auto',
        touchAction: 'pan-y',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          paddingTop: 14, // SideWindow.swift :: InformationWindowContent (.padding(.top, 14))
          paddingBottom: 35, // SideWindow.swift :: InformationWindowContent (.padding(.bottom, 35))
          width: '100%',
        }}
      >
        {labeled(
          '曲名',
          <SideWideField
            value={state.chart.metaString(['song', 'title'])}
            onChange={(v) => updateMeta(['song', 'title'], v)}
            fontBoost={fontBoost}
          />
        )}
        {labeled(
          'Original Title',
          <SideWideField
            value={state.chart.metaString(['song', 'titleorg'])}
            onChange={(v) => updateMeta(['song', 'titleorg'], v)}
            fontBoost={fontBoost}
          />
        )}
        {labeled(
          'アーティスト',
          <SideWideField
            value={state.chart.metaString(['song', 'artist'])}
            onChange={(v) => updateMeta(['song', 'artist'], v)}
            fontBoost={fontBoost}
          />
        )}
        {labeled(
          'Original Artist',
          <SideWideField
            value={state.chart.metaString(['song', 'artistorg'])}
            onChange={(v) => updateMeta(['song', 'artistorg'], v)}
            fontBoost={fontBoost}
          />
        )}
        {labeled(
          'Version',
          <SideWideField
            value={state.chart.metaString(['version'])}
            onChange={(v) => updateMeta(['version'], v)}
            fontBoost={fontBoost}
          />
        )}
        {labeled(
          'Creator',
          <SideWideField
            value={state.chart.metaString(['creator'])}
            onChange={(v) => updateMeta(['creator'], v)}
            fontBoost={fontBoost}
          />
        )}
        {labeled(
          '曲のファイル',
          <SideWideField
            value={soundText}
            isFileName
            onChange={(text) => {
              setSoundText(text);
              if (text === state.chart.soundFile) return;
              if (text.length === 0 && state.chart.soundEntries.length === 0) return;
              state.chart.soundFile = text;
              state.metaChanged();
            }}
            fontBoost={fontBoost}
          />
        )}
        {labeled(
          '背景ファイル',
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
            <SideWideField
              value={backgroundText}
              isFileName
              onChange={(text) => {
                setBackgroundText(text);
                if (text === state.chart.metaString(['background'])) return;
                state.chart.setMetaString(['background'], text);
                state.metaChanged();
              }}
              fontBoost={fontBoost}
            />
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file || photoBusy) return;
                setPhotoBusy(true);
                void (async () => {
                  try {
                    const buf = await file.arrayBuffer();
                    const prepared = await prepareBackgroundImage(new Uint8Array(buf), {
                      fileName: file.name,
                      mimeType: file.type,
                      forceJpeg: true,
                      maxLongSide: BACKGROUND_MAX_LONG_SIDE,
                    });
                    if (!mountedRef.current) return;
                    const name = state.applyBackground(prepared.bytes, prepared.fileName);
                    if (name !== null) setBackgroundText(name);
                  } catch {
                    if (mountedRef.current) {
                      state.showToast('写真を読み込めませんでした');
                    }
                  } finally {
                    if (mountedRef.current) {
                      setPhotoBusy(false);
                    }
                  }
                })();
              }}
            />
            {/* SideWindow.swift :: InformationWindowContent.photoButton */}
            <button
              type="button"
              disabled={photoBusy}
              onClick={(e) => {
                e.stopPropagation();
                if (!photoBusy) photoInputRef.current?.click();
              }}
              onPointerDown={() => setPhotoBtnPressed(true)}
              onPointerUp={() => setPhotoBtnPressed(false)}
              onPointerLeave={() => setPhotoBtnPressed(false)}
              onPointerCancel={() => setPhotoBtnPressed(false)}
              style={{
                width: '100%',
                height: 44, // SideWindow.swift :: photoButton (.frame(height: 44))
                border: '2px solid #ffffff', // SideWindow.swift :: photoButton (lineWidth: 2)
                background: 'transparent',
                color: '#ffffff',
                font: panelLabelFontCss(22, fontBoost), // SideWindow.swift :: photoButton (PanelFont.label(22))
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                cursor: photoBusy ? 'default' : 'pointer',
                opacity: photoBtnPressed || photoBusy ? 0.55 : 1, // SideWindow.swift :: SidePressStyle
              }}
            >
              写真から読み込む
            </button>
          </div>
        )}
        {labeled(
          'オフセット (ms)',
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
            <SideWideField
              value={offsetText}
              flex
              onChange={(text) => {
                setOffsetText(text);
                const t = normalizeNumberInput(text).trim();
                if (/^[+-]?\d+$/.test(t)) {
                  const v = Number.parseInt(t, 10);
                  if (Number.isSafeInteger(v) && v !== state.chart.offsetMs) {
                    state.setOffset(v);
                  }
                }
              }}
              fontBoost={fontBoost}
            />
            <SideSmallButton
              title="-10"
              fontBoost={fontBoost}
              hitExtra={0}
              onClick={() => nudgeOffset(-10)}
            />
            <SideSmallButton
              title="+10"
              fontBoost={fontBoost}
              hitExtra={0}
              onClick={() => nudgeOffset(10)}
            />
          </div>
        )}
        {/* SideWindow.swift :: InformationWindowContent.audioInfo */}
        <div
          style={{
            fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
            fontSize: 11 * state.smallTextBoost,
            color: 'rgba(255, 255, 255, 0.55)',
            lineHeight: 1.35,
            textAlign: 'left',
            width: '100%',
          }}
        >
          {state.song
            ? `音源読込: ${state.song.info} / 長さ ${state.timeString(state.song.duration)}`
            : '音源なし (無音で編集中)'}
        </div>
      </div>
    </div>
  );
};

// MARK: - SETTING (non-audio settings, persisted in browser localStorage) (SideWindow.swift :: SideDivider / SettingWindowContent)

const SideDivider: React.FC = () => (
  // SideWindow.swift :: SideDivider
  <div
    style={{
      width: '100%',
      height: 1, // SideWindow.swift :: SideDivider (.frame(height: 1))
      backgroundColor: 'rgba(255, 255, 255, 0.25)', // SideWindow.swift :: SideDivider (Color.white.opacity(0.25))
      flexShrink: 0,
    }}
  />
);

const SettingWindowContent: React.FC<{ state: EditorState; fontBoost: number }> = ({ state, fontBoost }) => {
  // SideWindow.swift :: SettingWindowContent (category tabs, collapsible notes, pinning, search)
  const [selectedTab, setSelectedTab] = useState<SettingTab>(() =>
    state.pinnedSettingIDs.length > 0 ? 'pinned' : 'audio'
  );
  const [toggledNotes, setToggledNotes] = useState<Set<SettingItemID>>(() => new Set());
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [selectedTab]);

  const trimmedQuery = searchQuery.trim();
  const isSearching = trimmedQuery.length > 0;
  const percent = (v: number) => `${Math.round(v * 100)}%`;

  const isAvailable = (id: SettingItemID): boolean => {
    if (id === 'bgDim') return state.bgUrl !== null;
    return true;
  };

  const visibleItems = getVisibleSettingItems(selectedTab, searchQuery, state.pinnedSettingIDs, isAvailable);

  const isNoteVisible = (id: SettingItemID): boolean => {
    const meta = SETTING_ITEM_BY_ID[id];
    if (!meta.noteText) return false;
    return state.showSettingNotes !== toggledNotes.has(id);
  };

  const toggleNote = (id: SettingItemID) => {
    setToggledNotes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const tabHasModified = (tab: SettingTab): boolean =>
    itemsInSettingTab(tab).some((item) => isAvailable(item.id) && isSettingModified(item.id, state));

  const noteText = (text: string) => (
    <div
      style={{
        fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: 13 * state.smallTextBoost,
        color: 'rgba(255, 255, 255, 0.58)',
        lineHeight: 1.45,
        textAlign: 'left',
        width: '100%',
      }}
    >
      {text}
    </div>
  );

  const itemAccessories = (id: SettingItemID) => {
    const meta = SETTING_ITEM_BY_ID[id];
    const hasNote = Boolean(meta.noteText);
    const noteOpen = hasNote && isNoteVisible(id);
    const pinned = state.isSettingPinned(id);
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
        {hasNote && (
          <button
            type="button"
            aria-label={`${meta.title} の説明を表示`}
            onClick={(e) => {
              e.stopPropagation();
              toggleNote(id);
            }}
            style={{
              width: 28,
              height: 28,
              background: 'transparent',
              border: 'none',
              padding: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: noteOpen ? SwiftColors.panelBlue : 'rgba(255, 255, 255, 0.45)',
            }}
          >
            <svg width={16} height={16} viewBox="0 0 20 20" style={{ display: 'block' }}>
              <circle
                cx={10}
                cy={10}
                r={8.2}
                fill={noteOpen ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth={1.6}
              />
              <path
                d="M7.8 7.6a2.3 2.3 0 0 1 4.4.8c0 1.4-2.2 1.8-2.2 3.1"
                fill="none"
                stroke={noteOpen ? '#000000' : 'currentColor'}
                strokeWidth={1.7}
                strokeLinecap="round"
              />
              <circle cx={10} cy={14.5} r={1.05} fill={noteOpen ? '#000000' : 'currentColor'} />
            </svg>
          </button>
        )}
        <button
          type="button"
          aria-label={pinned ? `${meta.title} のピン留めを解除` : `${meta.title} をピン留め`}
          onClick={(e) => {
            e.stopPropagation();
            state.toggleSettingPin(id);
          }}
          style={{
            width: 28,
            height: 28,
            background: 'transparent',
            border: 'none',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            color: pinned ? SwiftColors.panelBlue : 'rgba(255, 255, 255, 0.38)',
          }}
        >
          <svg width={15} height={15} viewBox="0 0 20 20" style={{ display: 'block' }}>
            <polygon
              points="10,2.2 12.4,7.1 17.8,7.9 13.9,11.7 14.8,17.1 10,14.5 5.2,17.1 6.1,11.7 2.2,7.9 7.6,7.1"
              fill={pinned ? 'currentColor' : 'none'}
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    );
  };

  const settingItemShell = (id: SettingItemID, content: React.ReactNode) => {
    const meta = SETTING_ITEM_BY_ID[id];
    const modified = isSettingModified(id, state);
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          width: '100%',
          paddingLeft: 8,
          borderLeft: `2.5px solid ${modified ? SwiftColors.panelBlue : 'transparent'}`,
          boxSizing: 'border-box',
        }}
      >
        {content}
        {meta.noteText && isNoteVisible(id) ? noteText(meta.noteText) : null}
      </div>
    );
  };

  const subSliderRow = (
    title: string,
    valueText: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void
  ) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
        <span style={{ font: panelLabelFontCss(16, fontBoost), color: 'rgba(255,255,255,0.9)', flex: 1, textAlign: 'left' }}>
          {title}
        </span>
        <span style={{ font: panelLabelFontCss(16, fontBoost), color: SwiftColors.panelBlue, flexShrink: 0 }}>
          {valueText}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{
          width: '100%',
          accentColor: SwiftColors.panelBlue,
          cursor: 'pointer',
          margin: 0,
          touchAction: 'none',
        }}
      />
    </div>
  );

  const sliderItem = (
    id: SettingItemID,
    valueText: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    onEditingEnd?: () => void
  ) => {
    const meta = SETTING_ITEM_BY_ID[id];
    return settingItemShell(
      id,
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, width: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
          <span
            style={{
              font: panelLabelFontCss(19, fontBoost),
              color: '#ffffff',
              textAlign: 'left',
              lineHeight: 1.2,
              flex: 1,
              minWidth: 0,
            }}
          >
            {meta.title}
          </span>
          <span
            style={{
              font: panelLabelFontCss(19, fontBoost),
              color: SwiftColors.panelBlue,
              lineHeight: 1.2,
              flexShrink: 0,
            }}
          >
            {valueText}
          </span>
          {itemAccessories(id)}
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onClick={(e) => e.stopPropagation()}
          onPointerUp={() => onEditingEnd?.()}
          onTouchEnd={() => onEditingEnd?.()}
          onKeyUp={(e) => {
            if (
              onEditingEnd &&
              (e.key === 'ArrowLeft' ||
                e.key === 'ArrowRight' ||
                e.key === 'ArrowUp' ||
                e.key === 'ArrowDown' ||
                e.key === 'Home' ||
                e.key === 'End')
            ) {
              onEditingEnd();
            }
          }}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{
            width: '100%',
            accentColor: SwiftColors.panelBlue,
            cursor: 'pointer',
            margin: 0,
            touchAction: 'none',
          }}
        />
      </div>
    );
  };

  const checkItem = (id: SettingItemID, isOn: boolean, onToggle: () => void) => {
    const meta = SETTING_ITEM_BY_ID[id];
    return settingItemShell(
      id,
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 34,
            background: 'transparent',
            border: 'none',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <div
            style={{
              width: 26,
              height: 26,
              border: `2px solid ${isOn ? SwiftColors.panelBlue : '#ffffff'}`,
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {isOn && (
              <svg width={17} height={17} viewBox="0 0 18 18" style={{ display: 'block' }}>
                <polyline
                  points="3.5,9.5 7.5,13.5 14.5,4.5"
                  fill="none"
                  stroke={SwiftColors.panelBlue}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </div>
          <span
            style={{
              font: panelLabelFontCss(17, fontBoost),
              color: '#ffffff',
              textAlign: 'left',
              lineHeight: 1.25,
              flex: 1,
            }}
          >
            {meta.title}
          </span>
        </button>
        {itemAccessories(id)}
      </div>
    );
  };

  const renderItem = (id: SettingItemID): React.ReactNode => {
    switch (id) {
      case 'musicVolume':
        return sliderItem('musicVolume', percent(state.musicVolume), state.musicVolume, 0, 1, 0.05, (v) => {
          state.musicVolume = v;
        });
      case 'noteVolume':
        return sliderItem(
          'noteVolume',
          percent(state.noteVolume),
          state.noteVolume,
          0,
          1,
          0.05,
          (v) => {
            state.noteVolume = v;
          },
          () => {
            void KeySound.shared.preview();
          }
        );
      case 'noteSound':
        return settingItemShell(
          'noteSound',
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
              <span
                style={{
                  font: panelLabelFontCss(19, fontBoost),
                  color: '#ffffff',
                  textAlign: 'left',
                  lineHeight: 1.2,
                  flex: 1,
                }}
              >
                {SETTING_ITEM_BY_ID.noteSound.title}
              </span>
              {itemAccessories('noteSound')}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: '100%' }}>
              {NOTE_SOUND_OPTIONS.map((o) => {
                const isOn = o.id === state.noteSound;
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      state.noteSound = o.id;
                      void KeySound.shared.preview();
                    }}
                    style={{
                      flex: '1 1 calc(50% - 4px)',
                      minWidth: 0,
                      minHeight: 38,
                      background: isOn ? 'rgba(0, 165, 224, 0.14)' : 'transparent',
                      border: `2px solid ${isOn ? SwiftColors.panelBlue : '#ffffff'}`,
                      boxSizing: 'border-box',
                      padding: '0 8px',
                      cursor: 'pointer',
                      font: panelLabelFontCss(17, fontBoost),
                      color: isOn ? SwiftColors.panelBlue : '#ffffff',
                      lineHeight: 1.2,
                    }}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        );
      case 'sharpStretch':
        return checkItem('sharpStretch', state.sharpStretch, () => {
          state.sharpStretch = !state.sharpStretch;
        });
      case 'allowUnorderedSeg':
        return checkItem('allowUnorderedSeg', state.allowUnorderedSeg, () => {
          state.allowUnorderedSeg = !state.allowUnorderedSeg;
        });
      case 'allowSegVerticalMove':
        return checkItem('allowSegVerticalMove', state.allowSegVerticalMove, () => {
          state.allowSegVerticalMove = !state.allowSegVerticalMove;
        });
      case 'addSegPromoteHead':
        return checkItem('addSegPromoteHead', state.addSegPromoteHead, () => {
          state.addSegPromoteHead = !state.addSegPromoteHead;
        });
      case 'gridCenterAlign':
        return checkItem('gridCenterAlign', state.gridCenterAlign, () => {
          state.gridCenterAlign = !state.gridCenterAlign;
        });
      case 'resnapExistingNotes':
        return checkItem('resnapExistingNotes', state.resnapExistingNotes, () => {
          state.resnapExistingNotes = !state.resnapExistingNotes;
        });
      case 'copyKeepsRangeOffset':
        return checkItem('copyKeepsRangeOffset', state.copyKeepsRangeOffset, () => {
          state.copyKeepsRangeOffset = !state.copyKeepsRangeOffset;
        });
      case 'allowNoteOverflow':
        return checkItem('allowNoteOverflow', state.allowNoteOverflow, () => {
          state.allowNoteOverflow = !state.allowNoteOverflow;
        });
      case 'holdDeselectSec':
        return sliderItem(
          'holdDeselectSec',
          `${state.holdDeselectSec.toFixed(1)} 秒`,
          state.holdDeselectSec,
          0,
          4,
          0.1,
          (v) => {
            state.holdDeselectSec = v;
          }
        );
      case 'twoFingerUndoRedo':
        return checkItem('twoFingerUndoRedo', state.touchUndoRedo, () => {
          state.touchUndoRedo = !state.touchUndoRedo;
        });
      case 'snapViewToLFB':
        return checkItem('snapViewToLFB', state.snapViewToLFB, () => {
          state.snapViewToLFB = !state.snapViewToLFB;
        });
      case 'clampToSongLength':
        return checkItem('clampToSongLength', state.clampChartRange, () => {
          state.clampChartRange = !state.clampChartRange;
        });
      case 'bgDim':
        return sliderItem('bgDim', percent(state.bgDim), state.bgDim, 0, 0.95, 0.05, (v) => {
          state.bgDim = v;
        });
      case 'touchEffect':
        return checkItem('touchEffect', state.touchEffect, () => {
          state.touchEffect = !state.touchEffect;
        });
      case 'renderDprCap':
        return sliderItem(
          'renderDprCap',
          `${state.renderDprCap.toFixed(2)}倍`,
          state.renderDprCap,
          1.0,
          2.0,
          0.25,
          (v) => {
            state.renderDprCap = v;
          }
        );
      case 'waveform':
        return settingItemShell(
          'waveform',
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  state.showWaveform = !state.showWaveform;
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 34,
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div
                  style={{
                    width: 26,
                    height: 26,
                    border: `2px solid ${state.showWaveform ? SwiftColors.panelBlue : '#ffffff'}`,
                    boxSizing: 'border-box',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {state.showWaveform && (
                    <svg width={17} height={17} viewBox="0 0 18 18" style={{ display: 'block' }}>
                      <polyline
                        points="3.5,9.5 7.5,13.5 14.5,4.5"
                        fill="none"
                        stroke={SwiftColors.panelBlue}
                        strokeWidth={2.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </div>
                <span style={{ font: panelLabelFontCss(17, fontBoost), color: '#ffffff', flex: 1 }}>
                  {SETTING_ITEM_BY_ID.waveform.title}
                </span>
              </button>
              {itemAccessories('waveform')}
            </div>
            {state.showWaveform && (
              <>
                {subSliderRow(
                  '波形の不透明度',
                  percent(state.waveformOpacity),
                  state.waveformOpacity,
                  VISUAL_RANGES.opacity.min,
                  VISUAL_RANGES.opacity.max,
                  0.05,
                  (v) => {
                    state.waveformOpacity = v;
                  }
                )}
                {subSliderRow(
                  '波形のコントラスト',
                  state.waveformContrast.toFixed(2),
                  state.waveformContrast,
                  VISUAL_RANGES.contrast.min,
                  VISUAL_RANGES.contrast.max,
                  0.05,
                  (v) => {
                    state.waveformContrast = v;
                  }
                )}
              </>
            )}
          </div>
        );
      case 'spectrogram':
        return settingItemShell(
          'spectrogram',
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  state.showSpectrogram = !state.showSpectrogram;
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 34,
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div
                  style={{
                    width: 26,
                    height: 26,
                    border: `2px solid ${state.showSpectrogram ? SwiftColors.panelBlue : '#ffffff'}`,
                    boxSizing: 'border-box',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {state.showSpectrogram && (
                    <svg width={17} height={17} viewBox="0 0 18 18" style={{ display: 'block' }}>
                      <polyline
                        points="3.5,9.5 7.5,13.5 14.5,4.5"
                        fill="none"
                        stroke={SwiftColors.panelBlue}
                        strokeWidth={2.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </div>
                <span style={{ font: panelLabelFontCss(17, fontBoost), color: '#ffffff', flex: 1 }}>
                  {SETTING_ITEM_BY_ID.spectrogram.title}
                </span>
              </button>
              {itemAccessories('spectrogram')}
            </div>

            {state.showSpectrogram && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                  <span style={{ font: panelLabelFontCss(16, fontBoost), color: 'rgba(255,255,255,0.9)', textAlign: 'left' }}>
                    表示モード
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: '100%' }}>
                    {SPECTROGRAM_MODE_OPTIONS.map((opt) => {
                      const isOn = state.spectrogramMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            state.spectrogramMode = opt.id;
                          }}
                          style={{
                            flex: opt.id === 'edge2D' ? '1 1 100%' : '1 1 calc(50% - 4px)',
                            minHeight: 36,
                            background: isOn ? 'rgba(0, 165, 224, 0.14)' : 'transparent',
                            border: `2px solid ${isOn ? SwiftColors.panelBlue : '#ffffff'}`,
                            color: isOn ? SwiftColors.panelBlue : '#ffffff',
                            font: panelLabelFontCss(16, fontBoost),
                            cursor: 'pointer',
                            boxSizing: 'border-box',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                  <span style={{ font: panelLabelFontCss(16, fontBoost), color: 'rgba(255,255,255,0.9)', textAlign: 'left' }}>
                    チャンネル分離 (M/S)
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, width: '100%' }}>
                    {SPECTROGRAM_CHANNEL_OPTIONS.map((opt) => {
                      const isOn = state.spectrogramChannel === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            state.spectrogramChannel = opt.id;
                          }}
                          style={{
                            flex: opt.id === 'mid' ? '1 1 100%' : '1 1 calc(50% - 4px)',
                            minHeight: 36,
                            background: isOn ? 'rgba(0, 165, 224, 0.14)' : 'transparent',
                            border: `2px solid ${isOn ? SwiftColors.panelBlue : '#ffffff'}`,
                            color: isOn ? SwiftColors.panelBlue : '#ffffff',
                            font: panelLabelFontCss(16, fontBoost),
                            cursor: 'pointer',
                            boxSizing: 'border-box',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    state.spectrogramSuppressFlutter = !state.spectrogramSuppressFlutter;
                  }}
                  style={{
                    width: '100%',
                    minHeight: 30,
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      border: `2px solid ${state.spectrogramSuppressFlutter ? SwiftColors.panelBlue : '#ffffff'}`,
                      boxSizing: 'border-box',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {state.spectrogramSuppressFlutter && (
                      <svg width={14} height={14} viewBox="0 0 18 18" style={{ display: 'block' }}>
                        <polyline
                          points="3.5,9.5 7.5,13.5 14.5,4.5"
                          fill="none"
                          stroke={SwiftColors.panelBlue}
                          strokeWidth={2.4}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </div>
                  <span style={{ font: panelLabelFontCss(16, fontBoost), color: '#ffffff' }}>
                    揺らぎ抑制 (星屑カット)
                  </span>
                </button>

                {subSliderRow(
                  'スペクトログラムの不透明度',
                  percent(state.spectrogramOpacity),
                  state.spectrogramOpacity,
                  VISUAL_RANGES.opacity.min,
                  VISUAL_RANGES.opacity.max,
                  0.05,
                  (v) => {
                    state.spectrogramOpacity = v;
                  }
                )}
                {subSliderRow(
                  'スペクトログラムのコントラスト',
                  state.spectrogramContrast.toFixed(2),
                  state.spectrogramContrast,
                  VISUAL_RANGES.contrast.min,
                  VISUAL_RANGES.contrast.max,
                  0.05,
                  (v) => {
                    state.spectrogramContrast = v;
                  }
                )}

                {state.spectrogramMode === 'melody' && (
                  <>
                    {subSliderRow(
                      'アタック強調',
                      percent(state.melodyStrength),
                      state.melodyStrength,
                      VISUAL_RANGES.strength.min,
                      VISUAL_RANGES.strength.max,
                      0.05,
                      (v) => {
                        state.melodyStrength = v;
                      }
                    )}
                    {subSliderRow(
                      '閾値 (ノイズカット)',
                      percent(state.melodyThreshold),
                      state.melodyThreshold,
                      VISUAL_RANGES.threshold.min,
                      VISUAL_RANGES.threshold.max,
                      0.02,
                      (v) => {
                        state.melodyThreshold = v;
                      }
                    )}
                  </>
                )}

                {state.spectrogramMode === 'edge2D' && (
                  <>
                    {subSliderRow(
                      'エッジ強調の強さ',
                      percent(state.edgeStrength),
                      state.edgeStrength,
                      VISUAL_RANGES.strength.min,
                      VISUAL_RANGES.strength.max,
                      0.05,
                      (v) => {
                        state.edgeStrength = v;
                      }
                    )}
                    {subSliderRow(
                      '閾値 (余韻カット)',
                      percent(state.edgeThreshold),
                      state.edgeThreshold,
                      VISUAL_RANGES.threshold.min,
                      VISUAL_RANGES.threshold.max,
                      0.02,
                      (v) => {
                        state.edgeThreshold = v;
                      }
                    )}
                  </>
                )}
              </>
            )}
          </div>
        );
      case 'smallTextScale':
        return sliderItem(
          'smallTextScale',
          percent(state.smallTextScale),
          state.smallTextScale,
          1.0,
          3.0,
          0.05,
          (v) => {
            state.smallTextScale = v;
          }
        );
      case 'menuScale':
        return sliderItem('menuScale', percent(state.menuScale), state.menuScale, 0.8, 1.8, 0.05, (v) => {
          state.menuScale = v;
        });
      case 'noteHeightScale':
        return sliderItem(
          'noteHeightScale',
          percent(state.noteHeightScale),
          state.noteHeightScale,
          NoteHeightConstants.min,
          NoteHeightConstants.max,
          NoteHeightConstants.step,
          (v) => {
            state.noteHeightScale = v;
          }
        );
      case 'uiAdjust':
        return checkItem('uiAdjust', state.uiAdjustMode, () => {
          if (state.uiAdjustMode) state.exitUIAdjust();
          else state.enterUIAdjust();
        });
      case 'advPanelWidth':
        return sliderItem(
          'advPanelWidth',
          `${Math.round(state.advPanelWidth)}pt`,
          state.advPanelWidth,
          160,
          360,
          4,
          (v) => {
            state.advPanelWidth = v;
          }
        );
      case 'clipNotesToTrack':
        return checkItem('clipNotesToTrack', state.clipNotesToTrack, () => {
          state.clipNotesToTrack = !state.clipNotesToTrack;
        });
      case 'overflowTools':
        return settingItemShell(
          'overflowTools',
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
              <span
                style={{
                  font: panelLabelFontCss(19, fontBoost),
                  color: '#ffffff',
                  textAlign: 'left',
                  lineHeight: 1.2,
                  flex: 1,
                }}
              >
                {SETTING_ITEM_BY_ID.overflowTools.title}
              </span>
              {itemAccessories('overflowTools')}
            </div>
            <SideButton
              title="はみ出しノーツを数える"
              fontBoost={fontBoost}
              hitExtra={0}
              fullWidth
              onClick={() => {
                const r = state.overflowNotes();
                if (r.count === 0) {
                  state.showToast('はみ出しているノーツはありません', 2.6);
                } else if (r.firstBeat) {
                  state.showToast(`はみ出し: ${r.count} 個 (最初は ${r.firstBeat.label})`, 2.6);
                }
              }}
            />
            <SideButton
              title="はみ出しを枠に収める"
              fontBoost={fontBoost}
              hitExtra={0}
              fullWidth
              onClick={() => state.fixOverflowNotes()}
            />
          </div>
        );
      case 'storageManager':
        return settingItemShell(
          'storageManager',
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
              <span
                style={{
                  font: panelLabelFontCss(19, fontBoost),
                  color: '#ffffff',
                  textAlign: 'left',
                  lineHeight: 1.2,
                  flex: 1,
                }}
              >
                {SETTING_ITEM_BY_ID.storageManager.title}
              </span>
              {itemAccessories('storageManager')}
            </div>
            <StorageManager state={state} fontBoost={fontBoost} />
          </div>
        );
    }
  };

  const headerBtnStyle = (active: boolean, hasLabel: boolean): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 30,
    padding: hasLabel ? '0 10px' : '0 9px',
    background: active ? 'rgba(0, 165, 224, 0.16)' : 'transparent',
    border: `1.2px solid ${active ? SwiftColors.panelBlue : 'rgba(255, 255, 255, 0.55)'}`,
    color: active ? SwiftColors.panelBlue : 'rgba(255, 255, 255, 0.85)',
    font: panelLabelFontCss(14, fontBoost),
    cursor: 'pointer',
    boxSizing: 'border-box',
    flexShrink: 0,
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      {/* Header bar: SETTING + Search + Notes toggle */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          width: '100%',
          paddingTop: 22,
          paddingBottom: 2,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            font: panelLabelFontCss(32, fontBoost),
            color: '#ffffff',
            lineHeight: 1.1,
            flex: 1,
            minWidth: 0,
            textAlign: 'left',
          }}
        >
          SETTING
        </div>

        <button
          type="button"
          aria-label="設定を検索"
          onClick={(e) => {
            e.stopPropagation();
            if (isSearchOpen) {
              setIsSearchOpen(false);
              setSearchQuery('');
            } else {
              setIsSearchOpen(true);
            }
          }}
          style={headerBtnStyle(isSearchOpen || isSearching, false)}
        >
          <svg width={15} height={15} viewBox="0 0 20 20" style={{ display: 'block' }}>
            <circle cx={9} cy={9} r={5.8} fill="none" stroke="currentColor" strokeWidth={1.9} />
            <line x1={13.4} y1={13.4} x2={17.5} y2={17.5} stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" />
          </svg>
        </button>

        <button
          type="button"
          aria-label="説明文を一括切り替え"
          onClick={(e) => {
            e.stopPropagation();
            state.showSettingNotes = !state.showSettingNotes;
            setToggledNotes(new Set());
          }}
          style={headerBtnStyle(state.showSettingNotes, true)}
        >
          <svg width={14} height={14} viewBox="0 0 20 20" style={{ display: 'block' }}>
            <circle cx={10} cy={10} r={8.2} fill="none" stroke="currentColor" strokeWidth={1.7} />
            <path
              d="M7.8 7.6a2.3 2.3 0 0 1 4.4.8c0 1.4-2.2 1.8-2.2 3.1"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.7}
              strokeLinecap="round"
            />
            <circle cx={10} cy={14.5} r={1.05} fill="currentColor" />
          </svg>
          <span>説明</span>
        </button>
      </div>

      {/* Search bar */}
      {isSearchOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            height: 34,
            marginTop: 8,
            padding: '0 8px',
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1.2px solid rgba(255, 255, 255, 0.65)',
            boxSizing: 'border-box',
            flexShrink: 0,
          }}
        >
          <svg width={14} height={14} viewBox="0 0 20 20" style={{ display: 'block', color: 'rgba(255,255,255,0.55)', flexShrink: 0 }}>
            <circle cx={9} cy={9} r={5.8} fill="none" stroke="currentColor" strokeWidth={1.8} />
            <line x1={13.4} y1={13.4} x2={17.5} y2={17.5} stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
          </svg>
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="検索 (例: seg, スナップ, 波形)"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            style={{
              flex: 1,
              minWidth: 0,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#ffffff',
              font: panelLabelFontCss(16, fontBoost),
              padding: 0,
            }}
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              aria-label="検索をクリア"
              onClick={() => setSearchQuery('')}
              style={{
                width: 24,
                height: 24,
                background: 'transparent',
                border: 'none',
                padding: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'rgba(255, 255, 255, 0.65)',
                flexShrink: 0,
              }}
            >
              ×
            </button>
          )}
        </div>
      )}

      {/* Category tab bar or Search status row */}
      {!isSearching ? (
        <div
          style={{
            display: 'flex',
            gap: 5,
            width: '100%',
            marginTop: 8,
            flexShrink: 0,
          }}
        >
          {SETTING_TABS.map((tab) => {
            const selected = selectedTab === tab.id;
            const hasModified = tab.isCategory && tabHasModified(tab.id);
            const pinCount = tab.id === 'pinned' ? state.pinnedSettingIDs.length : 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedTab(tab.id);
                }}
                style={{
                  position: 'relative',
                  flex: 1,
                  minWidth: 0,
                  height: 38,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  background: selected ? 'rgba(0, 165, 224, 0.18)' : 'transparent',
                  border: `${selected ? 1.5 : 1}px solid ${selected ? SwiftColors.panelBlue : 'rgba(255, 255, 255, 0.45)'}`,
                  color: selected ? SwiftColors.panelBlue : 'rgba(255, 255, 255, 0.85)',
                  font: panelLabelFontCss(15, fontBoost),
                  padding: '0 2px',
                  cursor: 'pointer',
                  boxSizing: 'border-box',
                }}
              >
                <span>{tab.shortTitle}</span>
                {tab.id === 'pinned' && pinCount > 0 && (
                  <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11, fontWeight: 600 }}>
                    {pinCount}
                  </span>
                )}
                {hasModified && (
                  <span
                    style={{
                      position: 'absolute',
                      top: 3,
                      right: 3,
                      width: 4.5,
                      height: 4.5,
                      borderRadius: '50%',
                      background: SwiftColors.panelBlue,
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            marginTop: 8,
            flexShrink: 0,
          }}
        >
          <span style={{ font: panelLabelFontCss(13, fontBoost), color: SwiftColors.panelBlue }}>
            検索結果: {visibleItems.length} 件
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSearchQuery('');
            }}
            style={{
              background: 'transparent',
              border: 'none',
              padding: '2px 4px',
              cursor: 'pointer',
              font: panelLabelFontCss(13, fontBoost),
              color: 'rgba(255, 255, 255, 0.7)',
            }}
          >
            クリア
          </button>
        </div>
      )}

      <div style={{ marginTop: 8, flexShrink: 0 }}>
        <SideDivider />
      </div>

      {/* Scrollable item list */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          touchAction: 'pan-y',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: 12,
            paddingTop: 10,
            paddingBottom: 35,
            width: '100%',
          }}
        >
          {visibleItems.length === 0 ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
                width: '100%',
                padding: '24px 4px',
                textAlign: 'center',
              }}
            >
              {isSearching ? (
                <div style={{ font: panelLabelFontCss(15, fontBoost), color: 'rgba(255, 255, 255, 0.7)' }}>
                  一致する設定がありません
                </div>
              ) : (
                <>
                  <div style={{ font: panelLabelFontCss(15, fontBoost), color: 'rgba(255, 255, 255, 0.8)' }}>
                    よく使う設定はまだ登録されていません
                  </div>
                  <div
                    style={{
                      fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
                      fontSize: 13 * state.smallTextBoost,
                      color: 'rgba(255, 255, 255, 0.55)',
                      lineHeight: 1.45,
                    }}
                  >
                    各タブの項目にある ☆ を押すと、ここに固定して 0 スクロールで切り替えられます。
                  </div>
                </>
              )}
            </div>
          ) : (
            visibleItems.map((item, idx) => (
              <React.Fragment key={item.id}>
                {idx > 0 && <SideDivider />}
                {renderItem(item.id)}
              </React.Fragment>
            ))
          )}

          {!isSearching && selectedTab === 'audio' && state.playInfo && (
            <div
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 11 * state.smallTextBoost,
                color: 'rgba(0, 230, 230, 0.8)',
                lineHeight: 1.35,
                textAlign: 'left',
                width: '100%',
                wordBreak: 'break-word',
              }}
            >
              {state.playInfo}
            </div>
          )}

          {!isSearching && (
            <>
              <SideDivider />
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  width: '100%',
                  fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
                  fontSize: 12 * state.smallTextBoost,
                  color: 'rgba(255, 255, 255, 0.72)',
                  textAlign: 'left',
                }}
              >
                <div style={{ fontWeight: 600, color: 'rgba(255, 255, 255, 0.9)' }}>
                  ライセンス情報 (GNU GPL v3.0 or later) — 非公式・独立サードパーティ製ツール
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <a
                    href="./LICENSE.txt"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: SwiftColors.panelBlue, textDecoration: 'underline' }}
                  >
                    LICENSE (GPL v3)
                  </a>
                  <a
                    href="./THIRD_PARTY_LICENSES.txt"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: SwiftColors.panelBlue, textDecoration: 'underline' }}
                  >
                    サードパーティライセンス
                  </a>
                  <a
                    href="https://github.com/sekanndopuro-code/Editor-web"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: SwiftColors.panelBlue, textDecoration: 'underline' }}
                  >
                    ソースコード (GitHub)
                  </a>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const SidePanelLayer: React.FC<{
  state: EditorState;
  designWidth: number;
  designHeight: number;
  designScale: number;
  compact: boolean;
  fontBoost: number;
}> = ({ state, designWidth, designHeight, designScale, compact, fontBoost }) => {
  // SideWindow.swift :: SidePanelLayer + SideWindow
  const [renderedKind, setRenderedKind] = useState<SidePanel | null>(state.sidePanel);
  const [slidIn, setSlidIn] = useState(state.sidePanel !== null);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (state.sidePanel !== null) {
      const openingFromClosed = renderedKind === null;
      setRenderedKind(state.sidePanel);
      if (openingFromClosed) {
        setSlidIn(false);
        const id = requestAnimationFrame(() => {
          requestAnimationFrame(() => setSlidIn(true));
        });
        return () => cancelAnimationFrame(id);
      }
      setSlidIn(true);
      return;
    }

    if (renderedKind !== null) {
      setSlidIn(false);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setRenderedKind(null);
      }, SIDE_WINDOW_CLOSE_DURATION_S * 1000);
    }
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [state.sidePanel]);

  const isSettingPanel = renderedKind === 'setting';
  const baseWidth =
    isSettingPanel && designWidth > designHeight
      ? Math.max(SIDE_WINDOW_WIDTH, designWidth * 0.45)
      : SIDE_WINDOW_WIDTH;
  const width = Math.min(baseWidth, designWidth * SIDE_WINDOW_WIDTH_MAX_RATIO); // SideWindow.swift :: SidePanelLayer
  const top = designHeight * SIDE_WINDOW_TOP_RATIO; // SideWindow.swift :: SidePanelLayer
  const bottom = designHeight * SIDE_WINDOW_BOTTOM_RATIO; // SideWindow.swift :: SidePanelLayer
  const height = Math.max(designHeight - top - bottom, SIDE_WINDOW_MIN_HEIGHT); // SideWindow.swift :: SidePanelLayer

  if (renderedKind === null && state.sidePanel === null) {
    return null;
  }

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: state.sidePanel !== null ? 'auto' : 'none', // SideWindow.swift :: SidePanelLayer.allowsHitTesting
      }}
    >
      {/* Tap outside window (left area) closes immediately */}
      {state.sidePanel !== null && (
        <div
          onClick={() => state.closeSidePanel()}
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.001)', // SideWindow.swift :: SidePanelLayer
          }}
        />
      )}

      {renderedKind !== null && (
        <div
          onClick={() => {
            // SideWindow.swift :: SideWindow (dismiss keyboard when tapping empty space inside window)
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
          }}
          style={{
            position: 'absolute',
            top,
            right: 0,
            width,
            height,
            paddingLeft: isSettingPanel ? 24 : SIDE_WINDOW_LEADING_PAD, // SideWindow.swift :: SideWindow.leadingPad
            paddingRight: isSettingPanel ? 24 : SIDE_WINDOW_TRAILING_PAD, // SideWindow.swift :: SideWindow.trailingPad
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            transform: slidIn ? 'translateX(0px)' : `translateX(${width}px)`,
            transition: slidIn
              ? `transform ${SIDE_WINDOW_OPEN_DURATION_S}s ease-out` // SideWindow.swift :: SideWindow.openAnimation
              : `transform ${SIDE_WINDOW_CLOSE_DURATION_S}s ease-in`, // SideWindow.swift :: SideWindow.closeAnimation
          }}
        >
          <SideWindowShapeSvg width={width} height={height} />
          <div
            style={{
              position: 'relative',
              zIndex: 1,
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              minHeight: 0,
              width: '100%',
            }}
          >
            {renderedKind === 'bpm' && (
              <BPMWindowContent
                key="bpm"
                state={state}
                designScale={designScale}
                compact={compact}
                fontBoost={fontBoost}
              />
            )}
            {renderedKind === 'effect' && (
              <EffectWindowContent
                key="effect"
                state={state}
                designScale={designScale}
                compact={compact}
                fontBoost={fontBoost}
              />
            )}
            {renderedKind === 'information' && (
              <InformationWindowContent key="information" state={state} fontBoost={fontBoost} />
            )}
            {renderedKind === 'setting' && (
              <SettingWindowContent key="setting" state={state} fontBoost={fontBoost} />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
