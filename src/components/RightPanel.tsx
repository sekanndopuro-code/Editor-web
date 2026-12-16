import React, { useEffect, useRef, useState } from 'react';
import {
  RightPanelConstants,
  SwiftColors,
  panelLabelFontCss,
} from '../state/EditorConstants';
import type { EditorState } from '../state/EditorState';
import {
  BPMDetectIcon,
  InfoIcon,
  OrderIcon,
  PanelIconView,
  PowerIcon,
  ReviewIcon,
} from './PanelIcons';

interface PanelButtonProps {
  glyph: string;
  active?: boolean;
  dimmed?: boolean;
  disabled?: boolean;
  badge?: string | null;
  iconScale: number;
  pitch: number;
  flex?: boolean;
  renderIcon?: (color: string) => React.ReactNode;
  onClick: () => void;
}

const PanelButton: React.FC<PanelButtonProps> = ({
  glyph,
  active = false,
  dimmed = false,
  disabled = false,
  badge = null,
  iconScale,
  pitch,
  flex = false,
  renderIcon,
  onClick,
}) => {

  const fg = active
    ? SwiftColors.panelBlue
    : dimmed
      ? 'rgba(255, 255, 255, 0.35)'
      : '#ffffff';

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        width: flex ? undefined : '100%',
        flex: flex ? 1 : undefined,
        height: pitch,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        border: 'none',
        padding: 0,
        margin: 0,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transform: `scale(${iconScale})`,
        }}
      >
        {renderIcon ? (
          renderIcon(fg)
        ) : (
          <span
            style={{
              fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
              fontSize: 30,
              fontWeight: 600,
              color: fg,
              lineHeight: 1,
            }}
          >
            {glyph}
          </span>
        )}
        {badge !== null && (
          <span
            style={{
              position: 'absolute',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 14,
              fontWeight: 700,
              color: SwiftColors.laneCyan,
              transform: 'translate(22px, -21px)',
              lineHeight: 1,
            }}
          >
            {badge}
          </span>
        )}
      </div>
    </button>
  );
};

const PanelEditLabel: React.FC<{ text: string; fontBoost: number; pitch: number }> = ({
  text,
  fontBoost,
  pitch,
}) => (

  <div
    style={{
      height: pitch,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'flex-end',
    }}
  >
    <div
      style={{
        height: 43,
        paddingLeft: 5,
        paddingRight: 5,
        backgroundColor: 'rgba(0, 0, 0, 0.8)',
        display: 'flex',
        alignItems: 'center',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        style={{
          font: panelLabelFontCss(25, fontBoost),
          color: '#ffffff',
          lineHeight: 1,
        }}
      >
        {text}
      </span>
    </div>
  </div>
);

export const RightPanel: React.FC<{
  state: EditorState;
  designHeight: number;
  compact: boolean;
  fontBoost: number;
  widthOverride?: number;
}> = ({ state, designHeight, compact, fontBoost, widthOverride }) => {

  const [labelAlpha, setLabelAlpha] = useState(1);
  const [labelFadeTransition, setLabelFadeTransition] = useState('none');
  const timerRef = useRef<number | null>(null);

  const editTopCount = state.touchUndoRedo ? 8 : 9;
  const edgeInset = RightPanelConstants.edgeInset(compact);
  const panelWidth = widthOverride ?? state.rightPanelWidth;
  const rightPad = RightPanelConstants.rightPad(compact);
  const iconScale = RightPanelConstants.effectiveIconScale(
    RightPanelConstants.contentWidth(panelWidth, compact) / RightPanelConstants.width,
    designHeight,
    state.editing,
    compact,
    editTopCount
  );
  const pitch = RightPanelConstants.pitch(designHeight, state.editing, compact, iconScale, editTopCount);

  const restartLabelTimer = (active: boolean) => {

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!active) return;
    setLabelFadeTransition('none');
    setLabelAlpha(1);
    timerRef.current = window.setTimeout(() => {
      setLabelFadeTransition('opacity 0.7s ease-out');
      setLabelAlpha(0);
    }, 2600);
  };

  useEffect(() => {
    restartLabelTimer(state.bpmDetectMode || state.editing || state.metaOpen);
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [state.bpmDetectMode, state.editing, state.metaOpen]);

  const editLabels = [
    'Back',
    'Note',
    'Wipe',
    state.slideDraft !== null ? 'Done' : 'Slide',
    'Remove',
    'Order',
    'Adv.',
    'More',
    ...(state.touchUndoRedo ? [] : ['Undo / Redo']),
  ];

  const metaLabels = ['Back', 'Information', 'More', 'Review', 'BPM特定', 'Quit'];
  const bpmDetectLabels = [
    'Back',
    'Note',
    'Remove',
    'More',
    ...(state.touchUndoRedo ? [] : ['Undo / Redo']),
    'Setting',
  ];

  const columnKey = state.bpmDetectMode ? 'bpmDetect' : state.editing ? 'edit' : state.metaOpen ? 'meta' : 'main';

  return (
    <div
      style={{
        position: 'relative',
        zIndex: 1,
        width: panelWidth,
        height: '100%',
        backgroundColor: 'rgba(0, 0, 0, 0.35)',
        borderLeft: '1px solid rgba(255, 255, 255, 0.6)',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        paddingTop: edgeInset,
        paddingBottom: edgeInset,
        paddingRight: rightPad,
        flexShrink: 0,
        opacity: state.sidePanel === null ? 1 : 0,
        transition: state.sidePanel !== null ? 'opacity 0.16s ease-out' : 'opacity 0.12s ease-in',
        pointerEvents: state.sidePanel === null ? 'auto' : 'none',
      }}
    >

      <div
        key={columnKey}
        className="panel-swap-in"
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
        }}
      >
        {state.bpmDetectMode ? (
          <>
            <PanelButton
              glyph="←"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="back" color={c} />}
              onClick={() => state.leaveBPMDetectMode()}
            />
            <PanelButton
              glyph="▬"
              active={state.bpmDetect.tool === 'note'}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="note" color={c} />}
              onClick={() => state.toggleBPMDetectTool('note')}
            />
            <PanelButton
              glyph="✕"
              active={state.bpmDetect.tool === 'remove'}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="remove" color={c} />}
              onClick={() => state.bpmDetectRemoveButtonTapped()}
            />
            <PanelButton
              glyph="•••"
              active={
                state.popup === 'more' ||
                state.bpmDetect.tool === 'selectRange' ||
                state.bpmDetect.tool === 'lasso'
              }
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="more" color={c} />}
              onClick={() => {
                state.popup = state.popup === 'more' ? 'none' : 'more';
                state.emitUI();
              }}
            />
            {!state.touchUndoRedo && (
              <div style={{ display: 'flex', width: '100%', height: pitch }}>
                <PanelButton
                  glyph="↶"
                  dimmed={state.bpmDetect.undoCount === 0}
                  disabled={state.bpmDetect.undoCount === 0}
                  iconScale={iconScale}
                  pitch={pitch}
                  flex
                  onClick={() => state.undo()}
                />
                <PanelButton
                  glyph="↷"
                  dimmed={state.bpmDetect.redoCount === 0}
                  disabled={state.bpmDetect.redoCount === 0}
                  iconScale={iconScale}
                  pitch={pitch}
                  flex
                  onClick={() => state.redo()}
                />
              </div>
            )}
            <PanelButton
              glyph="⚙︎"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="setting" color={c} />}
              onClick={() => state.openSidePanel('setting')}
            />
          </>
        ) : state.editing ? (
          <>
            <PanelButton
              glyph="←"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="back" color={c} />}
              onClick={() => state.leaveEdit()}
            />
            <PanelButton
              glyph="▬"
              active={state.tool === 'note'}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="note" color={c} />}
              onClick={() => state.toggleTool('note')}
            />
            <PanelButton
              glyph="◆"
              active={state.tool === 'wipe'}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="wipe" color={c} />}
              onClick={() => state.toggleTool('wipe')}
            />
            <PanelButton
              glyph={state.slideDraft !== null ? '完' : '⌇'}
              active={state.tool === 'slide'}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={
                state.slideDraft !== null ? undefined : (c) => <PanelIconView kind="slide" color={c} />
              }
              onClick={() => {
                if (state.slideDraft !== null) state.finishSlide();
                else state.toggleTool('slide');
              }}
            />
            <PanelButton
              glyph="✕"
              active={state.tool === 'remove'}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="remove" color={c} />}
              onClick={() => state.removeButtonTapped()}
            />
            <PanelButton
              glyph="①②"
              active={state.tool === 'order'}
              badge={state.orderIDs.length === 0 ? null : String(state.orderIDs.length)}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <OrderIcon color={c} />}
              onClick={() => {
                state.toggleTool('order');
                if (state.tool === 'order') {
                  state.showToast('スライドをタップした順に番号を付けます (空きをタップでリセット)');
                }
              }}
            />
            <PanelButton
              glyph="λ"
              active={state.advOpen}
              iconScale={iconScale}
              pitch={pitch}
              onClick={() => {
                state.popup = 'none';
                state.advOpen = !state.advOpen;
                state.emitUI();
              }}
            />
            <PanelButton
              glyph="•••"
              active={
                state.popup === 'more' ||
                state.tool === 'selectRange' ||
                state.tool === 'lasso' ||
                (state.tool === 'slideModify' || state.tool === 'addSegment')
              }
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="more" color={c} />}
              onClick={() => {
                state.popup = state.popup === 'more' ? 'none' : 'more';
                state.emitUI();
              }}
            />
            {!state.touchUndoRedo && (
              <div style={{ display: 'flex', width: '100%', height: pitch }}>
                <PanelButton
                  glyph="↶"
                  dimmed={state.undoCount === 0}
                  disabled={state.undoCount === 0}
                  iconScale={iconScale}
                  pitch={pitch}
                  flex
                  onClick={() => state.undo()}
                />
                <PanelButton
                  glyph="↷"
                  dimmed={state.redoCount === 0}
                  disabled={state.redoCount === 0}
                  iconScale={iconScale}
                  pitch={pitch}
                  flex
                  onClick={() => state.redo()}
                />
              </div>
            )}
          </>
        ) : state.metaOpen ? (
          <>
            <PanelButton
              glyph="←"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="back" color={c} />}
              onClick={() => state.closeMetaMenu()}
            />
            <PanelButton
              glyph="i"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <InfoIcon color={c} />}
              onClick={() => state.openSidePanel('information')}
            />
            <PanelButton
              glyph="•••"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="more" color={c} />}
              onClick={() => {
                void state.shareMCZNow();
              }}
            />
            <PanelButton
              glyph="□"
              active={state.popup === 'review'}
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <ReviewIcon color={c} />}
              onClick={() => {
                state.popup = state.popup === 'review' ? 'none' : 'review';
                state.emitUI();
              }}
            />
            <PanelButton
              glyph="♩"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <BPMDetectIcon color={c} />}
              onClick={() => state.enterBPMDetectMode()}
            />
            <PanelButton
              glyph="⏻"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PowerIcon color={c} />}
              onClick={() => state.quitEditor()}
            />
          </>
        ) : (
          <>
            <PanelButton
              glyph="✎"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="edit" color={c} />}
              onClick={() => state.setEditing(true)}
            />
            <PanelButton
              glyph="♩"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="bpm" color={c} />}
              onClick={() => state.openSidePanel('bpm')}
            />
            <PanelButton
              glyph="✦"
              iconScale={iconScale}
              pitch={pitch}
              onClick={() => state.openSidePanel('effect')}
            />
            <PanelButton
              glyph="▶︎|"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="test" color={c} />}
              onClick={() => state.openTestPlayDialog()}
            />
            <PanelButton
              glyph="≡"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="meta" color={c} />}
              onClick={() => state.openMetaMenu()}
            />
            <PanelButton
              glyph="⚙︎"
              iconScale={iconScale}
              pitch={pitch}
              renderIcon={(c) => <PanelIconView kind="setting" color={c} />}
              onClick={() => state.openSidePanel('setting')}
            />
          </>
        )}
      </div>

      <div style={{ flex: 1 }} />

      <PanelButton
        glyph="⏱"
        iconScale={iconScale}
        pitch={pitch}
        renderIcon={(c) => <PanelIconView kind="speed" color={c} />}
        onClick={() => {
          state.popup = state.popup === 'speed' ? 'none' : 'speed';
          state.emitUI();
        }}
      />
      <PanelButton
        glyph="▤"
        iconScale={iconScale}
        pitch={pitch}
        renderIcon={(c) => <PanelIconView kind="divide" color={c} />}
        onClick={() => {
          state.popup = state.popup === 'divide' ? 'none' : 'divide';
          state.emitUI();
        }}
      />

      <div
        style={{
          position: 'absolute',
          left: 2,
          right: 2,
          bottom: edgeInset + pitch * RightPanelConstants.bottomCount + 1,
          textAlign: 'center',
          fontSize: compact ? 12 : 9,
          color: 'rgba(255, 255, 255, 0.55)',
          pointerEvents: 'none',
          lineHeight: 1.1,
        }}
      >
        {state.saveStatus}
      </div>

      {(state.bpmDetectMode || state.editing || state.metaOpen) && (

        <div
          style={{
            position: 'absolute',
            top: edgeInset,
            left: -RightPanelConstants.labelGap,
            width: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            opacity: labelAlpha,
            transition: labelFadeTransition,
            pointerEvents: 'none',
          }}
        >
          <div
            key={`labels-${columnKey}`}
            className="panel-swap-in"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
            }}
          >
            {(state.bpmDetectMode ? bpmDetectLabels : state.editing ? editLabels : metaLabels).map((lbl, idx) => (
              <PanelEditLabel key={idx} text={lbl} fontBoost={fontBoost} pitch={pitch} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
