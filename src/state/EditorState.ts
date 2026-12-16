// EditorState.swift + EditorState+FX.swift + EditorState+Tools.swift + EditorState+Meta.swift + EditorState+Plugins.swift (orderTap)

import { Beat, gcdInt, normalizeNumberInput } from '../core/Beat';
import {
  BPMBeatSpan,
  BPMDetectCalculator,
  BPMDetectPersistence,
  makeBPMDetectMarkerId,
  previewBeatTimesForSegment,
  reduceBeat,
  type BPMDetectMarker,
  type BPMDetectSegment,
} from '../core/BPMDetectModel';
import { BPMDetectState } from './BPMDetectState';
import { EffectMap, EffectEvent } from '../core/Effects';
import {
  ChartData,
  EffectKind,
  EffectPoint,
  Note,
  NoteID,
  Seg,
  TimeMap,
  TimePoint,
  cloneNote,
  isSlideNote,
  isWipeNote,
  nextNoteID,
} from '../core/ChartModel';
import { NoteIndex } from '../core/NoteIndex';
import { SeekDensity } from '../core/SeekDensity';
import { createDemoChartJSON } from '../core/DemoChart';
import { detectImageMime, replaceExtWithJpg } from '../core/ImageNormalize';
import { exportMCZBlob } from '../core/MCZArchive';
import {
  GameAudio,
  SongPCM,
  getSharedAudioContext,
  markAudioContextNeedsUnlock,
  suspendSharedAudioContextNow,
  unlockAudioContext,
} from '../audio/AudioEngine';
import { AudioVisualCache } from '../audio/AudioVisualCache';
import { buildPlayableSlideChart } from '../testplay/SlideChartBuilder';
import type { TestPlayLaunch } from '../testplay/TestPlayScreen';
import {
  VISUAL_RANGES,
  parseStoredSpectrogramChannel,
  parseStoredSpectrogramMode,
  type SpectrogramChannel,
  type SpectrogramDisplayParams,
  type SpectrogramMode,
  type SpectrogramOptions,
} from '../audio/SpectrogramDSP';
import { DEFAULT_NOTE_SOUND, KeySound, isNoteSoundId, normalizeNoteSoundId, type NoteSoundId } from '../audio/KeySound';
import { LuaEngine, type RunningPluginHandle } from '../plugins/LuaEngine';
import { base64ToBytes } from '../plugins/PluginImageTools';
import type { PluginSession } from '../plugins/PluginSession';
import type { PluginItem } from '../plugins/PluginStore';
import type {
  PluginDialog,
  PluginPromptRequest,
  PluginSnapshot,
  PluginSprite,
  WorkerPatch,
} from '../plugins/PluginTypes';
import { DesignScreen, NoteHeightConstants, UIAdjustConstants } from './EditorConstants';
import { EditorSessionStorage, type SessionSaveResult } from './EditorSessionStorage';
import {
  computeDuplicateSegBeatFixes,
  findFirstOverlapBeat,
  findOverflowNotes,
} from './ChartReviewTools';

export type EditTool =
  | 'unselected' // EditorState.swift :: EditTool.unselected
  | 'note' // EditorState.swift :: EditTool.note
  | 'wipe' // EditorState.swift :: EditTool.wipe
  | 'slide' // EditorState.swift :: EditTool.slide
  | 'remove' // EditorState.swift :: EditTool.remove
  | 'lasso' // EditorState.swift :: EditTool.lasso
  | 'order' // EditorState.swift :: EditTool.order
  | 'plugin' // EditorState.swift :: EditTool.plugin
  | 'selectRange' // EditorState.swift :: EditTool.selectRange
  | 'slideModify' // EditorState.swift :: EditTool.slideModify
  | 'addSegment'; // EditorState.swift :: EditTool.addSegment

export type LanePhase = 'began' | 'changed' | 'ended'; // EditorState.swift :: LanePhase

export type LaneDragMode =
  | 'idle'
  | 'place'
  | 'ignore'
  | 'pendingMove'
  | 'moving'
  | 'legacy'
  | 'segDrag'
  | 'lasso'; // EditorState.swift :: LaneDragMode

export type EditPopup = 'none' | 'speed' | 'divide' | 'more' | 'review'; // EditorState.swift :: EditPopup (+ review menu)

export type SidePanel = 'bpm' | 'effect' | 'information' | 'setting'; // EditorState.swift :: SidePanel

export interface SlideDraft {
  beat: Beat;
  x: number;
  w: number;
  noteID: NoteID;
} // EditorState.swift :: SlideDraft

export interface Ghost {
  tool: EditTool;
  beat: Beat;
  x: number;
  w: number;
  endBeat?: Beat;
  endX?: number;
} // EditorState.swift :: Ghost

export interface Point2D {
  x: number;
  y: number;
}

export class FXWarp {
  readonly map: EffectMap;
  readonly time: TimeMap;
  readonly spbRef: number;
  readonly nowSec: number;
  readonly pNow: number;

  constructor(map: EffectMap, time: TimeMap, nowSec: number) {
    this.map = map;
    this.time = time;
    this.spbRef = Math.max(1e-6, time.firstSecPerBeat); // EditorState.swift :: FXWarp.init
    this.nowSec = nowSec;
    this.pNow = map.p(nowSec); // EditorState.swift :: FXWarp.init
  }

  pSec(b: number): number {
    return this.map.p(this.time.secAtBeat(b)); // EditorState.swift :: FXWarp.pSec(ofBeat:)
  }
}

export class LaneGeo {
  W: number;
  H: number;
  viewBeat: number;
  ppb: number;
  fx: FXWarp | null;
  /** ノーツ (タップ / ワイプ) の縦幅の倍率 (1.0 = 従来の大きさ) */
  noteScale: number;
  bpmDetectMode: boolean;

  constructor(
    W: number,
    H: number,
    viewBeat: number,
    ppb: number,
    fx: FXWarp | null = null,
    noteScale = 1.0,
    bpmDetectMode = false
  ) {
    this.W = W;
    this.H = H;
    this.viewBeat = viewBeat;
    this.ppb = ppb;
    this.fx = fx;
    this.noteScale = noteScale;
    this.bpmDetectMode = bpmDetectMode;
  }

  get trackL(): number {
    return 25.2; // EditorState.swift :: LaneGeo.trackL
  }

  get trackW(): number {
    return Math.max(10, this.W - 35.4); // EditorState.swift :: LaneGeo.trackW
  }

  get playY(): number {
    return this.H * 0.9134; // EditorState.swift :: LaneGeo.playY
  }

  px(x: number): number {
    return this.trackL + (x / 255.0) * this.trackW; // EditorState.swift :: LaneGeo.px(_:)
  }

  xOf(p: number): number {
    return ((p - this.trackL) / this.trackW) * 255.0; // EditorState.swift :: LaneGeo.xOf(_:)
  }

  py(b: number): number {
    if (this.fx) {
      return this.playY - (this.fx.pSec(b) - this.fx.pNow) * this.fxPxPerSec(this.fx); // EditorState.swift :: LaneGeo.py(_:)
    }
    return this.playY - (b - this.viewBeat) * this.ppb; // EditorState.swift :: LaneGeo.py(_:)
  }

  beatOf(y: number): number {
    return this.viewBeat + (this.playY - y) / this.ppb; // EditorState.swift :: LaneGeo.beatOf(_:)
  }

  fxPxPerSec(f: FXWarp): number {
    return this.ppb / f.spbRef; // EditorState.swift :: LaneGeo.fxPxPerSec(_:)
  }
}

interface Snapshot {
  notes: Note[];
  times: TimePoint[];
  effects: EffectPoint[];
  selectedIDs: Set<NoteID>;
  orderIDs: NoteID[];
} // EditorState.swift :: EditorState.Snapshot

const BAR_LIFT = 8; // Renderers.swift :: LaneRenderer.barLift

function hypot(dx: number, dy: number): number {
  return Math.hypot(dx, dy);
}

function pointInPolygon(p: Point2D, poly: Point2D[]): boolean {
  // EditorState+Tools.swift :: pointInPolygon(_:_:)
  let inside = false;
  let j = poly.length - 1;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y)) {
      const t = ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
      if (p.x < t) inside = !inside;
    }
    j = i;
  }
  return inside;
}

function windingContains(p: Point2D, poly: Point2D[]): boolean {
  // EditorState+Tools.swift :: windingContains(_:_:)
  let wn = 0;
  let j = poly.length - 1;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[j];
    const b = poly[i];
    const cross = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
    if (a.y <= p.y) {
      if (b.y > p.y && cross > 0) wn += 1;
    } else if (b.y <= p.y && cross < 0) {
      wn -= 1;
    }
    j = i;
  }
  return wn !== 0;
}

export class EditorState {
  static readonly speeds: readonly number[] = [1.0, 0.75, 0.5, 0.25, 0.1]; // EditorState.swift :: EditorState.speeds
  static readonly divides: readonly number[] = [2, 3, 4, 6, 8, 12, 16, 24, 32]; // EditorState.swift :: EditorState.divides
  static readonly speedMin = 0.1; // EditorState.swift :: EditorState.speedRange.lowerBound
  static readonly speedMax = 1.0; // EditorState.swift :: EditorState.speedRange.upperBound
  static readonly divideMin = 2; // EditorState.swift :: EditorState.divideRange.lowerBound
  static readonly divideMax = 1024; // EditorState.swift :: EditorState.divideRange.upperBound
  static readonly zoomCount = 17; // EditorState.swift :: EditorState.zoomCount
  static readonly playLead = 0.05; // EditorState.swift :: EditorState.playLead
  // Web版: 描画が一瞬詰まってもノーツSEの予約が間に合うよう、先読みを 0.25 → 0.5 秒に延長 (停止時は cancelScheduled で破棄される)
  static readonly keyLookahead = 0.5; // EditorState.swift :: EditorState.keyLookahead (0.25)

  chart: ChartData;
  timeMap: TimeMap;
  mcName: string;
  song: SongPCM | null;

  // Background & file info (EditorState.swift)
  bgUrl: string | null = null;
  bgData: Uint8Array | null = null;
  bgFileName = '';
  oggData: Uint8Array | null = null;
  oggFileName = '';
  private ownedBgUrl: string | null = null;
  private _bgDim = 0.7; // EditorState.swift :: EditorState.bgDim
  private _musicVolume = 1.0; // EditorState.swift :: EditorState.musicVolume
  private _noteVolume = 0.8; // EditorState.swift :: EditorState.noteVolume
  private _noteSound: NoteSoundId = DEFAULT_NOTE_SOUND; // ノーツサウンドの種類 (hitsound の4種類から選択)
  private _noteHeightScale: number = NoteHeightConstants.min; // ノーツの縦幅 (100% 〜 240%)

  // View & Control State
  private _viewBeat = 0; // EditorState.swift :: EditorState.viewBeat
  isPlaying = false; // EditorState.swift :: EditorState.isPlaying
  zoomLevel = 8; // EditorState.swift :: EditorState.zoomLevel
  fxMode = false; // EditorState.swift :: EditorState.fxMode
  compactLayout = false; // EditorState.swift :: EditorState.compactLayout

  /** タップとドラッグを切り替える移動閾値 (design px)。スマホ縮小時は指ブレ吸収のため広げる */
  get tapDragThreshold(): number {
    return this.compactLayout ? 18 : 10;
  }
  snapDen = 4; // EditorState.swift :: EditorState.snapDen
  playSpeed = 1.0; // EditorState.swift :: EditorState.playSpeed
  readonly bpmDetect = new BPMDetectState();
  get bpmDetectMode(): boolean { return this.bpmDetect.active; }
  editing = false; // EditorState.swift :: EditorState.editing
  private _tool: EditTool = 'unselected'; // EditorState.swift :: EditorState.tool

  slideDraft: SlideDraft | null = null;
  selectedIDs = new Set<NoteID>();
  orderIDs: NoteID[] = [];
  modifySlideID: NoteID | null = null;
  modifySegIndex: number | null = null;
  popup: EditPopup = 'none';
  gridLines = 32; // EditorState.swift :: EditorState.gridLines
  gridAlign = true; // EditorState.swift :: EditorState.gridAlign
  widthUnits = 64; // EditorState.swift :: EditorState.widthUnits
  lassoPoints: Point2D[] = [];
  rangeStart: Beat | null = null;
  rangeEnd: Beat | null = null;
  clip: Note[] = [];

  private _advOpen = false; // EditorState.swift :: EditorState.advOpen
  private _advPanelWidth = 196; // EditorState.swift :: EditorState.advPanelWidth
  pluginRunning = false; // EditorState.swift :: EditorState.pluginRunning
  pluginLog = ''; // EditorState.swift :: EditorState.pluginLog
  pluginDialog: PluginDialog | null = null; // EditorState.swift :: EditorState.pluginDialog
  activePluginID: string | null = null; // EditorState.swift :: EditorState.activePluginID
  pluginSprites: PluginSprite[] = []; // EditorState.swift :: EditorState.pluginSprites
  private pluginSession: PluginSession | null = null; // EditorState.swift :: EditorState.pluginSession
  private pluginSessionLoadGen = 0;
  private pluginDragStarted = false; // EditorState.swift :: EditorState.pluginDragStarted
  private activePluginHandle: RunningPluginHandle | null = null;
  private pluginDialogResolver: ((answer: string | null) => void) | null = null;
  private pluginDialogSeq = 0;
  ghost: Ghost | null = null;
  toast: string | null = null;
  saveStatus = '保存済み'; // EditorState.swift :: EditorState.saveStatus
  private sessionPersistenceEnabled = true;
  metaOpen = false; // EditorState.swift :: EditorState.metaOpen
  reviewNoticeTick = 0; // EditorState.swift :: EditorState.reviewNoticeTick
  showGridDialog = false;
  showTestDialog = false;
  testLaunch: TestPlayLaunch | null = null;
  private testLaunchSeq = 0; // EditorState.swift :: EditorState.showGridDialog
  sidePanel: SidePanel | null = null; // EditorState.swift :: EditorState.sidePanel
  uiAdjustMode = false; // EditorState.swift :: EditorState.uiAdjustMode
  onClose: (() => void) | null = null; // EditorState.swift :: EditorState.onClose
  playInfo = ''; // EditorState.swift :: EditorState.playInfo
  undoCount = 0;
  redoCount = 0;

  // Settings (kept matching Swift defaults + persisted in localStorage)
  private _holdDeselectSec = 2.0; // EditorState.swift :: EditorState.holdDeselectSec
  private _touchEffect = false; // EditorState.swift :: EditorState.touchEffect
  private _smallTextScale = 1.5; // EditorState.swift :: EditorState.smallTextScale
  private _menuScale = 1.0; // EditorState.swift :: EditorState.menuScale
  private _renderDprCap = 2.0; // Web版: 描画解像度(devicePixelRatio)の上限。iPad の Retina 画質を保ちつつ過剰描画を防ぐ
  private _stripWidth: number = UIAdjustConstants.stripWidthDefault; // EditorState.swift :: EditorState.stripWidth
  private _rightPanelWidth: number = UIAdjustConstants.panelWidthDefault; // EditorState.swift :: EditorState.rightPanelWidth
  private _clipNotesToTrack = false; // EditorState.swift :: EditorState.clipNotesToTrack
  private _sharpStretch = false; // EditorState.swift :: EditorState.sharpStretch
  private _allowUnorderedSeg = false; // EditorState.swift :: EditorState.allowUnorderedSeg
  private _gridCenterAlign = true; // EditorState.swift :: EditorState.gridCenterAlign
  private _allowNoteOverflow = false; // EditorState.swift :: EditorState.allowNoteOverflow
  private _allowSegVerticalMove = false; // EditorState.swift :: EditorState.allowSegVerticalMove
  private _addSegPromoteHead = false; // EditorSettings.swift :: EditorSettings.addSegPromoteHead
  private _snapViewToLFB = true; // EditorState.swift :: EditorState.snapViewToLFB
  private _resnapExistingNotes = false; // EditorState.swift :: EditorState.resnapExistingNotes
  private _copyKeepsRangeOffset = false; // EditorState.swift :: EditorState.copyKeepsRangeOffset
  private _clampChartRange = true;
  private _touchUndoRedo = false;
  private _showWaveform = false;
  private _waveformOpacity = 0.36;
  private _waveformContrast = 1.0;
  private _showSpectrogram = false;
  private _spectrogramMode: SpectrogramMode = 'standard';
  private _spectrogramChannel: SpectrogramChannel = 'mid';
  private _spectrogramSuppressFlutter = false;
  private _spectrogramOpacity = 0.90;
  private _spectrogramContrast = 1.0;
  private _melodyStrength = 0.70;
  private _melodyThreshold = 0.15;
  private _edgeStrength = 0.85;
  private _edgeThreshold = 0.22;
  private _showSettingNotes = false; // EditorSettings.swift :: EditorSettings.showSettingNotes
  private _pinnedSettingIDs: string[] = []; // EditorSettings.swift :: EditorSettings.pinnedSettingIDs
  readonly audioVisuals: AudioVisualCache;

  // Cached FX map
  private fxCache: EffectMap = EffectMap.none;
  private fxRevision = 0;
  private fxBuiltRevision = -1;

  // Cached totalSec / minSec
  private totalCache = 1.0; // EditorState.swift :: EditorState.totalCache
  private minSecCache = 0.0;
  private ignoredCache = 0;
  private totalDirty = true;

  // Cached SeekDensity
  private densityRatios: number[] = [];
  private densityDirty = true;
  private densityTotal = -1.0;
  private densityMin = 0.0;

  // Cached NoteIndex
  private noteIndexCache = new NoteIndex();
  private noteIndexRevision = -1;
  private memoID: NoteID = 0;
  private memoPos = -1;

  // Playback engine & wall clock fallback (EditorState.swift)
  private engineAudio: GameAudio | null = null;
  private useEngine = false;
  private startWall = 0;
  private startSec = 0;
  private rateNow = 1;
  private frameHost = 0;
  private rafId: number | null = null;
  private frameRafId: number | null = null;
  audioVisualRevision = 0;
  seekWasPlaying = false;

  // Key sound scheduling (EditorState.swift)
  private keyTimes: number[] = [];
  private keyDirty = true;
  private keyDone = -1.0;
  private lastAudioLaunchSeq = -1;

  // Drag / Move / Width / SegDrag internals
  private holdTimer: number | null = null;
  private toastTimer: number | null = null;
  private saveTimer: number | null = null;
  dragMode: LaneDragMode = 'idle';
  dragMoved = false;
  dragTouchedID: NoteID | null = null;
  dragToggleOnTap = false;
  moveTargets: { index: number; orig: Note }[] = [];
  moveAnchorBeat: Beat = Beat.zero;
  moveMinBeat: Beat = Beat.zero;
  moveLeftEdge = 0.0;
  moveRightEdge = 255.0;
  moveLastDelta: Beat = Beat.zero;
  moveLastDX = 0;

  segDragNoteID: NoteID | null = null;
  segDragIndex = 0;
  segDragOrig: Seg | null = null;
  segDragGrab = { width: 0, height: 0 };
  segDragUndoPushed = false;

  widthTargets: { index: number; orig: Note }[] = [];
  widthUndoPushed = false;
  private touchPreSelection: {
    selectedIDs: Set<NoteID>;
    modifySlideID: NoteID | null;
    modifySegIndex: number | null;
  } | null = null;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private prevRedoStack: Snapshot[] | null = null;
  private stashedSelectedIDs = new Set<NoteID>();

  // Subscribers for React UI + Canvas frames
  private uiListeners = new Set<() => void>();
  private frameListeners = new Set<() => void>();

  constructor(chart?: ChartData, mcName = 'demo.mc', song: SongPCM | null = null) {
    const initialChart = chart ?? ChartData.parse(createDemoChartJSON());
    initialChart.times.sort((a, b) => Beat.compare(a.beat, b.beat));
    this.chart = initialChart;
    this.timeMap = new TimeMap(initialChart.times);
    this.mcName = mcName;
    this.song = song;
    const d = initialChart.testInt('divide');
    if (d !== undefined && d >= EditorState.divideMin && d <= EditorState.divideMax) {
      this.snapDen = d;
    }
    this.recomputeTotal();
    this.loadPersistedSettings();
    try {
      window.localStorage.removeItem('slide_chart_editor.lastChart');
    } catch {
      // Ignore storage access errors
    }
    this.audioVisuals = new AudioVisualCache(
      () => {
        this.audioVisualRevision += 1;
        this.emitFrame();
      },
      (msg) => this.showToast(msg)
    );
    this.audioVisuals.setSong(song);
    this.audioVisuals.ensureWaveform(this._showWaveform);
    this.syncSpectrogramVisuals();
    this.prepareEngineAudio();
    this.applyVolumes();
    KeySound.shared.soundId = this._noteSound;
    KeySound.shared.prepare();
  }

  private static readStoredNumber(key: string): number | null {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return null;
      const v = Number(raw);
      return Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  }

  private static readStoredString(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private static readStoredBool(key: string): boolean | null {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      return null;
    } catch {
      return null;
    }
  }

  private static writeStoredSetting(key: string, value: number | boolean | string): void {
    try {
      window.localStorage.setItem(key, String(value));
    } catch {
      // Ignore storage quota or private-browsing failures
    }
  }

  private loadPersistedSettings(): void {
    // EditorState.swift :: EditorState.init UserDefaults restore
    const musicVol = EditorState.readStoredNumber('editor.musicVolume');
    if (musicVol !== null) this._musicVolume = Math.min(Math.max(musicVol, 0), 1);

    const noteVol = EditorState.readStoredNumber('editor.noteVolume');
    if (noteVol !== null) this._noteVolume = Math.min(Math.max(noteVol, 0), 1);

    const noteSound = normalizeNoteSoundId(EditorState.readStoredString('editor.noteSound'));
    if (noteSound) this._noteSound = noteSound;

    const noteH = EditorState.readStoredNumber('editor.noteHeightScale');
    if (noteH !== null) this._noteHeightScale = NoteHeightConstants.clamp(noteH);

    const bgDim = EditorState.readStoredNumber('editor.bgDim');
    if (bgDim !== null) this._bgDim = Math.min(Math.max(bgDim, 0), 0.95);

    const allowUnordered = EditorState.readStoredBool('editor.allowUnorderedSeg');
    if (allowUnordered !== null) {
      this._allowUnorderedSeg = allowUnordered;
    } else {
      const legacy = EditorState.readStoredBool('editor.allowNegativeSeg');
      if (legacy !== null) this._allowUnorderedSeg = legacy;
    }

    const allowSegV = EditorState.readStoredBool('editor.allowSegVerticalMove');
    if (allowSegV !== null) this._allowSegVerticalMove = allowSegV;
    const addSegPromote = EditorState.readStoredBool('editor.addSegPromoteHead');
    if (addSegPromote !== null) this._addSegPromoteHead = addSegPromote;
    const showNotes = EditorState.readStoredBool('editor.showSettingNotes');
    if (showNotes !== null) this._showSettingNotes = showNotes;
    const pinnedRaw = EditorState.readStoredString('editor.pinnedSettingIDs');
    if (pinnedRaw !== null) {
      try {
        const parsed: unknown = JSON.parse(pinnedRaw);
        if (Array.isArray(parsed)) {
          const seen = new Set<string>();
          this._pinnedSettingIDs = parsed.filter(
            (v): v is string => typeof v === 'string' && !seen.has(v) && (seen.add(v), true)
          );
        }
      } catch {
        // ignore corrupted pinned list
      }
    }

    const snapView = EditorState.readStoredBool('editor.snapViewToLFB');
    if (snapView !== null) this._snapViewToLFB = snapView;

    const gridCenter = EditorState.readStoredBool('editor.gridCenterAlign');
    if (gridCenter !== null) this._gridCenterAlign = gridCenter;

    const allowOverflow = EditorState.readStoredBool('editor.allowNoteOverflow');
    if (allowOverflow !== null) this._allowNoteOverflow = allowOverflow;

    const resnap = EditorState.readStoredBool('editor.resnapExistingNotes');
    if (resnap !== null) this._resnapExistingNotes = resnap;

    const keepRange = EditorState.readStoredBool('editor.copyKeepsRangeOffset');
    if (keepRange !== null) this._copyKeepsRangeOffset = keepRange;

    const clampRange = EditorState.readStoredBool('editor.clampChartRange');
    if (clampRange !== null) this._clampChartRange = clampRange;

    const touchUndo = EditorState.readStoredBool('editor.touchUndoRedo');
    if (touchUndo !== null) this._touchUndoRedo = touchUndo;

    const hold = EditorState.readStoredNumber('editor.holdDeselectSec');
    if (hold !== null) this._holdDeselectSec = Math.min(Math.max(hold, 1.0), 5.0);

    const smallText = EditorState.readStoredNumber('editor.smallTextScale');
    if (smallText !== null) this._smallTextScale = Math.min(Math.max(smallText, 1.0), 3.0);

    const menu = EditorState.readStoredNumber('editor.menuScale');
    if (menu !== null) this._menuScale = Math.min(Math.max(menu, 1.0), 2.0);

    const dprCap = EditorState.readStoredNumber('editor.renderDprCap');
    if (dprCap !== null) this._renderDprCap = Math.min(Math.max(dprCap, 1.0), 3.0);

    const strip = EditorState.readStoredNumber('editor.stripWidth');
    if (strip !== null) {
      this._stripWidth = Math.min(Math.max(strip, UIAdjustConstants.stripWidthDefault), UIAdjustConstants.stripWidthMax);
    }

    const panel = EditorState.readStoredNumber('editor.rightPanelWidth');
    if (panel !== null) {
      this._rightPanelWidth = Math.min(Math.max(panel, UIAdjustConstants.panelWidthDefault), UIAdjustConstants.panelWidthMax);
    } else if (typeof window !== 'undefined' && DesignScreen.isCompact(window.innerHeight)) {
      this._rightPanelWidth = UIAdjustConstants.panelWidthPhone; // UIAdjust.swift :: UIAdjust.panelWidthInitial
    }

    const adv = EditorState.readStoredNumber('editor.advPanelWidth');
    if (adv !== null) this._advPanelWidth = Math.min(Math.max(adv, 160), 520);

    const clip = EditorState.readStoredBool('editor.clipNotesToTrack');
    if (clip !== null) this._clipNotesToTrack = clip;

    const touch = EditorState.readStoredBool('editor.touchEffect');
    if (touch !== null) this._touchEffect = touch;

    const sharp = EditorState.readStoredBool('editor.sharpStretch');
    if (sharp !== null) this._sharpStretch = sharp;

    const showWf = EditorState.readStoredBool('editor.showWaveform');
    if (showWf !== null) this._showWaveform = showWf;

    const wfOp = EditorState.readStoredNumber('editor.waveformOpacity');
    if (wfOp !== null) this._waveformOpacity = Math.min(Math.max(wfOp, VISUAL_RANGES.opacity.min), VISUAL_RANGES.opacity.max);
    const wfCt = EditorState.readStoredNumber('editor.waveformContrast');
    if (wfCt !== null) this._waveformContrast = Math.min(Math.max(wfCt, VISUAL_RANGES.contrast.min), VISUAL_RANGES.contrast.max);
    const showSpec = EditorState.readStoredBool('editor.showSpectrogram');
    if (showSpec !== null) this._showSpectrogram = showSpec;
    const specMode = parseStoredSpectrogramMode(EditorState.readStoredString('editor.spectrogramMode'));
    if (specMode !== null) this._spectrogramMode = specMode;
    const specCh = parseStoredSpectrogramChannel(EditorState.readStoredString('editor.spectrogramChannel'));
    if (specCh !== null) this._spectrogramChannel = specCh;
    const specFl = EditorState.readStoredBool('editor.spectrogramSuppressFlutter');
    if (specFl !== null) this._spectrogramSuppressFlutter = specFl;
    const specOp = EditorState.readStoredNumber('editor.spectrogramOpacity');
    if (specOp !== null) this._spectrogramOpacity = Math.min(Math.max(specOp, VISUAL_RANGES.opacity.min), VISUAL_RANGES.opacity.max);
    const specCt = EditorState.readStoredNumber('editor.spectrogramContrast');
    if (specCt !== null) this._spectrogramContrast = Math.min(Math.max(specCt, VISUAL_RANGES.contrast.min), VISUAL_RANGES.contrast.max);
    const melStr = EditorState.readStoredNumber('editor.melodyStrength');
    if (melStr !== null) this._melodyStrength = Math.min(Math.max(melStr, VISUAL_RANGES.strength.min), VISUAL_RANGES.strength.max);
    const melTh = EditorState.readStoredNumber('editor.melodyThreshold');
    if (melTh !== null) this._melodyThreshold = Math.min(Math.max(melTh, VISUAL_RANGES.threshold.min), VISUAL_RANGES.threshold.max);
    const edgStr = EditorState.readStoredNumber('editor.edgeStrength');
    if (edgStr !== null) this._edgeStrength = Math.min(Math.max(edgStr, VISUAL_RANGES.strength.min), VISUAL_RANGES.strength.max);
    const edgTh = EditorState.readStoredNumber('editor.edgeThreshold');
    if (edgTh !== null) this._edgeThreshold = Math.min(Math.max(edgTh, VISUAL_RANGES.threshold.min), VISUAL_RANGES.threshold.max);
  }

  get musicVolume(): number { return this._musicVolume; }
  set musicVolume(v: number) {
    this._musicVolume = Math.min(Math.max(v, 0), 1);
    EditorState.writeStoredSetting('editor.musicVolume', this._musicVolume);
    this.applyVolumes();
    this.emitUI();
  }

  get noteVolume(): number { return this._noteVolume; }
  set noteVolume(v: number) {
    this._noteVolume = Math.min(Math.max(v, 0), 1);
    EditorState.writeStoredSetting('editor.noteVolume', this._noteVolume);
    this.applyVolumes();
    this.emitUI();
  }

  get noteSound(): NoteSoundId { return this._noteSound; }
  set noteSound(id: NoteSoundId) {
    if (!isNoteSoundId(id)) return;
    this._noteSound = id;
    EditorState.writeStoredSetting('editor.noteSound', id);
    KeySound.shared.soundId = id;
    this.emitUI();
  }

  get noteHeightScale(): number { return this._noteHeightScale; }
  set noteHeightScale(v: number) {
    this._noteHeightScale = NoteHeightConstants.clamp(v);
    EditorState.writeStoredSetting('editor.noteHeightScale', this._noteHeightScale);
    this.emitUI();
  }

  get bgDim(): number { return this._bgDim; }
  set bgDim(v: number) {
    this._bgDim = Math.min(Math.max(v, 0), 0.95);
    EditorState.writeStoredSetting('editor.bgDim', this._bgDim);
    this.emitUI();
  }

  private prepareEngineAudio(): void {
    // EditorState.swift :: EditorState.prepareEngineAudio()
    if (this.engineAudio !== null || !this.song) return;
    try {
      const g = new GameAudio(this.song);
      g.setSharpStretch(this._sharpStretch);
      g.setVolume(this._musicVolume);
      this.engineAudio = g;
      if (this.playSpeed < 0.999) {
        g.prewarmStretchWorker();
      }
    } catch {
      this.engineAudio = null;
      this.showToast('オーディオエンジンを起動できなかったので、音なしで動かします');
    }
  }

  applyVolumes(): void {
    // EditorState.swift :: EditorState.applyVolumes()
    this.engineAudio?.setVolume(this._musicVolume);
    KeySound.shared.volume = this._noteVolume;
  }

  get holdDeselectSec(): number { return this._holdDeselectSec; }
  set holdDeselectSec(v: number) {
    this._holdDeselectSec = Math.min(Math.max(v, 1.0), 5.0);
    EditorState.writeStoredSetting('editor.holdDeselectSec', this._holdDeselectSec);
    this.emitUI();
  }

  get smallTextScale(): number { return this._smallTextScale; }
  set smallTextScale(v: number) {
    this._smallTextScale = Math.min(Math.max(v, 1.0), 3.0);
    EditorState.writeStoredSetting('editor.smallTextScale', this._smallTextScale);
    this.emitUI();
  }

  get menuScale(): number { return this._menuScale; }
  set menuScale(v: number) {
    this._menuScale = Math.min(Math.max(v, 1.0), 2.0);
    EditorState.writeStoredSetting('editor.menuScale', this._menuScale);
    this.emitUI();
  }

  get renderDprCap(): number { return this._renderDprCap; }
  set renderDprCap(v: number) {
    this._renderDprCap = Math.min(Math.max(v, 1.0), 3.0);
    EditorState.writeStoredSetting('editor.renderDprCap', this._renderDprCap);
    this.emitUI();
  }

  get stripWidth(): number { return this._stripWidth; }
  set stripWidth(v: number) {
    this._stripWidth = Math.min(Math.max(v, UIAdjustConstants.stripWidthDefault), UIAdjustConstants.stripWidthMax);
    EditorState.writeStoredSetting('editor.stripWidth', this._stripWidth);
    this.emitUI();
  }

  get rightPanelWidth(): number { return this._rightPanelWidth; }
  set rightPanelWidth(v: number) {
    this._rightPanelWidth = Math.min(Math.max(v, UIAdjustConstants.panelWidthDefault), UIAdjustConstants.panelWidthMax);
    EditorState.writeStoredSetting('editor.rightPanelWidth', this._rightPanelWidth);
    this.emitUI();
  }

  get advPanelWidth(): number { return this._advPanelWidth; }
  set advPanelWidth(v: number) {
    this._advPanelWidth = Math.min(Math.max(v, 160), 520);
    EditorState.writeStoredSetting('editor.advPanelWidth', this._advPanelWidth);
    this.emitUI();
  }

  get touchEffect(): boolean { return this._touchEffect; }
  set touchEffect(v: boolean) {
    this._touchEffect = v;
    EditorState.writeStoredSetting('editor.touchEffect', v);
    this.emitUI();
  }

  get touchUndoRedo(): boolean { return this._touchUndoRedo; }
  set touchUndoRedo(v: boolean) {
    this._touchUndoRedo = v;
    EditorState.writeStoredSetting('editor.touchUndoRedo', v);
    this.emitUI();
  }

  get sharpStretch(): boolean { return this._sharpStretch; }
  set sharpStretch(v: boolean) {
    this._sharpStretch = v;
    EditorState.writeStoredSetting('editor.sharpStretch', v);
    this.engineAudio?.setSharpStretch(v);
    this.emitUI();
  }

  get clipNotesToTrack(): boolean { return this._clipNotesToTrack; }
  set clipNotesToTrack(v: boolean) {
    this._clipNotesToTrack = v;
    EditorState.writeStoredSetting('editor.clipNotesToTrack', v);
    this.emitUI();
  }

  get allowUnorderedSeg(): boolean { return this._allowUnorderedSeg; }
  set allowUnorderedSeg(v: boolean) {
    this._allowUnorderedSeg = v;
    EditorState.writeStoredSetting('editor.allowUnorderedSeg', v);
    this.emitUI();
  }

  get gridCenterAlign(): boolean { return this._gridCenterAlign; }
  set gridCenterAlign(v: boolean) {
    this._gridCenterAlign = v;
    EditorState.writeStoredSetting('editor.gridCenterAlign', v);
    this.emitUI();
  }

  get allowNoteOverflow(): boolean { return this._allowNoteOverflow; }
  set allowNoteOverflow(v: boolean) {
    this._allowNoteOverflow = v;
    EditorState.writeStoredSetting('editor.allowNoteOverflow', v);
    this.emitUI();
  }

  get allowSegVerticalMove(): boolean { return this._allowSegVerticalMove; }
  set allowSegVerticalMove(v: boolean) {
    this._allowSegVerticalMove = v;
    EditorState.writeStoredSetting('editor.allowSegVerticalMove', v);
    this.emitUI();
  }
  get addSegPromoteHead(): boolean { return this._addSegPromoteHead; }
  set addSegPromoteHead(v: boolean) {
    this._addSegPromoteHead = v;
    EditorState.writeStoredSetting('editor.addSegPromoteHead', v);
    this.emitUI();
  }
  get showSettingNotes(): boolean { return this._showSettingNotes; }
  set showSettingNotes(v: boolean) {
    this._showSettingNotes = v;
    EditorState.writeStoredSetting('editor.showSettingNotes', v);
    this.emitUI();
  }
  get pinnedSettingIDs(): readonly string[] { return this._pinnedSettingIDs; }
  isSettingPinned(id: string): boolean {
    return this._pinnedSettingIDs.includes(id);
  }
  toggleSettingPin(id: string): void {
    const idx = this._pinnedSettingIDs.indexOf(id);
    if (idx >= 0) {
      this._pinnedSettingIDs = [
        ...this._pinnedSettingIDs.slice(0, idx),
        ...this._pinnedSettingIDs.slice(idx + 1),
      ];
    } else {
      this._pinnedSettingIDs = [...this._pinnedSettingIDs, id];
    }
    EditorState.writeStoredSetting('editor.pinnedSettingIDs', JSON.stringify(this._pinnedSettingIDs));
    this.emitUI();
  }

  get snapViewToLFB(): boolean { return this._snapViewToLFB; }
  set snapViewToLFB(v: boolean) {
    this._snapViewToLFB = v;
    EditorState.writeStoredSetting('editor.snapViewToLFB', v);
    this.emitUI();
  }

  get resnapExistingNotes(): boolean { return this._resnapExistingNotes; }
  set resnapExistingNotes(v: boolean) {
    this._resnapExistingNotes = v;
    EditorState.writeStoredSetting('editor.resnapExistingNotes', v);
    this.emitUI();
  }

  get copyKeepsRangeOffset(): boolean { return this._copyKeepsRangeOffset; }
  set copyKeepsRangeOffset(v: boolean) {
    this._copyKeepsRangeOffset = v;
    EditorState.writeStoredSetting('editor.copyKeepsRangeOffset', v);
    this.emitUI();
  }

  get clampChartRange(): boolean { return this._clampChartRange; }
  set clampChartRange(v: boolean) {
    this._clampChartRange = v;
    EditorState.writeStoredSetting('editor.clampChartRange', v);
    this.recomputeTotal();
    if (this._viewBeat < this.minBeat) {
      this._viewBeat = this.minBeat;
    } else if (this._viewBeat > this.maxBeat) {
      this._viewBeat = this.maxBeat;
    }
    this.emitUI();
  }

  get showWaveform(): boolean { return this._showWaveform; }
  set showWaveform(v: boolean) {
    this._showWaveform = v;
    EditorState.writeStoredSetting('editor.showWaveform', v);
    if (v && !this.song) {
      this.showToast('音源が読み込まれていません');
    }
    this.audioVisuals.ensureWaveform(v);
    this.emitUI();
  }

  get waveformOpacity(): number { return this._waveformOpacity; }
  set waveformOpacity(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.opacity.min), VISUAL_RANGES.opacity.max);
    this._waveformOpacity = clamped;
    EditorState.writeStoredSetting('editor.waveformOpacity', clamped);
    this.emitUI();
  }
  get waveformContrast(): number { return this._waveformContrast; }
  set waveformContrast(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.contrast.min), VISUAL_RANGES.contrast.max);
    this._waveformContrast = clamped;
    EditorState.writeStoredSetting('editor.waveformContrast', clamped);
    this.emitUI();
  }
  get spectrogramOptions(): SpectrogramOptions {
    return {
      mode: this._spectrogramMode,
      channel: this._spectrogramChannel,
      suppressFlutter: this._spectrogramSuppressFlutter,
    };
  }
  get spectrogramDisplayParams(): SpectrogramDisplayParams {
    return {
      contrast: this._spectrogramContrast,
      strength: this._spectrogramMode === 'edge2D' ? this._edgeStrength : this._melodyStrength,
      threshold: this._spectrogramMode === 'edge2D' ? this._edgeThreshold : this._melodyThreshold,
    };
  }
  private syncSpectrogramVisuals(): void {
    this.audioVisuals.ensureSpectrogram(
      this._showSpectrogram,
      this.spectrogramOptions,
      this.spectrogramDisplayParams
    );
  }
  get showSpectrogram(): boolean { return this._showSpectrogram; }
  set showSpectrogram(v: boolean) {
    this._showSpectrogram = v;
    EditorState.writeStoredSetting('editor.showSpectrogram', v);
    if (v && !this.song) {
      this.showToast('音源が読み込まれていません');
    }
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get spectrogramMode(): SpectrogramMode { return this._spectrogramMode; }
  set spectrogramMode(v: SpectrogramMode) {
    if (this._spectrogramMode === v) return;
    this._spectrogramMode = v;
    EditorState.writeStoredSetting('editor.spectrogramMode', v);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get spectrogramChannel(): SpectrogramChannel { return this._spectrogramChannel; }
  set spectrogramChannel(v: SpectrogramChannel) {
    if (this._spectrogramChannel === v) return;
    this._spectrogramChannel = v;
    EditorState.writeStoredSetting('editor.spectrogramChannel', v);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get spectrogramSuppressFlutter(): boolean { return this._spectrogramSuppressFlutter; }
  set spectrogramSuppressFlutter(v: boolean) {
    if (this._spectrogramSuppressFlutter === v) return;
    this._spectrogramSuppressFlutter = v;
    EditorState.writeStoredSetting('editor.spectrogramSuppressFlutter', v);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get spectrogramOpacity(): number { return this._spectrogramOpacity; }
  set spectrogramOpacity(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.opacity.min), VISUAL_RANGES.opacity.max);
    this._spectrogramOpacity = clamped;
    EditorState.writeStoredSetting('editor.spectrogramOpacity', clamped);
    this.emitUI();
  }
  get spectrogramContrast(): number { return this._spectrogramContrast; }
  set spectrogramContrast(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.contrast.min), VISUAL_RANGES.contrast.max);
    this._spectrogramContrast = clamped;
    EditorState.writeStoredSetting('editor.spectrogramContrast', clamped);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get melodyStrength(): number { return this._melodyStrength; }
  set melodyStrength(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.strength.min), VISUAL_RANGES.strength.max);
    this._melodyStrength = clamped;
    EditorState.writeStoredSetting('editor.melodyStrength', clamped);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get melodyThreshold(): number { return this._melodyThreshold; }
  set melodyThreshold(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.threshold.min), VISUAL_RANGES.threshold.max);
    this._melodyThreshold = clamped;
    EditorState.writeStoredSetting('editor.melodyThreshold', clamped);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get edgeStrength(): number { return this._edgeStrength; }
  set edgeStrength(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.strength.min), VISUAL_RANGES.strength.max);
    this._edgeStrength = clamped;
    EditorState.writeStoredSetting('editor.edgeStrength', clamped);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }
  get edgeThreshold(): number { return this._edgeThreshold; }
  set edgeThreshold(v: number) {
    const clamped = Math.min(Math.max(v, VISUAL_RANGES.threshold.min), VISUAL_RANGES.threshold.max);
    this._edgeThreshold = clamped;
    EditorState.writeStoredSetting('editor.edgeThreshold', clamped);
    this.syncSpectrogramVisuals();
    this.emitUI();
  }

  subscribeUI(fn: () => void): () => void {
    this.uiListeners.add(fn);
    return () => this.uiListeners.delete(fn);
  }

  subscribeFrame(fn: () => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  /** Update React UI subscribers without forcing a full-screen Lane canvas repaint */
  emitUIOnly(): void {
    for (const fn of this.uiListeners) fn();
  }

  emitUI(): void {
    for (const fn of this.uiListeners) fn();
    this.emitFrame();
  }

  /** Coalesce high-frequency pointer/state frame requests to at most 1 paint per display vsync */
  emitFrame(): void {
    if (typeof requestAnimationFrame !== 'function') {
      for (const fn of this.frameListeners) fn();
      return;
    }
    if (this.frameRafId !== null) return;
    this.frameRafId = requestAnimationFrame(() => {
      this.frameRafId = null;
      for (const fn of this.frameListeners) fn();
    });
  }

  /** Flush frame listeners immediately (used inside the playback rAF tick to avoid 1-frame lag) */
  flushFrameNow(): void {
    if (this.frameRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.frameRafId);
      this.frameRafId = null;
    }
    for (const fn of this.frameListeners) fn();
  }

  get viewBeat(): number {
    return this._viewBeat;
  }

  set viewBeat(b: number) {
    this._viewBeat = b;
  }

  get advOpen(): boolean {
    return this._advOpen;
  }

  set advOpen(v: boolean) {
    if (this._advOpen === v) return;
    this._advOpen = v;
    if (!v) {
      // EditorState.swift :: Adv. を閉じたときは操作型プラグインも後始末する
      this.stopInteractivePlugin();
      if (this._tool === 'plugin') this._tool = 'unselected';
    }
  }

  get tool(): EditTool {
    return this._tool;
  }

  private flushActiveDragAndWidth(): void {
    if (this.dragMode === 'moving') this.finishMove();
    if (this.dragMode === 'segDrag') this.finishSegDrag();
    this.resetDragState();
    this.touchPreSelection = null;
    this.widthSliderEnded();
  }

  set tool(next: EditTool) {
    const prev = this._tool;
    if (next === prev) return;
    this.flushActiveDragAndWidth();
    if (prev === 'plugin' && next !== 'plugin') this.stopInteractivePlugin(); // EditorState.swift :: tool didSet
    this._tool = next;
    this.ghost = null;
    if (prev === 'slide') this.slideDraft = null; // EditorState.swift :: tool didSet
    if (next === 'remove' && this.selectedIDs.size > 0) this.selectedIDs = new Set(); // EditorState.swift :: tool didSet
    if (prev === 'selectRange') {
      this.rangeStart = null;
      this.rangeEnd = null;
    }
    if (prev === 'lasso') this.lassoPoints = [];
    const wasSlideEdit = EditorState.isSlideEditTool(prev);
    const isSlideEdit = EditorState.isSlideEditTool(next);
    if (wasSlideEdit && !isSlideEdit) this.modifySlideID = null;
    if (wasSlideEdit || isSlideEdit) this.modifySegIndex = null;
    if (isSlideEdit && this.modifySlideID === null && this.selectedIDs.size === 1) {
      const id = this.selectedIDs.values().next().value;
      if (id !== undefined) {
        const ni = this.indexOfNote(id);
        if (ni !== null && isSlideNote(this.chart.notes[ni])) {
          this.modifySlideID = id;
        }
      }
    }
    this.emitUI();
  }

  static isPlacementTool(t: EditTool): boolean {
    return t === 'note' || t === 'wipe' || t === 'slide'; // EditorState.swift :: EditTool.isPlacement
  }

  static isSlideEditTool(t: EditTool): boolean {
    return t === 'slideModify' || t === 'addSegment'; // EditorState.swift :: EditTool.isSlideEditTool
  }

  get totalSec(): number {
    if (this.totalDirty) this.computeTotal();
    return this.totalCache;
  }

  get minSec(): number {
    if (this.totalDirty) this.computeTotal();
    return this.minSecCache;
  }

  get ignoredBeatCount(): number {
    if (this.totalDirty) this.computeTotal();
    return this.ignoredCache;
  }

  // MARK: Zoom & Beat math (EditorState.swift)

  static visibleBeats(z: number): number {
    // EditorState.swift :: EditorState.visibleBeats(forLevel:)
    const zz = Math.max(0.0, Math.min(EditorState.zoomCount - 1, z));
    if (zz <= 15.0) return 16.0 * Math.pow(1.0 / 16.0, zz / 15.0);
    return Math.pow(1.0 / 32.0, zz - 15.0);
  }

  static levelForVisibleBeats(v: number): number {
    // EditorState.swift :: EditorState.level(forVisibleBeats:)
    const vb = Math.max(1.0 / 32.0, Math.min(16.0, v));
    if (vb >= 1.0) return 15.0 * (1.0 - Math.log(vb) / Math.log(16.0));
    return 15.0 + -Math.log(vb) / Math.log(32.0);
  }

  get zoomIndex(): number {
    return Math.round(this.zoomLevel); // EditorState.swift :: EditorState.zoomIndex
  }

  get visibleBeats(): number {
    return EditorState.visibleBeats(this.zoomLevel); // EditorState.swift :: EditorState.visibleBeats
  }

  get stripBeats(): number {
    return 4.6; // EditorState.swift :: EditorState.stripBeats
  }

  get stripScrollBeats(): number {
    return this.visibleBeats; // EditorState.swift :: EditorState.stripScrollBeats
  }

  get zoomLabel(): string {
    if (this.bpmDetect.active) return this.bpmDetect.zoomLabel;
    return this.zoomIndex >= 16 ? '1/32拍' : `${this.zoomIndex + 1}/16`; // EditorState.swift :: EditorState.zoomLabel
  }

  get minBeat(): number {
    if (this._clampChartRange) return 0;
    return Math.min(0, this.timeMap.beatAtSec(this.minSec));
  }

  get maxBeat(): number {
    return Math.max(1, this.timeMap.beatAtSec(this.totalSec)); // EditorState.swift :: EditorState.maxBeat
  }

  recomputeTotal(): void {
    this.totalDirty = true;
    this.densityDirty = true;
  }

  private computeTotal(): void {
    // EditorState.swift :: EditorState.computeTotal()
    this.totalDirty = false;
    const audioSec = (this.song?.duration ?? 0) + (this.chart.offsetMs ?? 0) / 1000.0;
    const limitSec = audioSec > 1 ? audioSec + 60.0 : 3.0 * 3600.0;
    const limitBeat = this.timeMap.beatAtSec(limitSec);
    let last = 0.0;
    let first = 0.0;
    let ignored = 0;
    if (this._clampChartRange) {
      for (const n of this.chart.notes) {
        const s = n.beat.value;
        if (Number.isFinite(s) && Math.abs(s) <= limitBeat) {
          if (s > last) last = s;
        } else {
          ignored += 1;
          continue;
        }
        for (const g of n.segs) {
          const b = s + g.beat.value;
          if (Number.isFinite(b) && Math.abs(b) <= limitBeat) {
            if (b > last) last = b;
          } else {
            ignored += 1;
          }
        }
      }
      this.minSecCache = 0.0;
    } else {
      for (const n of this.chart.notes) {
        const s = n.beat.value;
        if (Number.isFinite(s)) {
          if (s > last) last = s;
          if (s < first) first = s;
        }
        for (const g of n.segs) {
          const b = s + g.beat.value;
          if (Number.isFinite(b)) {
            if (b > last) last = b;
            if (b < first) first = b;
          }
        }
      }
      this.minSecCache = first < 0 ? Math.min(0, this.timeMap.secAtBeat(first) - 2.0) : 0.0;
    }
    this.ignoredCache = ignored;
    const noteSec = this.timeMap.secAtBeat(last) + 2.0; // EditorState.swift :: EditorState.computeTotal()
    this.totalCache = Math.max(audioSec, noteSec, 1.0); // EditorState.swift :: EditorState.computeTotal()
  }

  seekDensityRatios(): number[] {
    if (
      this.densityDirty ||
      this.densityTotal !== this.totalSec ||
      this.densityMin !== this.minSec ||
      this.densityRatios.length === 0
    ) {
      const counts = SeekDensity.counts(this.chart.notes, this.timeMap, this.totalSec, this.minSec);
      this.densityRatios = SeekDensity.ratios(counts, this.totalSec - this.minSec);
      this.densityTotal = this.totalSec;
      this.densityMin = this.minSec;
      this.densityDirty = false;
    }
    return this.densityRatios;
  }

  currentSec(): number {
    // EditorState.swift :: EditorState.currentSec()
    if (this.bpmDetect.active) {
      return this.isPlaying ? this.playSec(this.frameHost) : this.bpmDetect.viewSec;
    }
    if (!this.isPlaying) return this.timeMap.secAtBeat(this._viewBeat);
    return this.playSec(this.frameHost);
  }

  private playSec(host: number): number {
    // EditorState.swift :: EditorState.playSec(atHost:)
    if (this.useEngine && this.engineAudio) {
      return Math.max(this.startSec, this.engineAudio.chartTime(host));
    }
    return this.startSec + Math.max(0, host - this.startWall) * this.rateNow;
  }

  currentBeat(): number {
    // EditorState.swift :: EditorState.currentBeat()
    if (this.bpmDetect.active) return this.timeMap.beatAtSec(this.currentSec());
    return this.isPlaying ? this.timeMap.beatAtSec(this.currentSec()) : this._viewBeat;
  }

  get chartTimingRevision(): number {
    return this.fxRevision;
  }

  get fxEffectMap(): EffectMap {
    // EditorState+FX.swift :: EditorState.fxEffectMap
    if (this.fxBuiltRevision === this.fxRevision) return this.fxCache;
    const events: EffectEvent[] = [...this.chart.effects]
      .sort((a, b) => Beat.compare(a.beat, b.beat))
      .map((e) => ({
        t: this.timeMap.secAtBeat(e.beat.value),
        scroll: e.kind === 'scroll' ? e.value : null,
        jumpMs: e.kind === 'jump' ? e.value : 0,
      }));
    this.fxCache = EffectMap.make(events);
    this.fxBuiltRevision = this.fxRevision;
    return this.fxCache;
  }

  geo(width: number, height: number): LaneGeo {
    // EditorState.swift :: EditorState.geo(_:)
    if (this.bpmDetect.active) {
      const pps = height / Math.max(0.05, this.bpmDetect.visibleSec);
      return new LaneGeo(width, height, this.currentSec(), pps, null, this._noteHeightScale, true);
    }
    const ppb = height / this.visibleBeats;
    const fx = this.fxMode ? new FXWarp(this.fxEffectMap, this.timeMap, this.currentSec()) : null;
    return new LaneGeo(width, height, this.currentBeat(), ppb, fx, this._noteHeightScale, false);
  }

  timeString(sec: number): string {
    // EditorState.swift :: EditorState.timeString(_:)
    const neg = !this._clampChartRange && sec < 0;
    const s = neg ? -sec : Math.max(0, sec);
    const ms = Math.round(s * 1000);
    const min = Math.floor(ms / 60000);
    const secPart = Math.floor(ms / 1000) % 60;
    const msPart = ms % 1000;
    const sign = neg && ms > 0 ? '-' : '';
    return `${sign}${String(min).padStart(2, '0')}:${String(secPart).padStart(2, '0')}.${String(msPart).padStart(3, '0')}`;
  }

  // MARK: Playback (GameAudio sample clock + requestAnimationFrame)

  togglePlay(): void {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  play(): void {
    if (this.isPlaying) return; // EditorState.swift :: EditorState.play()
    this.flushActiveDragAndWidth();
    this.popup = 'none';
    unlockAudioContext();
    KeySound.shared.prepare();
    if (!this.engineAudio && this.song) {
      this.prepareEngineAudio();
    }
    const sec = this.bpmDetect.active ? Math.max(0, this.bpmDetect.viewSec) : Math.max(0, this.timeMap.secAtBeat(this._viewBeat));
    const offSec = this.chart.offsetMs / 1000.0;
    if (this.engineAudio) {
      this.useEngine = true;
      this.engineAudio.setSharpStretch(this._sharpStretch);
      this.engineAudio.setRate(this.playSpeed);
      this.engineAudio.begin(sec, offSec);
      this.lastAudioLaunchSeq = this.engineAudio.launchSeq;
      const stretchTag = this.playSpeed < 1.0 ? `・伸ばした音(${this.engineAudio.stretchEngine})` : '';
      this.playInfo = `再生開始の下ごしらえ ${Math.round(this.engineAudio.lastBeginMs)} ms (${this.engineAudio.lastBeginWarm ? '準備済み' : '初回準備'}${stretchTag})`;
    } else {
      this.useEngine = false;
      this.lastAudioLaunchSeq = -1;
      this.playInfo = '';
    }
    const now = performance.now() / 1000.0;
    this.startSec = sec;
    this.startWall = now + EditorState.playLead; // EditorState.swift :: EditorState.play()
    this.rateNow = this.playSpeed;
    this.keyDone = sec - 0.000001; // EditorState.swift :: play() - trigger notes right at start beat
    this.frameHost = now;
    this.isPlaying = true;
    this.emitUI();
    this.startFrameLoop();
  }

  pause(): void {
    if (!this.isPlaying) return; // EditorState.swift :: EditorState.pause()
    const stoppedSec = this.currentSec();
    // Silence BGM and scheduled SEs first before doing beat/UI bookkeeping.
    if (this.useEngine && this.engineAudio) {
      const q = this.engineAudio.queueStats();
      const wasStretched = this.engineAudio.rate < 1.0;
      this.engineAudio.halt();
      if (wasStretched) {
        if (q.min >= 0) {
          this.playInfo += ` / 先読みの残り最小 ${q.min}/${q.target}`;
        } else {
          this.playInfo += ` / 先読みが目標(${q.target})に届く前に停止`;
        }
      }
    }
    KeySound.shared.cancelScheduled();
    this.stopFrameLoop();
    const b = this.timeMap.beatAtSec(stoppedSec);
    this.isPlaying = false;
    if (this.bpmDetect.active) {
      this.bpmDetect.viewSec = this.clampedBPMDetectSec(stoppedSec);
    } else {
      this._viewBeat = Math.min(Math.max(this.minBeat, b), this.maxBeat);
    }
    this.emitUI();
  }

  /** Called when the browser tab/app moves to background (iPad app switch / lock screen). */
  handleAppBackground(): void {
    this.flushPendingSave();
    markAudioContextNeedsUnlock();
    if (this.isPlaying) {
      this.pause();
    }
    suspendSharedAudioContextNow();
  }

  /** Called when returning to the browser tab/app from background on iPad Safari. */
  handleAppForeground(): void {
    markAudioContextNeedsUnlock();
    unlockAudioContext();
    if (this._showWaveform && this.song && !this.audioVisuals.waveform) {
      this.audioVisuals.ensureWaveform(true);
    }
    if (this._showSpectrogram && this.song && !this.audioVisuals.spectrogram) {
      this.syncSpectrogramVisuals();
    }
  }

  /** Called on touchend / pointerup / click to wake an iOS-interrupted AudioContext. */
  nudgeAudioFromGesture(): void {
    if (this.engineAudio) {
      this.engineAudio.nudgeFromUserGesture();
    } else {
      unlockAudioContext();
    }
    KeySound.shared.prepare();
  }

  private rebuildKeyTimes(): void {
    // EditorState.swift :: EditorState.rebuildKeyTimes()
    const out = this.bpmDetect.active
      ? this.bpmDetectKeySoundTimes().sort((a, b) => a - b)
      : this.chart.notes.map((n) => this.timeMap.secAtBeat(n.beat.value)).sort((a, b) => a - b);
    const uniq: number[] = [];
    for (const t of out) {
      if (uniq.length > 0 && t - uniq[uniq.length - 1] < 0.001) continue; // 同時押しは1発にまとめる
      uniq.push(t);
    }
    this.keyTimes = uniq;
    this.keyDirty = false;
  }

  private scheduleKeySounds(nowHost: number): void {
    // EditorState.swift :: EditorState.scheduleKeySounds(now:)
    if (!this.isPlaying) return;
    const eng = this.useEngine ? this.engineAudio : null;
    if (eng) {
      if (eng.launchSeq !== this.lastAudioLaunchSeq) {
        this.lastAudioLaunchSeq = eng.launchSeq;
        KeySound.shared.cancelScheduled();
        const curChart = eng.chartTimeAtCtx(eng.currentAudioTime);
        this.keyDone = Math.max(eng.anchorChartSec - 0.000001, curChart);
      }
      const nowCtx = eng.currentAudioTime;
      const horizon = eng.chartTimeAtCtx(nowCtx + EditorState.keyLookahead);
      if (horizon <= this.keyDone) return;
      if (this._noteVolume <= 0.001) {
        this.keyDone = horizon;
        return;
      }
      if (this.keyDirty) this.rebuildKeyTimes();
      if (this.keyTimes.length === 0) {
        this.keyDone = horizon;
        return;
      }
      let lo = 0;
      let hi = this.keyTimes.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.keyTimes[mid] <= this.keyDone) lo = mid + 1;
        else hi = mid;
      }
      let i = lo;
      while (i < this.keyTimes.length && this.keyTimes[i] <= horizon) {
        const t = this.keyTimes[i];
        const whenCtx = eng.ctxTimeForChartTime(t);
        if (whenCtx > nowCtx - 0.08) {
          KeySound.shared.playAtCtxTime(whenCtx);
        }
        i += 1;
      }
      this.keyDone = horizon;
      return;
    }

    const horizon =
      this.startSec + (nowHost + EditorState.keyLookahead - this.startWall) * this.rateNow;
    if (horizon <= this.keyDone) return;
    if (this._noteVolume <= 0.001) {
      this.keyDone = horizon;
      return;
    }
    if (this.keyDirty) this.rebuildKeyTimes();
    if (this.keyTimes.length === 0) {
      this.keyDone = horizon;
      return;
    }
    let lo = 0;
    let hi = this.keyTimes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.keyTimes[mid] <= this.keyDone) lo = mid + 1;
      else hi = mid;
    }
    let ctxNow = 0;
    try {
      ctxNow = getSharedAudioContext().currentTime;
    } catch {
      this.keyDone = horizon;
      return;
    }
    let i = lo;
    while (i < this.keyTimes.length && this.keyTimes[i] <= horizon) {
      const t = this.keyTimes[i];
      const hostTarget = this.startWall + (t - this.startSec) / this.rateNow;
      if (hostTarget > nowHost - 0.08) {
        const whenCtx = ctxNow + (hostTarget - nowHost);
        KeySound.shared.playAtCtxTime(whenCtx);
      }
      i += 1;
    }
    this.keyDone = horizon;
  }

  private startFrameLoop(): void {
    this.stopFrameLoop();
    const tick = () => {
      if (!this.isPlaying) return;
      const now = performance.now() / 1000.0;
      this.frameHost = now;
      if (this.useEngine && this.engineAudio) {
        this.engineAudio.refreshAnchor();
      }
      this.scheduleKeySounds(now);
      this.flushFrameNow();
      if (this.currentSec() > this.totalSec + 0.5) {
        // EditorState.swift :: EditorState.onFrame(_:)
        this.pause();
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopFrameLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  setViewBeat(b: number): void {
    this._viewBeat = Math.min(Math.max(this.minBeat, b), this.maxBeat); // EditorState.swift :: EditorState.setViewBeat(_:)
    this.emitFrame();
  }

  scrollViewBeat(b: number): void {
    // EditorState.swift :: EditorState.scrollViewBeat(_:)
    if (!this.snapViewToLFB || !Number.isFinite(b)) {
      this.setViewBeat(b);
      return;
    }
    const den = Math.max(1, this.snapDen);
    const lo = this.minBeat;
    const hi = this.maxBeat;
    let s = Math.round(Math.max(lo, b) * den) / den;
    if (s < lo) s = Math.ceil(lo * den) / den;
    if (s > hi) s = Math.floor(hi * den) / den;
    this.setViewBeat(s);
  }

  seekBegin(): void {
    // EditorState.swift :: EditorState.seekBegin()
    this.seekWasPlaying = this.isPlaying;
    if (this.isPlaying) this.pause();
  }

  seek(f: number): void {
    // EditorState.swift :: EditorState.seek(fraction:)
    const lo = this.minSec;
    const sec = lo + Math.min(Math.max(0, f), 1) * (this.totalSec - lo);
    if (this.bpmDetect.active) {
      this.setBPMDetectViewSec(sec);
      return;
    }
    this.scrollViewBeat(this.timeMap.beatAtSec(sec));
  }

  seekEnd(): void {
    // EditorState.swift :: EditorState.seekEnd()
    if (this.seekWasPlaying) this.play();
    this.seekWasPlaying = false;
  }

  zoomIn(): void {
    // EditorState.swift :: EditorState.zoomIn()
    if (this.bpmDetect.active) {
      this.bpmDetect.zoomIn();
      this.emitUI();
      return;
    }
    this.zoomLevel = Math.min(EditorState.zoomCount - 1, Math.floor(this.zoomLevel) + 1);
    this.emitUI();
  }

  zoomOut(): void {
    // EditorState.swift :: EditorState.zoomOut()
    if (this.bpmDetect.active) {
      this.bpmDetect.zoomOut();
      this.emitUI();
      return;
    }
    this.zoomLevel = Math.max(0, Math.ceil(this.zoomLevel) - 1);
    this.emitUI();
  }

  pinchZoom(startVisibleBeats: number, scale: number): void {
    // EditorState.swift :: EditorState.pinchZoom(startVisibleBeats:scale:)
    if (!Number.isFinite(scale) || scale <= 0.01) return;
    if (this.bpmDetect.active) {
      this.bpmDetect.pinchZoom(startVisibleBeats, scale);
      this.emitUI();
      return;
    }
    const prevLabel = this.zoomLabel;
    this.zoomLevel = EditorState.levelForVisibleBeats(startVisibleBeats / scale);
    if (this.zoomLabel !== prevLabel) {
      this.emitUI();
    } else {
      this.emitFrame();
    }
  }

  setSpeed(v: number): void {
    // EditorState.swift :: EditorState.setSpeed(_:)
    const nv = Math.min(Math.max(v, EditorState.speedMin), EditorState.speedMax);
    const was = this.isPlaying;
    if (was) this.pause();
    this.playSpeed = nv;
    this.popup = 'none';
    this.emitUIOnly();
    if (was) {
      this.play();
    } else if (nv < 0.999) {
      const eng = this.engineAudio;
      if (eng) {
        // Yield 1 tick so the speed popup dismisses cleanly before transferring PCM to the Worker
        if (typeof setTimeout === 'function') {
          setTimeout(() => {
            if (this.engineAudio === eng && this.playSpeed < 0.999) {
              eng.prewarmStretchWorker();
            }
          }, 0);
        } else {
          eng.prewarmStretchWorker();
        }
      }
    }
  }

  setDivide(d: number): void {
    // EditorState.swift :: EditorState.setDivide(_:)
    const nd = Math.min(Math.max(Math.trunc(d), EditorState.divideMin), EditorState.divideMax);
    this.snapDen = nd;
    this.chart.setTest('divide', nd);
    this.popup = 'none';
    this.scheduleSave();
    this.emitUI();
  }

  applyDivideInput(text: string): void {
    // EditorState.swift :: EditorState.applyDivideInput(_:)
    let t = normalizeNumberInput(text).trim();
    if (t.startsWith('1/')) t = t.slice(2);
    const v = Number.parseInt(t, 10);
    if (!Number.isFinite(v) || !/^[+-]?\d+$/.test(t)) {
      this.showToast('分割は 2〜1024 の整数で入力してください');
      return;
    }
    this.setDivide(v);
    if (this.snapDen !== v) {
      this.showToast(`分割を 1/${this.snapDen} にしました (入力できるのは 1/2〜1/1024)`);
    }
  }

  get smallTextBoost(): number {
    // EditorState.swift :: EditorState.smallTextBoost
    return this.compactLayout ? this.smallTextScale : 1;
  }

  openSidePanel(panel: SidePanel): void {
    // SideWindow.swift :: EditorState.openSidePanel(_:)
    this.popup = 'none';
    this.sidePanel = panel;
    this.emitUIOnly();
  }

  closeSidePanel(): void {
    // SideWindow.swift :: EditorState.closeSidePanel()
    if (this.sidePanel === null) return;
    this.sidePanel = null;
    this.emitUIOnly();
  }

  // MARK: FX (EditorState+FX.swift)

  toggleFX(): void {
    this.setFX(!this.fxMode);
  }

  setFX(on: boolean): void {
    // EditorState+FX.swift :: EditorState.setFX(_:)
    if (this.fxMode === on) return;
    if (on) {
      if (this.editing) this.leaveEdit();
      this.popup = 'none';
      this.showToast('FX: scroll / jump を反映して表示します (見るだけ。編集するときは FX を切ってください)');
    }
    this.fxMode = on;
    this.emitUI();
  }

  setEditing(on: boolean): void {
    if (on) {
      this.popup = 'none';
      this.setFX(false); // EditorView.swift :: RightPanel.mainButtons
      this.editing = true;
      this.emitUI();
    } else {
      this.leaveEdit();
    }
  }

  leaveEdit(): void {
    // EditorState+FX.swift :: EditorState.leaveEdit()
    this.flushActiveDragAndWidth();
    this.stopPlugin();
    this.stopInteractivePlugin();
    this.advOpen = false;
    this.editing = false;
    this._tool = 'unselected';
    this.slideDraft = null;
    this.selectedIDs = new Set();
    this.stashedSelectedIDs.clear();
    this.orderIDs = [];
    this.lassoPoints = [];
    this.rangeStart = null;
    this.rangeEnd = null;
    this.modifySlideID = null;
    this.modifySegIndex = null;
    this.ghost = null;
    this.popup = 'none';
    this.emitUI();
  }

  // MARK: Undo / Redo (EditorState.swift)

  private captureSnapshot(): Snapshot {
    const base = this.chart.cloneForSnapshot();
    return {
      notes: base.notes,
      times: base.times,
      effects: base.effects,
      selectedIDs: new Set(this.selectedIDs),
      orderIDs: [...this.orderIDs],
    };
  }

  pushUndo(): void {
    // EditorState.swift :: EditorState.pushUndo()
    this.stashedSelectedIDs.clear();
    const snap = this.captureSnapshot();
    this.undoStack.push(snap);
    const undoCap = this.chart.notes.length > 5000 ? 25 : 60;
    while (this.undoStack.length > undoCap) this.undoStack.shift(); // EditorState.swift :: pushUndo cap 60 (scaled for 5k+ notes)
    this.prevRedoStack = this.redoStack;
    this.redoStack = [];
    this.undoCount = this.undoStack.length;
    this.redoCount = 0;
  }

  dropLastUndo(): void {
    // EditorState.swift :: EditorState.dropLastUndo()
    if (this.undoStack.length === 0) return;
    this.undoStack.pop();
    if (this.prevRedoStack !== null) {
      this.redoStack = this.prevRedoStack;
      this.prevRedoStack = null;
    }
    this.undoCount = this.undoStack.length;
    this.redoCount = this.redoStack.length;
  }

  private guardPluginEditing(showNotice = true): boolean {
    if (!this.pluginRunning) return false;
    if (showNotice) {
      this.showToast('プラグイン実行中は編集できません。終了または停止してから操作してください');
    }
    return true;
  }

  undo(): void {
    // EditorState.swift :: EditorState.undo()
    if (this.bpmDetect.active) {
      if (this.bpmDetect.undo()) {
        this.saveBPMDetect();
        this.keyDirty = true;
        this.emitUI();
      }
      return;
    }
    if (this.guardPluginEditing()) return;
    if (this.slideDraft !== null && this.slideDraftIndex() === null) {
      this.slideDraft = null;
      this.emitUI();
      return;
    }
    const s = this.undoStack.pop();
    if (!s) return;
    this.prevRedoStack = null;
    this.modifySegIndex = null;
    const beforeNoteIDs = new Set(this.chart.notes.map((n) => n.id));
    this.redoStack.push(this.captureSnapshot());
    this.chart.notes = s.notes;
    this.chart.times = s.times;
    this.chart.effects = s.effects;
    this.undoCount = this.undoStack.length;
    this.redoCount = this.redoStack.length;
    this.chartChanged({
      preserveInStash: true,
      snapshotSelectedIDs: s.selectedIDs,
      snapshotOrderIDs: s.orderIDs,
      beforeNoteIDs,
    });
    if (this.slideDraft !== null && this.slideDraftIndex() === null) {
      this.slideDraft = null;
      this.emitUI();
    }
  }

  redo(): void {
    // EditorState.swift :: EditorState.redo()
    if (this.bpmDetect.active) {
      if (this.bpmDetect.redo()) {
        this.saveBPMDetect();
        this.keyDirty = true;
        this.emitUI();
      }
      return;
    }
    if (this.guardPluginEditing()) return;
    const s = this.redoStack.pop();
    if (!s) return;
    this.prevRedoStack = null;
    this.modifySegIndex = null;
    const beforeNoteIDs = new Set(this.chart.notes.map((n) => n.id));
    this.undoStack.push(this.captureSnapshot());
    this.chart.notes = s.notes;
    this.chart.times = s.times;
    this.chart.effects = s.effects;
    this.undoCount = this.undoStack.length;
    this.redoCount = this.redoStack.length;
    this.chartChanged({
      preserveInStash: true,
      snapshotSelectedIDs: s.selectedIDs,
      snapshotOrderIDs: s.orderIDs,
      beforeNoteIDs,
    });
  }

  chartChanged(pruneOpts?: {
    preserveInStash?: boolean;
    snapshotSelectedIDs?: Set<NoteID>;
    snapshotOrderIDs?: NoteID[];
    beforeNoteIDs?: Set<NoteID>;
  }): void {
    // EditorState.swift :: EditorState.chartChanged()
    this.prevRedoStack = null;
    this.chart.bumpNotesRevision();
    this.fxRevision += 1;
    this.pruneSelection(pruneOpts);
    this.timeMap = new TimeMap(this.chart.times);
    this.keyDirty = true;
    this.recomputeTotal();
    this.scheduleSave();
    this.emitUI();
  }

  private pruneSelection(opts?: {
    preserveInStash?: boolean;
    snapshotSelectedIDs?: Set<NoteID>;
    snapshotOrderIDs?: NoteID[];
    beforeNoteIDs?: Set<NoteID>;
  }): void {
    // EditorState.swift :: EditorState.pruneSelection()
    const preserveInStash = opts?.preserveInStash ?? false;
    const snapshotSelectedIDs = opts?.snapshotSelectedIDs;
    const snapshotOrderIDs = opts?.snapshotOrderIDs;
    const beforeNoteIDs = opts?.beforeNoteIDs ?? new Set<NoteID>();

    if (this.modifySlideID !== null && this.indexOfNote(this.modifySlideID) === null) {
      this.modifySlideID = null;
    }
    if (this.modifySegIndex !== null) {
      const i = this.modifySlideIndex;
      if (i === null || this.modifySegIndex >= this.chart.notes[i].segs.length) {
        this.modifySegIndex = null;
      }
    }

    let existingCache: Set<NoteID> | null = null;
    const existingIDs = (): Set<NoteID> => {
      if (existingCache === null) {
        existingCache = new Set(this.chart.notes.map((n) => n.id));
      }
      return existingCache;
    };

    if (preserveInStash && this.stashedSelectedIDs.size > 0) {
      const existing = existingIDs();
      for (const id of Array.from(this.stashedSelectedIDs)) {
        if (existing.has(id)) {
          this.selectedIDs.add(id);
          this.stashedSelectedIDs.delete(id);
        }
      }
    } else if (!preserveInStash && this.stashedSelectedIDs.size > 0) {
      this.stashedSelectedIDs.clear();
    }

    if (this.selectedIDs.size > 0) {
      const alive = this.aliveSubset(this.selectedIDs);
      if (alive) {
        if (preserveInStash) {
          for (const id of this.selectedIDs) {
            if (!alive.has(id)) this.stashedSelectedIDs.add(id);
          }
        }
        this.selectedIDs = alive;
      }
    }

    if (preserveInStash && snapshotSelectedIDs && snapshotSelectedIDs.size > 0) {
      const existing = existingIDs();
      if (this.selectedIDs.size === 0) {
        const restored = new Set<NoteID>();
        for (const id of snapshotSelectedIDs) {
          if (existing.has(id)) {
            restored.add(id);
            this.stashedSelectedIDs.delete(id);
          }
        }
        if (restored.size > 0) this.selectedIDs = restored;
      } else {
        for (const id of snapshotSelectedIDs) {
          if (existing.has(id) && !beforeNoteIDs.has(id)) {
            this.selectedIDs.add(id);
            this.stashedSelectedIDs.delete(id);
          }
        }
      }
    }

    if (this.orderIDs.length > 0) {
      const alive = this.aliveSubset(new Set(this.orderIDs));
      if (alive) this.orderIDs = this.orderIDs.filter((id) => alive.has(id));
    }

    if (preserveInStash && snapshotOrderIDs && snapshotOrderIDs.length > 0) {
      const existing = existingIDs();
      const hasReappearedOrder = snapshotOrderIDs.some((id) => existing.has(id) && !beforeNoteIDs.has(id));
      if (this.orderIDs.length === 0 || hasReappearedOrder) {
        const merged: NoteID[] = [];
        const seen = new Set<NoteID>();
        for (const id of snapshotOrderIDs) {
          if (existing.has(id) && !seen.has(id)) {
            seen.add(id);
            merged.push(id);
          }
        }
        for (const id of this.orderIDs) {
          if (existing.has(id) && !seen.has(id)) {
            seen.add(id);
            merged.push(id);
          }
        }
        this.orderIDs = merged;
      }
    }
  }

  private aliveSubset(ids: Set<NoteID>): Set<NoteID> | null {
    const found = new Set<NoteID>();
    for (const n of this.chart.notes) {
      if (ids.has(n.id)) {
        found.add(n.id);
        if (found.size === ids.size) return null;
      }
    }
    return found;
  }

  // MARK: NoteIndex (EditorState.swift)

  private get currentNoteIndex(): NoteIndex {
    const rev = this.chart.notesRevision;
    if (rev !== this.noteIndexRevision) {
      this.noteIndexCache = new NoteIndex();
      this.noteIndexRevision = rev;
    }
    return this.noteIndexCache;
  }

  indexOfNote(id: NoteID): number | null {
    const ns = this.chart.notes;
    if (this.memoPos >= 0 && this.memoPos < ns.length && this.memoID === id && ns[this.memoPos].id === id) {
      return this.memoPos;
    }
    const p = this.currentNoteIndex.positionOfID(id, ns);
    if (p === undefined) return null;
    this.memoID = id;
    this.memoPos = p;
    return p;
  }

  notesOverlapping(lo: number, hi: number): number[] {
    return this.currentNoteIndex.indices(lo, hi, this.chart.notes);
  }

  visibleNoteIndices(g: LaneGeo): number[] {
    // EditorState.swift :: EditorState.visibleNoteIndices(_:)
    const ppb = g.ppb;
    if (!Number.isFinite(ppb) || ppb <= 0) {
      return this.chart.notes.map((_, i) => i);
    }
    const margin = 0.05 + 40.0 / ppb;
    const base = this.notesOverlapping(g.beatOf(g.H) - margin, g.beatOf(0) + margin);
    // Keep actively dragged notes/segments visible even before NoteIndex is rebuilt on pointer release.
    if (this.dragMode === 'moving' && this.moveTargets.length > 0) {
      const seen = new Set(base);
      const out = base.slice();
      for (const t of this.moveTargets) {
        if (t.index >= 0 && t.index < this.chart.notes.length && !seen.has(t.index)) {
          seen.add(t.index);
          out.push(t.index);
        }
      }
      return out;
    }
    if (this.dragMode === 'segDrag' && this.segDragNoteID !== null) {
      const idx = this.indexOfNote(this.segDragNoteID);
      if (idx !== null && !base.includes(idx)) {
        return [...base, idx];
      }
    }
    return base;
  }

  // MARK: Save / Toast

  reportSessionSaveError(message: string): void {
    if (!this.sessionPersistenceEnabled) return;
    this.saveStatus = '保存失敗';
    this.showToast(message, 5.0);
  }

  private handleSessionSaveResult(res: SessionSaveResult): void {
    if (!this.sessionPersistenceEnabled) return;
    if (res.ok) {
      if (this.saveTimer === null) {
        this.saveStatus = '保存済み';
        this.emitUIOnly();
      }
      return;
    }
    this.reportSessionSaveError(res.message);
  }

  private inFlightSavePayload: {
    mcText: string;
    mcName: string;
    oggFileName: string;
    bgFileName: string;
    updatedAt: number;
  } | null = null;

  private startChartSave(serialized: string, syncBackup: boolean): void {
    const payload = {
      mcText: serialized,
      mcName: this.mcName,
      oggFileName: this.oggFileName,
      bgFileName: this.bgFileName,
      updatedAt: Date.now(),
    };
    if (syncBackup) {
      EditorSessionStorage.saveChartSyncBackup(payload);
    }
    this.inFlightSavePayload = payload;
    void EditorSessionStorage.saveChart(payload).then((res) => {
      if (this.inFlightSavePayload === payload) {
        this.inFlightSavePayload = null;
      }
      this.handleSessionSaveResult(res);
    });
  }

  scheduleSave(): void {
    // EditorState.swift :: EditorState.scheduleSave()
    this.saveStatus = '未保存…';
    if (typeof window === 'undefined') return;
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      if (!this.sessionPersistenceEnabled) return;
      let serialized: string;
      try {
        serialized = this.chart.serialized();
      } catch (e) {
        this.reportSessionSaveError(`譜面の書き出しに失敗しました: ${String(e)}`);
        return;
      }
      this.startChartSave(serialized, false);
    }, 1200); // EditorState.swift :: scheduleSave deadline 1.2s
  }

  saveNow(syncBackup = false): void {
    // EditorState.swift :: EditorState.saveNow()
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.inFlightSavePayload = null;
    if (!this.sessionPersistenceEnabled) return;
    let serialized: string;
    try {
      serialized = this.chart.serialized();
    } catch (e) {
      this.reportSessionSaveError(`譜面の書き出しに失敗しました: ${String(e)}`);
      return;
    }
    this.emitUI();
    this.startChartSave(serialized, syncBackup);
  }

  flushPendingSave(): void {
    if (!this.sessionPersistenceEnabled) return;
    if (this.saveTimer !== null) {
      this.saveNow(true);
      return;
    }
    if (this.inFlightSavePayload !== null) {
      EditorSessionStorage.saveChartSyncBackup(this.inFlightSavePayload);
    }
  }

  dispose(): void {
    this.sessionPersistenceEnabled = false;
    this.stopPlugin();
    this.stopInteractivePlugin();
    if (this.isPlaying) this.pause();
    if (this.frameRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.frameRafId);
      this.frameRafId = null;
    }
    KeySound.shared.cancelScheduled();
    this.audioVisuals.dispose();
    this.engineAudio?.shutdown();
    this.engineAudio = null;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.holdTimer !== null) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    if (this.ownedBgUrl) {
      URL.revokeObjectURL(this.ownedBgUrl);
      this.ownedBgUrl = null;
    }
  }

  showToast(s: string, seconds = 2.2): void {
    // EditorState.swift :: EditorState.showToast(_:seconds:)
    this.toast = s;
    if (typeof window !== 'undefined') {
      if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => {
        this.toast = null;
        this.emitUIOnly();
      }, seconds * 1000);
    }
    this.emitUIOnly();
  }

  showPluginNotice(s: string): void {
    // EditorState.swift :: EditorState.showPluginNotice(_:)
    this.showToast(s, Math.min(6.0, 2.2 + s.length * 0.05));
  }

  // MARK: UIAdjust (UIAdjust.swift)

  // MARK: TestPlay (EditorState.swift :: openTestPlayDialog / startTestPlay)
  openTestPlayDialog(): void {
    if (this.isPlaying) this.pause();
    this.popup = 'none';
    if (this.sidePanel !== null) this.closeSidePanel();
    this.showTestDialog = true;
    this.emitUIOnly();
  }

  startTestPlay(fromBeginning: boolean): void {
    // Unlock Web Audio synchronously inside the TestStartDialog click gesture so Safari/Android
    // do not block AudioContext.resume() when TestPlayScreen mounts asynchronously.
    unlockAudioContext();
    KeySound.shared.prepare();
    this.showTestDialog = false;
    if (this.isPlaying) this.pause();
    const playable = buildPlayableSlideChart(this.chart);
    if (!playable) {
      this.showToast('BPM が設定されていないためテストプレイを開始できません');
      this.emitUI();
      return;
    }
    if (playable.slide.notes.length === 0) {
      this.showToast('ノーツが 1 つもないためテストプレイを開始できません');
      this.emitUI();
      return;
    }
    this.prepareEngineAudio();
    const firstNoteSec = (playable.slide.notes[0]?.startMs ?? 0) / 1000.0;
    const startSec = fromBeginning
      ? this.engineAudio
        ? Math.min(0, playable.offsetSec, firstNoteSec)
        : Math.min(0, firstNoteSec)
      : Math.max(0, this.timeMap.secAtBeat(this.viewBeat));
    const skipBeforeMs = fromBeginning ? null : Math.round(startSec * 1000);
    this.testLaunch = {
      id: ++this.testLaunchSeq,
      playable,
      audio: this.engineAudio,
      startSec,
      skipBeforeMs,
      bgUrl: this.bgUrl,
      bgDim: this.bgDim,
      renderDprCap: this.renderDprCap,
      touchEffect: this.touchEffect,
    };
    this.emitUI();
  }

  closeTestPlay(): void {
    this.testLaunch = null;
    this.engineAudio?.setRate(this.playSpeed);
    this.emitUI();
  }

  enterUIAdjust(): void {
    // UIAdjust.swift :: EditorState.enterUIAdjust()
    if (this.isPlaying) this.pause();
    this.popup = 'none';
    if (this.sidePanel !== null) this.closeSidePanel();
    this.uiAdjustMode = true;
    this.emitUI();
  }

  exitUIAdjust(): void {
    // UIAdjust.swift :: EditorState.exitUIAdjust()
    this.uiAdjustMode = false;
    this.emitUI();
  }

  resetUIAdjust(compact = this.compactLayout): void {
    // UIAdjust.swift :: EditorState.resetUIAdjust()
    this.stripWidth = UIAdjustConstants.stripWidthDefault;
    this.rightPanelWidth = compact
      ? UIAdjustConstants.panelWidthPhone
      : UIAdjustConstants.panelWidthDefault;
  }

  // MARK: Meta menu (EditorState+Meta.swift)

  openMetaMenu(): void {
    this.popup = 'none';
    this.metaOpen = true;
    this.emitUIOnly();
  }

  closeMetaMenu(): void {
    this.popup = 'none';
    this.metaOpen = false;
    this.emitUIOnly();
  }

  quitEditor(): void {
    // EditorState+Meta.swift :: EditorState.quitEditor()
    this.popup = 'none';
    this.stopPlugin();
    this.stopInteractivePlugin();
    this.advOpen = false;
    this.pluginDialog = null;
    if (this.isPlaying) this.pause();
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.sessionPersistenceEnabled = false;
    try {
      localStorage.removeItem('slide_chart_editor.lastChart');
    } catch {
      // Ignore storage errors
    }
    void EditorSessionStorage.clearSession();
    this.onClose?.();
  }

  metaChanged(): void {
    // EditorState.swift :: EditorState.metaChanged()
    this.recomputeTotal();
    this.scheduleSave();
    this.emitUI();
  }

  setOffset(ms: number): void {
    // EditorState.swift :: EditorState.setOffset(_:)
    if (this.isPlaying) this.pause();
    this.chart.offsetMs = ms;
    this.metaChanged();
  }

  applyBackground(bytes: Uint8Array, sourceName = ''): string | null {
    // EditorState.swift :: EditorState.applyBackground(jpeg:)
    let name = this.chart.metaString(['background']).trim();
    if (!name) name = this.bgFileName.trim();
    if (!name) name = sourceName.trim();
    name = replaceExtWithJpg(name, 'bg.jpg');

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const mime = detectImageMime(copy, name) || 'image/jpeg';
    const nextUrl = URL.createObjectURL(new Blob([copy], { type: mime }));
    if (this.ownedBgUrl) {
      URL.revokeObjectURL(this.ownedBgUrl);
    }
    this.ownedBgUrl = nextUrl;
    this.bgUrl = nextUrl;
    this.bgData = copy;
    this.bgFileName = name;
    this.chart.setMetaString(['background'], name);
    this.metaChanged();
    this.showToast(`背景を写真に入れ替えました (${name})`);
    if (this.sessionPersistenceEnabled) {
      void EditorSessionStorage.saveBackground(copy, name).then((res) => {
        if (!res.ok) this.handleSessionSaveResult(res);
      });
      this.saveNow();
    }
    return name;
  }

  setBackgroundBytes(bytes: Uint8Array | null, fileName = ''): void {
    if (this.ownedBgUrl) {
      URL.revokeObjectURL(this.ownedBgUrl);
      this.ownedBgUrl = null;
    } else if (this.bgUrl) {
      URL.revokeObjectURL(this.bgUrl);
    }
    if (bytes) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const mime = detectImageMime(copy, fileName);
      const nextUrl = URL.createObjectURL(mime ? new Blob([copy], { type: mime }) : new Blob([copy]));
      this.ownedBgUrl = nextUrl;
      this.bgUrl = nextUrl;
      this.bgData = copy;
      this.bgFileName = fileName;
    } else {
      this.bgUrl = null;
      this.bgData = null;
      this.bgFileName = '';
    }
    if (this.sessionPersistenceEnabled) {
      void EditorSessionStorage.saveBackground(this.bgData, this.bgFileName).then((res) => {
        if (!res.ok) this.handleSessionSaveResult(res);
      });
      this.saveNow();
    } else {
      this.emitUI();
    }
  }

  setAudio(song: SongPCM | null, bytes: Uint8Array | null, fileName = ''): void {
    if (this.isPlaying) this.pause();
    if (this.engineAudio) {
      this.engineAudio.shutdown();
      this.engineAudio = null;
    }
    this.song = song;
    this.audioVisuals.setSong(song);
    this.audioVisuals.ensureWaveform(this._showWaveform);
    this.syncSpectrogramVisuals();
    if (bytes) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      this.oggData = copy;
      this.oggFileName = fileName;
    } else {
      this.oggData = null;
      this.oggFileName = '';
    }
    if (song) {
      this.prepareEngineAudio();
      this.applyVolumes();
    }
    this.recomputeTotal();
    if (this._viewBeat > this.maxBeat) {
      this._viewBeat = this.maxBeat;
    } else if (this._viewBeat < this.minBeat) {
      this._viewBeat = this.minBeat;
    }
    if (this.sessionPersistenceEnabled) {
      void EditorSessionStorage.saveAudio(this.oggData, this.oggFileName).then((res) => {
        if (!res.ok) this.handleSessionSaveResult(res);
      });
      this.saveNow();
    } else {
      this.emitUI();
    }
  }

  overflowNotes(): { count: number; firstBeat: Beat | null } {
    // EditorState+Meta.swift :: EditorState.overflowNotes()
    return findOverflowNotes(this.chart.notes);
  }

  fixOverflowNotes(): void {
    // EditorState+Meta.swift :: EditorState.fixOverflowNotes()
    if (this.guardPluginEditing()) return;
    const { count } = this.overflowNotes();
    if (count === 0) {
      this.showToast('はみ出しているノーツはありません', 2.6);
      return;
    }
    this.pushUndo();
    for (const n of this.chart.notes) {
      let relMin = 0;
      let relMax = 0;
      for (const s of n.segs) {
        if (s.x < relMin) relMin = s.x;
        if (s.x > relMax) relMax = s.x;
      }
      n.x = this.laneFittedHead(n.x, n.w, relMin, relMax, null);
    }
    this.chartChanged();
    const { count: rest } = this.overflowNotes();
    if (rest === 0) {
      this.showToast(`${count} 個のノーツを枠に収めました (Undo で戻せます)`, 2.6);
    } else {
      this.showToast(
        `${count} 個を内側へ寄せました。幅が広すぎて収まりきらないものが ${rest} 個あります`,
        3.2
      );
    }
  }

  async shareMCZNow(): Promise<void> {
    try {
      const { blob, fileName } = await exportMCZBlob({
        chart: this.chart,
        mcName: this.mcName,
        audioData: this.oggData,
        audioFileName: this.oggFileName,
        bgData: this.bgData,
        bgFileName: this.bgFileName,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      this.showToast(`エクスポートしました (${fileName})`);
    } catch (e) {
      this.showToast(`エクスポートに失敗しました: ${String(e)}`);
    }
  }

  reviewChart(): void {
    // EditorState+Meta.swift :: EditorState.reviewChart()
    this.popup = 'none';
    const beat = this.firstOverlapBeat();
    if (beat) {
      if (this.isPlaying) this.pause();
      this.setViewBeat(beat.value);
      this.emitUI();
    } else {
      this.reviewNoticeTick += 1;
      this.emitUI();
    }
  }

  fixDuplicateSegBeats(): void {
    this.popup = 'none';
    if (this.guardPluginEditing()) return;
    const { updates, affectedSlides } = computeDuplicateSegBeatFixes(this.chart.notes);

    if (updates.length === 0) {
      this.reviewNoticeTick += 1;
      this.emitUI();
      return;
    }

    if (this.isPlaying) this.pause();
    this.pushUndo();
    for (const u of updates) {
      const segs = this.chart.notes[u.noteIdx].segs;
      segs[u.segIdx] = { beat: u.beat, x: segs[u.segIdx].x };
    }
    this.chartChanged();
    this.showToast(`中継点のタイミング重複を ${updates.length} 件修正しました (${affectedSlides} スライド)`);
  }

  private firstOverlapBeat(): Beat | null {
    // EditorState+Meta.swift :: EditorState.firstOverlapBeat()
    return findFirstOverlapBeat(this.chart.notes);
  }

  loadChartJSON(jsonText: string, mcName = 'chart.mc'): void {
    const parsed = ChartData.parse(jsonText);
    parsed.times.sort((a, b) => Beat.compare(a.beat, b.beat));
    this.stopPlugin();
    this.stopInteractivePlugin();
    if (this.isPlaying) this.pause();
    this.chart = parsed;
    this.noteIndexCache = new NoteIndex();
    this.noteIndexRevision = -1;
    this.fxRevision += 1;
    this.memoID = -1;
    this.memoPos = -1;
    this.keyDirty = true;
    this.mcName = mcName;
    this.timeMap = new TimeMap(parsed.times);
    const d = parsed.testInt('divide');
    if (d !== undefined && d >= EditorState.divideMin && d <= EditorState.divideMax) {
      this.snapDen = d;
    }
    this.undoStack = [];
    this.redoStack = [];
    this.prevRedoStack = null;
    this.bpmDetect.active = false;
    this.bpmDetect.loadedForChartKey = null;
    this.bpmDetect.resetTransientTools();
    this.undoCount = 0;
    this.redoCount = 0;
    this.resetDragState();
    this.moveTargets = [];
    this.segDragNoteID = null;
    this.segDragOrig = null;
    this.segDragUndoPushed = false;
    this.widthTargets = [];
    this.widthUndoPushed = false;
    this.touchPreSelection = null;
    this.selectedIDs = new Set();
    this.orderIDs = [];
    this.modifySlideID = null;
    this.modifySegIndex = null;
    this.slideDraft = null;
    this.ghost = null;
    this.rangeStart = null;
    this.rangeEnd = null;
    this.lassoPoints = [];
    this.sidePanel = null;
    this.viewBeat = 0;
    this.recomputeTotal();
    this.saveNow();
  }

  // MARK: Snap & Width Helpers (EditorState+Tools.swift)

  snapBeat(v: number): Beat {
    return Beat.nearest(this._clampChartRange ? Math.max(0, v) : v, this.snapDen); // EditorState+Tools.swift :: snapBeat(_:)
  }

  snapNote(centerX: number, wu: number): { x: number; w: number } {
    // EditorState+Tools.swift :: snapNote(centerX:widthUnits:)
    if (this.gridAlign && this.gridLines >= 1) {
      const n = this.gridLines;
      const cell = 255.0 / n;
      const cells = Math.min(n, Math.max(1, Math.round(wu / cell)));
      const w = Math.max(1, Math.round(cell * cells));
      const j = Math.max(0, Math.min(n, Math.round(centerX / cell)));
      return { x: this.laneFitted(Math.round(cell * j), w), w };
    }
    const w = Math.max(1, Math.min(255, wu));
    const cx = Math.max(0, Math.min(255, Math.round(centerX)));
    return { x: this.laneFitted(cx, w), w };
  }

  laneCenterRange(w: number): [number, number] {
    // EditorState+Tools.swift :: laneCenterRange(width:)
    const lo = Math.trunc((Math.max(1, Math.min(255, w)) + 1) / 2);
    const hi = 255 - lo;
    return lo <= hi ? [lo, hi] : [hi, lo];
  }

  laneFitted(x: number, w: number): number {
    // EditorState+Tools.swift :: laneFitted(_:width:)
    if (this.allowNoteOverflow) return x;
    const [lo, hi] = this.laneCenterRange(w);
    return Math.max(lo, Math.min(hi, x));
  }

  laneFittedHead(head: number, w: number, relMin: number, relMax: number, origHead: number | null): number {
    // EditorState+Tools.swift :: laneFittedHead(_:width:relMin:relMax:origHead:)
    const [rLo, rHi] = this.laneCenterRange(w);
    let minAbs = rLo;
    let maxAbs = rHi;
    if (origHead !== null) {
      minAbs = Math.min(minAbs, origHead + relMin);
      maxAbs = Math.max(maxAbs, origHead + relMax);
    }
    const lo = minAbs - relMin;
    const hi = maxAbs - relMax;
    return Math.max(lo, Math.min(hi, head));
  }

  private segSpan(n: Note): { min: number; max: number } {
    let lo = 0;
    let hi = 0;
    for (const s of n.segs) {
      lo = Math.min(lo, s.x);
      hi = Math.max(hi, s.x);
    }
    return { min: lo, max: hi };
  }

  gridLineX(j: number): number {
    const cell = 255.0 / Math.max(1, this.gridLines);
    return Math.round(cell * j);
  }

  nearestGridIndex(x: number): number {
    const n = Math.max(1, this.gridLines);
    const cell = 255.0 / n;
    return Math.min(n, Math.max(0, Math.round(x / cell)));
  }

  snapWidth(wu: number): number {
    // EditorState+Tools.swift :: snapWidth(_:)
    if (this.gridAlign && this.gridLines >= 1) {
      const cell = 255.0 / this.gridLines;
      const cells = Math.min(this.gridLines, Math.max(1, Math.round(wu / cell)));
      return Math.max(1, Math.round(cell * cells));
    }
    return Math.max(1, Math.min(255, wu));
  }

  // MARK: Lane Interaction (EditorState+Tools.swift)

  get laneToolActive(): boolean {
    if (this.bpmDetect.active) return this.bpmDetect.tool !== 'unselected';
    return this.editing && this._tool !== 'unselected' && !this.fxMode; // EditorState+Tools.swift :: laneToolActive
  }

  holdBegan(): void {
    // EditorState+Tools.swift :: holdBegan()
    this.holdCancel();
    if (this.bpmDetect.active) {
      if (this.bpmDetect.selectedIDs.size === 0) return;
    } else if (this.selectedIDs.size === 0) {
      return;
    }
    this.holdTimer = window.setTimeout(() => {
      this.holdTimer = null;
      this.holdFired();
    }, this.holdDeselectSec * 1000);
  }

  holdCancel(): void {
    if (this.holdTimer !== null) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  }

  private holdFired(): void {
    if (this.bpmDetect.active) {
      if (this.laneToolActive || this.bpmDetect.selectedIDs.size === 0) return;
      this.bpmDetect.selectedIDs = new Set();
      this.bpmDetect.bumpRevision();
      this.showToast('選択を解除しました');
      this.emitUI();
      return;
    }
    if (this.laneToolActive || this.selectedIDs.size === 0) return;
    this.selectedIDs = new Set();
    this.showToast('選択を解除しました');
    this.emitUI();
  }

  toggleTool(t: EditTool): void {
    this.tool = this._tool === t ? 'unselected' : t;
  }

  removeButtonTapped(): void {
    // EditorState+Tools.swift :: removeButtonTapped()
    if (this.selectedIDs.size === 0 || EditorState.isSlideEditTool(this._tool)) {
      this.toggleTool('remove');
    } else if (this.removeSelected()) {
      this.tool = 'remove';
    }
  }

  removeSelected(): boolean {
    if (this.guardPluginEditing()) return false;
    if (this.isPlaying) {
      this.showToast('再生中は編集できません。停止してから操作してください');
      return false;
    }
    const ids = this.selectedIDs;
    const before = this.chart.notes.length;
    if (!this.chart.notes.some((n) => ids.has(n.id))) {
      this.selectedIDs = new Set();
      this.emitUI();
      return true;
    }
    this.pushUndo();
    this.chart.notes = this.chart.notes.filter((n) => !ids.has(n.id));
    const removed = before - this.chart.notes.length;
    this.selectedIDs = new Set();
    this.chartChanged();
    this.showToast(`ノーツを ${removed} 個削除しました`);
    return true;
  }

  laneTouch(start: Point2D, current: Point2D, size: { width: number; height: number }, phase: LanePhase): void {
    // EditorState+Tools.swift :: laneTouch(start:current:size:phase:)
    if (this.bpmDetect.active) {
      this.bpmDetectLaneTouch(start, current, size, phase);
      return;
    }
    if (this.pluginRunning) {
      if (phase === 'ended') this.guardPluginEditing(true);
      return;
    }
    const g = this.geo(size.width, size.height);

    if (this._tool === 'plugin') {
      if (phase === 'began') this.dragMoved = false;
      if (hypot(current.x - start.x, current.y - start.y) > this.tapDragThreshold) this.dragMoved = true;
      if (this.isPlaying) {
        if (phase === 'ended') {
          this.showToast('再生中は編集できません。停止してから操作してください');
        }
        if (phase === 'ended') this.dragMoved = false;
        return;
      }
      this.pluginTouch(start, current, g, phase);
      if (phase === 'ended') this.dragMoved = false;
      return;
    }

    if (phase === 'began') {
      if (this.dragMode === 'moving') this.finishMove();
      if (this.dragMode === 'segDrag') this.finishSegDrag();
      this.resetDragState();
      this.touchPreSelection = {
        selectedIDs: new Set(this.selectedIDs),
        modifySlideID: this.modifySlideID,
        modifySegIndex: this.modifySegIndex,
      };
      if (this.isPlaying) {
        this.dragMode = 'ignore';
      } else {
        this.beginTouch(start, g);
      }
    }
    if (this.dragMode === 'idle') return;

    if (hypot(current.x - start.x, current.y - start.y) > this.tapDragThreshold) this.dragMoved = true;

    if (this.dragMode === 'pendingMove' && this.dragMoved) {
      this.beginMove();
    }

    switch (this.dragMode) {
      case 'moving':
        this.applyMove(start, current, g);
        if (phase === 'ended') this.finishMove();
        break;
      case 'pendingMove':
        if (phase === 'ended' && this.dragToggleOnTap && !this.dragMoved && this.dragTouchedID !== null) {
          const next = new Set(this.selectedIDs);
          next.delete(this.dragTouchedID);
          this.selectedIDs = next;
          this.emitUI();
        }
        break;
      case 'segDrag':
        if (this.dragMoved) this.dragSeg(current, g);
        if (phase === 'ended') this.finishSegDrag();
        break;
      case 'lasso':
        this.lassoTouch(current, g, phase === 'ended');
        break;
      case 'place':
      case 'legacy':
        this.laneDrag(start, current, size, phase === 'ended');
        break;
      case 'ignore':
        if (phase === 'ended' && this.isPlaying) {
          this.showToast('再生中は編集できません。停止してから操作してください');
        }
        break;
    }

    if (phase === 'ended') {
      this.touchPreSelection = null;
      this.resetDragState();
    }
  }

  cancelLaneTouch(): void {
    if (this.bpmDetect.active) {
      this.cancelBPMDetectTouchForPinch();
      return;
    }
    this.holdCancel();
    if (this.dragMode === 'moving' && this.moveTargets.length > 0) {
      for (const t of this.moveTargets) {
        if (t.index < this.chart.notes.length && this.chart.notes[t.index].id === t.orig.id) {
          this.chart.notes[t.index] = t.orig;
        }
      }
      this.dropLastUndo();
    } else if (this.dragMode === 'segDrag' && this.segDragNoteID !== null && this.segDragOrig !== null) {
      const ni = this.indexOfNote(this.segDragNoteID);
      if (ni !== null && this.segDragIndex < this.chart.notes[ni].segs.length) {
        this.chart.notes[ni].segs[this.segDragIndex] = this.segDragOrig;
      }
      if (this.segDragUndoPushed) this.dropLastUndo();
      this.segDragNoteID = null;
      this.segDragOrig = null;
      this.segDragUndoPushed = false;
    }
    if (this.lassoPoints.length > 0) {
      this.lassoPoints = [];
    }
    this.ghost = null;
    if (this.touchPreSelection) {
      this.selectedIDs = this.touchPreSelection.selectedIDs;
      this.modifySlideID = this.touchPreSelection.modifySlideID;
      this.modifySegIndex = this.touchPreSelection.modifySegIndex;
      this.touchPreSelection = null;
    }
    this.resetDragState();
    this.emitUI();
  }

  private resetDragState(): void {
    this.dragMode = 'idle';
    this.dragMoved = false;
    this.dragTouchedID = null;
    this.dragToggleOnTap = false;
    this.moveTargets = [];
  }

  private beginTouch(p: Point2D, g: LaneGeo): void {
    // EditorState+Tools.swift :: beginTouch(at:g:)
    switch (this._tool) {
      case 'note':
      case 'wipe':
      case 'slide':
        if (this._tool === 'slide' && this.slideDraft !== null) {
          this.dragMode = 'place';
        } else {
          const hit = this.hitNote(p, g);
          if (hit !== null) {
            const id = this.chart.notes[hit].id;
            this.dragTouchedID = id;
            if (this.selectedIDs.has(id)) {
              this.dragToggleOnTap = true;
            } else {
              const next = new Set(this.selectedIDs);
              next.add(id);
              this.selectedIDs = next;
              this.dragToggleOnTap = false;
              this.emitUI();
            }
            this.dragMode = 'pendingMove';
          } else if (this.selectedIDs.size > 0) {
            this.selectedIDs = new Set();
            this.dragMode = 'ignore';
            this.emitUI();
          } else {
            this.dragMode = 'place';
          }
        }
        break;
      case 'slideModify':
      case 'addSegment': {
        const hitSeg = this.hitSegAny(p, g);
        if (hitSeg) {
          const [i, j] = hitSeg;
          const n = this.chart.notes[i];
          const s = n.segs[j];
          if (this.modifySlideID !== n.id) this.selectModifySlide(n.id);
          this.modifySegIndex = j;
          this.segDragNoteID = n.id;
          this.segDragIndex = j;
          this.segDragOrig = { beat: s.beat, x: s.x };
          this.segDragGrab = {
            width: g.px(n.x + s.x) - p.x,
            height: g.py(n.beat.value + s.beat.value) - p.y,
          };
          this.segDragUndoPushed = false;
          this.dragMode = 'segDrag';
          this.emitFrame();
        } else {
          this.dragMode = 'legacy';
        }
        break;
      }
      case 'lasso':
        this.lassoPoints = [p];
        this.dragMode = 'lasso';
        this.emitFrame();
        break;
      case 'remove':
      case 'selectRange':
      case 'order':
        this.dragMode = 'legacy';
        break;
      default:
        this.dragMode = 'ignore';
    }
  }

  private laneDrag(start: Point2D, current: Point2D, size: { width: number; height: number }, ended: boolean): void {
    // EditorState+Tools.swift :: laneDrag(start:current:size:ended:)
    if (this.isPlaying) {
      if (ended) this.showToast('再生中は編集できません。停止してから操作してください');
      return;
    }
    const g = this.geo(size.width, size.height);
    const moved = this.dragMoved || hypot(current.x - start.x, current.y - start.y) > this.tapDragThreshold; // EditorState+Tools.swift :: laneDrag

    switch (this._tool) {
      case 'order':
        if (ended && !moved) this.orderTap(current, g);
        break;
      case 'note':
      case 'wipe': {
        if (this.ghost !== null) this.ghost = null;
        if (ended && !moved) {
          const b = this.snapBeat(g.beatOf(current.y));
          const p = this.snapNote(g.xOf(current.x), this.widthUnits);
          this.addNote({
            beat: b,
            x: p.x,
            w: p.w,
            type: this._tool === 'wipe' ? 4 : undefined,
            segs: [],
            extra: {},
            id: nextNoteID(),
          });
        }
        break;
      }
      case 'slide': {
        if (this.ghost !== null) this.ghost = null;
        if (ended && !moved) {
          const b = this.snapBeat(g.beatOf(current.y));
          const base = this.slideDraftBase();
          const from = this.slideDraftLastPoint();
          if (base && from) {
            const p = this.snapNote(g.xOf(current.x), base.w);
            if (!this.allowUnorderedSeg && b.lessThan(from.beat)) {
              this.finishSlide();
            } else {
              this.appendDraftSeg(b, p.x);
            }
          } else {
            const p = this.snapNote(g.xOf(current.x), this.widthUnits);
            this.slideDraft = { beat: b, x: p.x, w: p.w, noteID: nextNoteID() };
            this.showToast('始点を置きました。続けて seg をタップしてください (終わるときは「完」)');
            this.emitUI();
          }
        }
        break;
      }
      case 'remove':
        if (ended && !moved) {
          const i = this.hitNote(current, g);
          if (i !== null) this.removeTapped(i, current, g);
        }
        break;
      case 'selectRange':
        if (ended && !moved) {
          const b = this.snapBeat(g.beatOf(current.y));
          if (this.rangeStart === null || this.rangeEnd !== null) {
            this.rangeStart = b;
            this.rangeEnd = null;
            this.selectedIDs = new Set();
            this.showToast('始点を設定しました。終点をタップしてください');
            this.emitUI();
          } else {
            const s = this.rangeStart;
            const lo = s.lessThan(b) ? s : b;
            const hi = s.lessThan(b) ? b : s;
            this.rangeStart = lo;
            this.rangeEnd = hi;
            this.selectNotes(lo, hi);
          }
        }
        break;
      case 'slideModify':
        if (ended && !moved) this.slideModifyTap(current, g);
        break;
      case 'addSegment':
        if (ended && !moved) this.addSegmentTap(current, g);
        break;
      default:
        break;
    }
  }

  private beginMove(): void {
    // EditorState+Tools.swift :: beginMove()
    const targets: { index: number; orig: Note }[] = [];
    for (let i = 0; i < this.chart.notes.length; i++) {
      if (this.selectedIDs.has(this.chart.notes[i].id)) {
        targets.push({ index: i, orig: cloneNote(this.chart.notes[i], false) });
      }
    }
    if (targets.length === 0) {
      this.dragMode = 'ignore';
      return;
    }
    let anchor = targets[0].orig.beat;
    if (this.dragTouchedID !== null) {
      const t = targets.find((x) => x.orig.id === this.dragTouchedID);
      if (t) anchor = t.orig.beat;
    }
    let minBeat = targets[0].orig.beat;
    let left = 255.0;
    let right = 0.0;
    for (const t of targets) {
      const n = t.orig;
      if (n.beat.lessThan(minBeat)) minBeat = n.beat;
      for (const s of n.segs) {
        const sb = n.beat.add(s.beat);
        if (sb.lessThan(minBeat)) minBeat = sb;
      }
      let minX = n.x;
      let maxX = n.x;
      for (const s of n.segs) {
        const sx = n.x + s.x;
        minX = Math.min(minX, sx);
        maxX = Math.max(maxX, sx);
      }
      const half = this.allowNoteOverflow ? 0.0 : n.w / 2.0;
      left = Math.min(left, minX - half);
      right = Math.max(right, maxX + half);
    }
    this.moveTargets = targets;
    this.moveAnchorBeat = anchor;
    this.moveMinBeat = minBeat;
    this.moveLeftEdge = left;
    this.moveRightEdge = right;
    this.moveLastDelta = Beat.zero;
    this.moveLastDX = 0;
    this.pushUndo();
    this.dragMode = 'moving';
  }

  private applyMove(start: Point2D, current: Point2D, g: LaneGeo): void {
    // EditorState+Tools.swift :: applyMove(start:current:g:)
    for (const t of this.moveTargets) {
      if (t.index >= this.chart.notes.length || this.chart.notes[t.index].id !== t.orig.id) {
        this.dragMode = 'ignore';
        this.moveTargets = [];
        return;
      }
    }
    const rawBeats = (start.y - current.y) / g.ppb;
    let delta: Beat;
    if (this.resnapExistingNotes) {
      delta = this.snapBeat(this.moveAnchorBeat.value + rawBeats).sub(this.moveAnchorBeat);
    } else {
      delta = Beat.nearest(rawBeats, this.snapDen);
    }
    if (this._clampChartRange && !this.moveMinBeat.lessThan(Beat.zero) && this.moveMinBeat.add(delta).lessThan(Beat.zero)) {
      delta = Beat.zero.sub(this.moveMinBeat);
    }
    const rawX = g.xOf(current.x) - g.xOf(start.x);
    if (this.gridAlign && this.gridLines >= 1 && this.gridCenterAlign) {
      this.applyCenteredMove(rawX, delta);
      return;
    }
    let dx = this.snapDeltaX(rawX);
    const minDX = Math.min(0, Math.ceil(-this.moveLeftEdge));
    const maxDX = Math.max(0, Math.floor(255.0 - this.moveRightEdge));
    dx = Math.max(minDX, Math.min(maxDX, dx));

    if (delta.equals(this.moveLastDelta) && dx === this.moveLastDX) return;
    this.moveLastDelta = delta;
    this.moveLastDX = dx;
    for (const t of this.moveTargets) {
      this.chart.notes[t.index].beat = this.movedBeat(t.orig.beat, delta);
      this.chart.notes[t.index].x = t.orig.x + dx;
    }
    this.emitFrame();
  }

  private movedBeat(orig: Beat, delta: Beat): Beat {
    if (delta.equals(Beat.zero)) return orig;
    const b = orig.add(delta);
    if (this.resnapExistingNotes) return b;
    const g = gcdInt(b.numerator, b.d);
    return Beat.ticks(b.numerator / g, b.d / g);
  }

  private applyCenteredMove(rawX: number, delta: Beat): void {
    // EditorState+Tools.swift :: applyCenteredMove(rawX:delta:)
    this.moveLastDelta = delta;
    this.moveLastDX = 0;
    let dirty = false;
    for (const t of this.moveTargets) {
      const orig = t.orig;
      let head = this.centeredMoveX(orig.x, rawX);
      if (!this.allowNoteOverflow) {
        const span = this.segSpan(orig);
        head = this.laneFittedHead(head, orig.w, span.min, span.max, orig.x);
      } else if (orig.segs.length > 0) {
        head = this.keepSegsInLane(head, orig);
      }
      const newBeat = this.movedBeat(orig.beat, delta);
      const cur = this.chart.notes[t.index];
      if (cur.beat.equals(newBeat) && cur.x === head) continue;
      cur.beat = newBeat;
      cur.x = head;
      dirty = true;
    }
    if (dirty) this.emitFrame();
  }

  private keepSegsInLane(head: number, orig: Note): number {
    let relMin = 0;
    let relMax = 0;
    for (const s of orig.segs) {
      relMin = Math.min(relMin, s.x);
      relMax = Math.max(relMax, s.x);
    }
    const n = Math.max(1, this.gridLines);
    const minAbs = Math.min(0, orig.x + relMin);
    const maxAbs = Math.max(255, orig.x + relMax);
    const fits = (h: number) => h + relMin >= minAbs && h + relMax <= maxAbs;
    if (fits(head)) return head;
    let idx = this.nearestGridIndex(head);
    while (idx > 0 && this.gridLineX(idx) + relMax > maxAbs) idx -= 1;
    while (idx < n && this.gridLineX(idx) + relMin < minAbs) idx += 1;
    const h = this.gridLineX(idx);
    return fits(h) ? h : orig.x;
  }

  private centeredMoveX(origX: number, rawX: number): number {
    const n = Math.max(1, this.gridLines);
    const cell = 255.0 / n;
    if (Math.abs(rawX) < cell / 2) return origX;
    return this.gridLineX(this.nearestGridIndex(origX + rawX));
  }

  private snapDeltaX(raw: number): number {
    if (this.gridAlign && this.gridLines >= 1) {
      const cell = 255.0 / this.gridLines;
      return Math.round(Math.round(raw / cell) * cell);
    }
    return Math.round(raw);
  }

  private finishMove(): void {
    // EditorState+Tools.swift :: finishMove()
    let changed = !(this.moveLastDelta.equals(Beat.zero) && this.moveLastDX === 0);
    if (!changed) {
      for (const t of this.moveTargets) {
        if (t.index >= this.chart.notes.length) continue;
        const n = this.chart.notes[t.index];
        if (n.x !== t.orig.x || !n.beat.equals(t.orig.beat) || n.segs.length !== t.orig.segs.length) {
          changed = true;
          break;
        }
        for (let k = 0; k < n.segs.length; k++) {
          if (n.segs[k].x !== t.orig.segs[k].x) {
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
    }
    this.moveTargets = [];
    if (changed) {
      this.chartChanged();
    } else {
      this.dropLastUndo();
      this.emitUI();
    }
  }

  // MARK: Width Slider (EditorState+Tools.swift)

  widthSliderBegan(): void {
    if (this.bpmDetect.active) {
      this.bpmDetectWidthSliderBegan();
      return;
    }
    this.widthSliderEnded();
    if (this.selectedIDs.size === 0) return;
    if (this.guardPluginEditing()) return;
    if (this.isPlaying) {
      this.showToast('再生中は選択中のノーツの幅を変えられません。停止してから操作してください');
      return;
    }
    for (let i = 0; i < this.chart.notes.length; i++) {
      if (this.selectedIDs.has(this.chart.notes[i].id)) {
        this.widthTargets.push({ index: i, orig: cloneNote(this.chart.notes[i], false) });
      }
    }
  }

  widthSliderMoved(v: number): void {
    if (this.bpmDetect.active) {
      this.bpmDetectWidthSliderMoved(v);
      return;
    }
    this.widthUnits = v;
    if (this.widthTargets.length === 0 || this.pluginRunning) {
      this.emitUI();
      return;
    }
    for (const t of this.widthTargets) {
      if (t.index >= this.chart.notes.length || this.chart.notes[t.index].id !== t.orig.id) {
        this.widthTargets = [];
        this.widthUndoPushed = false;
        this.emitUI();
        return;
      }
    }
    if (!this.widthUndoPushed) {
      this.pushUndo();
      this.widthUndoPushed = true;
    }
    for (const t of this.widthTargets) {
      this.chart.notes[t.index] = this.resized(t.orig, v);
    }
    this.emitUI();
  }

  widthSliderEnded(): void {
    if (this.bpmDetect.active) {
      this.bpmDetectWidthSliderEnded();
      return;
    }
    if (this.widthUndoPushed) {
      let changed = false;
      for (const t of this.widthTargets) {
        if (t.index >= this.chart.notes.length) continue;
        const n = this.chart.notes[t.index];
        if (n.x !== t.orig.x || n.w !== t.orig.w) changed = true;
      }
      if (changed) this.chartChanged();
      else {
        this.dropLastUndo();
        this.emitUI();
      }
    }
    this.widthTargets = [];
    this.widthUndoPushed = false;
  }

  private resized(orig: Note, wu: number): Note {
    const n = cloneNote(orig, false);
    n.w = this.snapWidth(wu);
    if (!this.allowNoteOverflow) {
      const span = this.segSpan(orig);
      n.x = this.laneFittedHead(orig.x, n.w, span.min, span.max, null);
    }
    return n;
  }

  // MARK: Lasso (EditorState+Tools.swift)

  private lassoTouch(current: Point2D, g: LaneGeo, ended: boolean): void {
    if (!ended) {
      const last = this.lassoPoints[this.lassoPoints.length - 1];
      if (last && hypot(current.x - last.x, current.y - last.y) < 2) return; // EditorState+Tools.swift :: lassoTouch
      this.lassoPoints.push(current);
      this.emitFrame();
      return;
    }
    const poly = this.lassoPoints;
    this.lassoPoints = [];
    if (!this.dragMoved) {
      this.lassoTap(current, g);
    } else {
      this.selectInLasso(poly, g);
    }
    this.emitUI();
  }

  private lassoTap(p: Point2D, g: LaneGeo): void {
    const i = this.hitNote(p, g);
    if (i !== null) {
      const id = this.chart.notes[i].id;
      const next = new Set(this.selectedIDs);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      this.selectedIDs = next;
    } else if (this.selectedIDs.size > 0) {
      this.selectedIDs = new Set();
    }
  }

  private selectInLasso(poly: Point2D[], g: LaneGeo): void {
    if (poly.length < 3) {
      this.showToast('範囲内にノーツがありません');
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const q of poly) {
      minX = Math.min(minX, q.x);
      maxX = Math.max(maxX, q.x);
      minY = Math.min(minY, q.y);
      maxY = Math.max(maxY, q.y);
    }
    const inside = (q: Point2D) =>
      q.x >= minX && q.x <= maxX && q.y >= minY && q.y <= maxY && windingContains(q, poly);

    const ids = new Set(this.selectedIDs);
    let found = 0;
    let added = 0;
    const ppb = g.ppb;
    const candidates =
      Number.isFinite(ppb) && ppb > 0
        ? this.notesOverlapping(
            g.beatOf(maxY) - (64.0 / ppb + 0.05),
            g.beatOf(minY) + (64.0 / ppb + 0.05)
          )
        : this.chart.notes.map((_, idx) => idx);
    for (const idx of candidates) {
      const n = this.chart.notes[idx];
      const yHead =
        g.py(n.beat.value) - (isSlideNote(n) ? 0 : NoteHeightConstants.lift(isWipeNote(n), g.noteScale));
      let hit = inside({ x: g.px(n.x), y: yHead });
      if (!hit) {
        for (const s of n.segs) {
          if (inside({ x: g.px(n.x + s.x), y: g.py(n.beat.value + s.beat.value) })) {
            hit = true;
            break;
          }
        }
      }
      if (!hit) continue;
      found += 1;
      if (!ids.has(n.id)) {
        ids.add(n.id);
        added += 1;
      }
    }
    this.selectedIDs = ids;
    if (found === 0) this.showToast('範囲内にノーツがありません');
    else if (added === 0) this.showToast('範囲内のノーツはすべて選択済みです');
    else this.showToast(`${added} 個のノーツを選択に追加しました (選択中 ${ids.size} 個)`);
  }

  // MARK: Add / Hit / Remove (EditorState+Tools.swift)

  addNote(n: Note): void {
    if (this._clampChartRange && n.beat.value < 0) return;
    if (n.segs.length === 0) {
      const v = n.beat.value;
      const isTap = !isWipeNote(n);
      const nLeft = n.x - n.w / 2;
      const nRight = n.x + n.w / 2;
      for (const i of this.notesOverlapping(v - 1e-9, v + 1e-9)) {
        const e = this.chart.notes[i];
        if (!e.beat.equals(n.beat) || e.segs.length !== 0) continue;
        if (isTap) {
          if (!isWipeNote(e)) {
            const eLeft = e.x - e.w / 2;
            const eRight = e.x + e.w / 2;
            if (nLeft < eRight && eLeft < nRight) return;
          }
        } else if (e.x === n.x && e.w === n.w && e.type === n.type) {
          return;
        }
      }
    }
    this.pushUndo();
    this.chart.notes.push(n);
    this.chartChanged();
  }

  private tapCandidateIndices(p: Point2D, g: LaneGeo, extraPx = 0): number[] | null {
    const ppb = g.ppb;
    if (!Number.isFinite(ppb) || ppb <= 0) return null;
    const b = g.beatOf(p.y);
    const compactExtra = this.compactLayout ? 16.0 : 0;
    const m = (32.0 + BAR_LIFT + compactExtra + (g.noteScale - 1) * 20.0 + extraPx) / ppb;
    return this.notesOverlapping(b - m, b + m);
  }

  hitNote(p: Point2D, g: LaneGeo): number | null {
    // EditorState+Tools.swift :: hitNote(at:g:)
    const ppb = g.ppb;
    if (!Number.isFinite(ppb) || ppb <= 0) {
      for (let i = this.chart.notes.length - 1; i >= 0; i--) {
        if (this.noteHit(this.chart.notes[i], p, g)) return i;
      }
      return null;
    }
    const b = g.beatOf(p.y);
    // EditorState+Tools.swift :: hitNote margin 32.0 + barLift (縦幅を伸ばした分 + スマホ拡大分だけ広げる)
    const compactExtra = this.compactLayout ? 16.0 : 0;
    const m = (32.0 + BAR_LIFT + compactExtra + (g.noteScale - 1) * 20.0) / ppb;
    const list = this.notesOverlapping(b - m, b + m);
    for (let k = list.length - 1; k >= 0; k--) {
      const i = list[k];
      if (this.noteHit(this.chart.notes[i], p, g)) return i;
    }
    return null;
  }

  noteHit(n: Note, p: Point2D, g: LaneGeo): boolean {
    // EditorState+Tools.swift :: noteHit(_:at:g:)
    const y0 = g.py(n.beat.value);
    const cx = g.px(n.x);
    const minHitW = 8; // EditorState+Tools.swift :: minHitW
    const hw = (Math.max(n.w, minHitW) / 255.0) * g.trackW * 0.5;
    const slide = isSlideNote(n);
    const compact = this.compactLayout;
    // タップ / ワイプだけ、見た目と同じ倍率で当たり判定の縦幅を広げる (スライドは従来どおり)
    const yBar = slide ? y0 : y0 - NoteHeightConstants.lift(isWipeNote(n), g.noteScale);
    const baseTolY = slide ? NoteHeightConstants.hitHalfH : NoteHeightConstants.hitHalf(g.noteScale);
    const tolY = compact ? baseTolY * 1.5 : baseTolY;
    const tolX = compact ? 12 : 6; // EditorState+Tools.swift :: hit tolerance 14 / +6
    if (Math.abs(p.y - yBar) <= tolY && Math.abs(p.x - cx) <= hw + tolX) return true;
    if (isSlideNote(n)) {
      const pts: Point2D[] = [{ x: cx, y: y0 }];
      for (const s of n.segs) {
        pts.push({ x: g.px(n.x + s.x), y: g.py(n.beat.value + s.beat.value) });
      }
      const ribbonHW = compact ? hw + 6 : hw;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k];
        const b = pts[k + 1];
        if (Math.abs(a.y - b.y) < 1e-3) {
          const minX = Math.min(a.x, b.x) - ribbonHW;
          const maxX = Math.max(a.x, b.x) + ribbonHW;
          if (p.x >= minX && p.x <= maxX && Math.abs(p.y - a.y) <= tolY) return true;
          continue;
        }
        const poly = [
          { x: a.x - ribbonHW, y: a.y },
          { x: a.x + ribbonHW, y: a.y },
          { x: b.x + ribbonHW, y: b.y },
          { x: b.x - ribbonHW, y: b.y },
        ];
        if (pointInPolygon(p, poly)) return true;
      }
      const dotR = compact ? 24 : 16; // EditorState+Tools.swift :: seg dot radius 16
      for (const q of pts) {
        if (hypot(q.x - p.x, q.y - p.y) < dotR) return true;
      }
    }
    return false;
  }

  removeTapped(i: number, p: Point2D, g: LaneGeo): void {
    // EditorState+Tools.swift :: removeTapped(note:at:g:)
    if (i >= this.chart.notes.length) return;
    const n = this.chart.notes[i];
    if (!isSlideNote(n)) {
      this.pushUndo();
      this.chart.notes.splice(i, 1);
      this.chartChanged();
      return;
    }
    const hw = (n.w / 255.0) * g.trackW * 0.5;
    const pts: Point2D[] = [{ x: g.px(n.x), y: g.py(n.beat.value) }];
    for (const s of n.segs) {
      pts.push({ x: g.px(n.x + s.x), y: g.py(n.beat.value + s.beat.value) });
    }
    let bestK = 0;
    let bestScore = Infinity;
    for (let k = 0; k < pts.length; k++) {
      const dx = Math.max(0, Math.abs(pts[k].x - p.x) - hw);
      const dy = pts[k].y - p.y;
      const score = hypot(dx, dy) + 0.001 * hypot(pts[k].x - p.x, dy);
      if (score < bestScore) {
        bestScore = score;
        bestK = k;
      }
    }
    if (bestK <= 1) {
      this.pushUndo();
      this.chart.notes.splice(i, 1);
      this.chartChanged();
      return;
    }
    const removed = n.segs.length - (bestK - 1);
    this.pushUndo();
    this.chart.notes[i].segs.splice(bestK - 1);
    this.chartChanged();
    this.showToast(`seg #${bestK} 以降 (${removed} 個) を削除しました`);
  }

  // MARK: Selection / Copy / Paste / Flip / Convert (EditorState+Tools.swift)

  private selectedIndices(): number[] {
    if (this.selectedIDs.size === 0) return [];
    const out: number[] = [];
    for (let i = 0; i < this.chart.notes.length; i++) {
      if (this.selectedIDs.has(this.chart.notes[i].id)) out.push(i);
    }
    return out;
  }

  selectNotes(lo: Beat, hi: Beat): void {
    const ids = new Set<NoteID>();
    for (const i of this.notesOverlapping(lo.value - 1e-9, hi.value + 1e-9)) {
      const n = this.chart.notes[i];
      if (!n.beat.lessThan(lo) && !n.beat.greaterThan(hi)) ids.add(n.id);
    }
    this.selectedIDs = ids;
    this.showToast(ids.size === 0 ? '範囲内にノーツがありません' : `${ids.size} 個のノーツを選択しました`);
    this.emitUI();
  }

  beginSelectRange(): void {
    this.editing = true;
    this.tool = 'selectRange';
    this.rangeStart = null;
    this.rangeEnd = null;
    this.showToast('範囲の始点の拍をタップしてください');
    this.emitUI();
  }

  copySelection(): void {
    const idx = this.selectedIndices();
    if (idx.length === 0) {
      this.showToast('コピーするノーツが選択されていません');
      return;
    }
    let base = this.chart.notes[idx[0]].beat;
    for (const i of idx) {
      if (this.chart.notes[i].beat.lessThan(base)) base = this.chart.notes[i].beat;
    }
    let keptRangeOffset = false;
    if (this.copyKeepsRangeOffset && this.rangeStart !== null && this.rangeEnd !== null && !base.lessThan(this.rangeStart)) {
      keptRangeOffset = !base.equals(this.rangeStart);
      base = this.rangeStart;
    }
    const list: Note[] = [];
    for (const i of idx) {
      const m = cloneNote(this.chart.notes[i], false);
      m.beat = m.beat.sub(base);
      list.push(m);
    }
    this.clip = list;
    this.showToast(
      keptRangeOffset
        ? `${list.length} 個のノーツをコピーしました (範囲の始点からのズレも保存)`
        : `${list.length} 個のノーツをコピーしました`
    );
  }

  paste(): void {
    if (this.guardPluginEditing()) return;
    if (this.clip.length === 0) {
      this.showToast('コピーされたノーツがありません');
      return;
    }
    const base = this.snapBeat(this.currentBeat());
    this.pushUndo();
    const pasted = new Set<NoteID>();
    for (const n of this.clip) {
      const m = cloneNote(n, true);
      m.beat = base.add(n.beat);
      pasted.add(m.id);
      this.chart.notes.push(m);
    }
    this.selectedIDs = pasted;
    this.chartChanged();
    this.showToast(`${this.clip.length} 個を貼り付けました`);
  }

  private isOnGridLine(x: number): boolean {
    return this.gridLineX(this.nearestGridIndex(x)) === x;
  }

  private flippedX(x: number, onGrid: boolean): number {
    if (onGrid) return this.gridLineX(this.gridLines - this.nearestGridIndex(x));
    return 255 - x;
  }

  flipHorizontal(): void {
    // EditorState+Tools.swift :: flipHorizontal()
    if (this.guardPluginEditing()) return;
    const targets = this.selectedIndices();
    if (targets.length === 0) {
      this.showToast('ノーツが選択されていません。反転するノーツを選択してください');
      return;
    }
    let onGrid = this.gridAlign && this.gridLines >= 1;
    if (onGrid) {
      outer: for (const i of targets) {
        const n = this.chart.notes[i];
        if (!this.isOnGridLine(n.x)) {
          onGrid = false;
          break outer;
        }
        for (const s of n.segs) {
          if (!this.isOnGridLine(n.x + s.x)) {
            onGrid = false;
            break outer;
          }
        }
      }
    }
    this.pushUndo();
    for (const i of targets) {
      const headX = this.chart.notes[i].x;
      const newHead = this.flippedX(headX, onGrid);
      for (const seg of this.chart.notes[i].segs) {
        const absX = headX + seg.x;
        seg.x = this.flippedX(absX, onGrid) - newHead;
      }
      this.chart.notes[i].x = newHead;
    }
    this.chartChanged();
  }

  slideToWipe(): void {
    // EditorState+Tools.swift :: slideToWipe()
    if (this.guardPluginEditing()) return;
    const r = this.selectedIndices();
    if (r.length === 0) {
      this.showToast('先にノーツを選択してください (Time range で範囲選択もできます)');
      return;
    }
    const slides = r.filter((i) => isSlideNote(this.chart.notes[i]));
    if (slides.length === 0) {
      this.showToast('選択中のノーツにスライドがありません');
      return;
    }
    this.pushUndo();
    const created: Note[] = [];
    for (const i of slides) {
      const n = this.chart.notes[i];
      created.push({ beat: n.beat, x: n.x, w: n.w, type: 4, segs: [], extra: {}, id: nextNoteID() });
      for (const s of n.segs) {
        created.push({
          beat: n.beat.add(s.beat),
          x: Math.max(0, Math.min(255, n.x + s.x)),
          w: n.w,
          type: 4,
          segs: [],
          extra: {},
          id: nextNoteID(),
        });
      }
    }
    for (const i of [...slides].sort((a, b) => b - a)) this.chart.notes.splice(i, 1);
    this.chart.notes.push(...created);
    for (const n of created) this.selectedIDs.add(n.id);
    this.chartChanged();
    this.showToast(`${slides.length} 個のスライドをWipeに変換しました`);
  }

  wipeToSlide(): void {
    // EditorState+Tools.swift :: wipeToSlide()
    if (this.guardPluginEditing()) return;
    const r = this.selectedIndices();
    if (r.length === 0) {
      this.showToast('先にノーツを選択してください (Time range で範囲選択もできます)');
      return;
    }
    const wipes = r.filter((i) => isWipeNote(this.chart.notes[i]) && !isSlideNote(this.chart.notes[i]));
    if (wipes.length < 2) {
      this.showToast('選択中のWipeが2個以上必要です');
      return;
    }
    const sorted = [...wipes].sort((a, b) => Beat.compare(this.chart.notes[a].beat, this.chart.notes[b].beat));
    const first = this.chart.notes[sorted[0]];
    const segs: Seg[] = [];
    for (let k = 1; k < sorted.length; k++) {
      const n = this.chart.notes[sorted[k]];
      segs.push({ beat: n.beat.sub(first.beat), x: n.x - first.x });
    }
    this.pushUndo();
    const slide: Note = { beat: first.beat, x: first.x, w: first.w, type: undefined, segs, extra: {}, id: nextNoteID() };
    for (const i of [...wipes].sort((a, b) => b - a)) this.chart.notes.splice(i, 1);
    this.chart.notes.push(slide);
    this.selectedIDs.add(slide.id);
    this.chartChanged();
    this.showToast(`Wipe ${wipes.length} 個を1本のスライドにしました`);
  }

  // MARK: Slide Draft (EditorState+Tools.swift)

  private slideDraftIndex(): number | null {
    if (!this.slideDraft) return null;
    return this.indexOfNote(this.slideDraft.noteID);
  }

  slideDraftBase(): { beat: Beat; x: number; w: number } | null {
    if (!this.slideDraft) return null;
    const i = this.slideDraftIndex();
    if (i !== null) {
      const n = this.chart.notes[i];
      return { beat: n.beat, x: n.x, w: n.w };
    }
    return { beat: this.slideDraft.beat, x: this.slideDraft.x, w: this.slideDraft.w };
  }

  slideDraftLastPoint(): { beat: Beat; x: number } | null {
    const base = this.slideDraftBase();
    if (!base) return null;
    const i = this.slideDraftIndex();
    if (i !== null) {
      const segs = this.chart.notes[i].segs;
      if (segs.length > 0) {
        const last = segs[segs.length - 1];
        return { beat: base.beat.add(last.beat), x: base.x + last.x };
      }
    }
    return { beat: base.beat, x: base.x };
  }

  private appendDraftSeg(b: Beat, x: number): void {
    const d = this.slideDraft;
    const base = this.slideDraftBase();
    const last = this.slideDraftLastPoint();
    if (!d || !base || !last) return;
    if (b.equals(last.beat) && x === last.x) {
      this.showToast('直前の点と同じ位置です');
      return;
    }
    const seg: Seg = { beat: b.sub(base.beat), x: x - base.x };
    this.pushUndo();
    const i = this.slideDraftIndex();
    if (i !== null) {
      this.chart.notes[i].segs.push(seg);
    } else {
      this.chart.notes.push({
        beat: base.beat,
        x: base.x,
        w: base.w,
        type: undefined,
        segs: [seg],
        extra: {},
        id: d.noteID,
      });
    }
    this.chartChanged();
  }

  finishSlide(): void {
    if (!this.slideDraft) return;
    const i = this.slideDraftIndex();
    const count = i !== null ? this.chart.notes[i].segs.length : 0;
    this.slideDraft = null;
    this.ghost = null;
    this.emitUI();
    if (count === 0) this.showToast('seg が無いので、始点を取り消しました');
    else this.showToast(`スライドを作成しました (seg ${count} 個)`);
  }

  // MARK: Slide modify (EditorState+Tools.swift)

  get modifySlideIndex(): number | null {
    return this.modifySlideID !== null ? this.indexOfNote(this.modifySlideID) : null;
  }

  selectModifySlide(id: NoteID): void {
    this.modifySlideID = id;
    this.modifySegIndex = null;
    this.selectedIDs = new Set([id]);
    this.emitUI();
  }

  deselectModifySlide(): void {
    if (this.modifySlideID !== null) {
      const next = new Set(this.selectedIDs);
      next.delete(this.modifySlideID);
      this.selectedIDs = next;
    }
    this.modifySlideID = null;
    this.modifySegIndex = null;
    this.emitUI();
  }

  private slideModifyTap(p: Point2D, g: LaneGeo): void {
    const curIdx = this.modifySlideIndex;
    if (curIdx !== null && isSlideNote(this.chart.notes[curIdx]) && this.noteHit(this.chart.notes[curIdx], p, g)) {
      this.deselectModifySlide();
      return;
    }
    const list = this.tapCandidateIndices(p, g);
    const count = list ? list.length : this.chart.notes.length;
    for (let k = count - 1; k >= 0; k--) {
      const i = list ? list[k] : k;
      const n = this.chart.notes[i];
      if (isSlideNote(n) && n.id !== this.modifySlideID && this.noteHit(n, p, g)) {
        this.selectModifySlide(n.id);
        return;
      }
    }
    if (curIdx !== null && isSlideNote(this.chart.notes[curIdx])) {
      this.addSegAt(curIdx, p, g);
    }
  }

  private addSegAt(i: number, p: Point2D, g: LaneGeo): void {
    const n = this.chart.notes[i];
    const b = this.snapBeat(g.beatOf(p.y));
    const lastSeg = n.segs[n.segs.length - 1];
    const lastBeat = lastSeg ? n.beat.add(lastSeg.beat) : n.beat;
    if (!this.allowUnorderedSeg && b.lessThan(lastBeat)) {
      this.deselectModifySlide();
      return;
    }
    const q = this.snapNote(g.xOf(p.x), n.w);
    let same = b.equals(n.beat) && q.x === n.x;
    for (const s of n.segs) {
      if (n.beat.add(s.beat).equals(b) && n.x + s.x === q.x) same = true;
    }
    if (same) {
      this.showToast('その位置には、すでに点があります');
      return;
    }
    this.pushUndo();
    this.chart.notes[i].segs.push({ beat: b.sub(n.beat), x: q.x - n.x });
    this.chartChanged();
    this.showToast(`seg #${this.chart.notes[i].segs.length} を追加しました`);
  }

  // MARK: - Add segment (選択中スライドの始点〜終点の間へ中継点挿入 + Slide modify 同等の点移動)
  private slideTailBeat(n: Note): Beat {
    let maxBeat = n.beat;
    for (const s of n.segs) {
      const sb = n.beat.add(s.beat);
      if (sb.greaterThan(maxBeat)) maxBeat = sb;
    }
    return maxBeat;
  }

  private hitOtherSlide(p: Point2D, g: LaneGeo, excludeID: NoteID | null): NoteID | null {
    const list = this.tapCandidateIndices(p, g);
    const count = list ? list.length : this.chart.notes.length;
    for (let k = count - 1; k >= 0; k--) {
      const i = list ? list[k] : k;
      const n = this.chart.notes[i];
      if (isSlideNote(n) && n.id !== excludeID && this.noteHit(n, p, g)) {
        return n.id;
      }
    }
    return null;
  }

  private addSegmentTap(p: Point2D, g: LaneGeo): void {
    const curIdx = this.modifySlideIndex;
    if (curIdx !== null && isSlideNote(this.chart.notes[curIdx])) {
      const n = this.chart.notes[curIdx];
      const b = this.snapBeat(g.beatOf(p.y));
      const headBeat = n.beat;
      const tailBeat = this.slideTailBeat(n);

      // 終点以降 (終点と同拍を含む) に別スライドがあれば選択を移す (延長は Slide modify の役割)
      if (!b.lessThan(tailBeat)) {
        const otherID = this.hitOtherSlide(p, g, n.id);
        if (otherID !== null) {
          this.selectModifySlide(otherID);
          return;
        }
        if (b.greaterThan(tailBeat)) {
          this.deselectModifySlide();
          return;
        }
      }

      // 始点より前: 別スライドなら選択を移す。空きなら addSegPromoteHead がオンのときだけ始点繰り上げ、オフなら選択解除
      if (b.lessThan(headBeat)) {
        const otherID = this.hitOtherSlide(p, g, n.id);
        if (otherID !== null) {
          this.selectModifySlide(otherID);
          return;
        }
        if (!this.addSegPromoteHead) {
          this.deselectModifySlide();
          return;
        }
      }

      const q = this.snapNote(g.xOf(p.x), n.w);
      this.insertSegAt(curIdx, b, q.x);
      return;
    }
    const hitID = this.hitOtherSlide(p, g, null);
    if (hitID !== null) {
      this.selectModifySlide(hitID);
    }
  }

  insertSegAt(i: number, b: Beat, x: number): boolean {
    if (i < 0 || i >= this.chart.notes.length) return false;
    const n = this.chart.notes[i];
    if (!isSlideNote(n)) return false;
    let same = b.equals(n.beat) && x === n.x;
    if (!same) {
      for (const s of n.segs) {
        if (n.beat.add(s.beat).equals(b) && n.x + s.x === x) {
          same = true;
          break;
        }
      }
    }
    if (same) {
      this.showToast('その位置には、すでに点があります');
      return false;
    }
    const tailBeat = this.slideTailBeat(n);
    if (b.greaterThan(tailBeat)) {
      return false;
    }
    if (b.lessThan(n.beat)) {
      if (this.addSegPromoteHead) {
        const deltaBeat = n.beat.sub(b);
        const deltaX = n.x - x;
        const newSegs = [
          { beat: deltaBeat, x: deltaX },
          ...n.segs.map((s) => ({ beat: s.beat.add(deltaBeat), x: s.x + deltaX })),
        ];
        this.pushUndo();
        this.chart.notes[i].beat = b;
        this.chart.notes[i].x = x;
        this.chart.notes[i].segs = newSegs;
        this.chartChanged();
        this.showToast(`始点を繰り上げました (seg ${newSegs.length} 個)`);
        return true;
      }
      this.showToast('始点より前には追加できません (SETTING で変更可)');
      return false;
    }
    let idx = n.segs.findIndex((s) => b.lessThan(n.beat.add(s.beat)));
    if (idx === -1) idx = n.segs.length;
    this.pushUndo();
    this.chart.notes[i].segs.splice(idx, 0, { beat: b.sub(n.beat), x: x - n.x });
    this.chartChanged();
    this.showToast(`中継点を追加しました (seg #${idx + 1} / 計 ${this.chart.notes[i].segs.length} 個)`);
    return true;
  }

  private hitSegAny(p: Point2D, g: LaneGeo): [number, number] | null {
    const reach = this.compactLayout ? 38 : 26; // EditorState+Tools.swift :: hitSegAny reach 26pt
    let best: [number, number] | null = null;
    let bestScore = Infinity;
    const list = this.tapCandidateIndices(p, g, reach);
    const count = list ? list.length : this.chart.notes.length;
    for (let k = count - 1; k >= 0; k--) {
      const i = list ? list[k] : k;
      const n = this.chart.notes[i];
      if (!isSlideNote(n)) continue;
      const bonus = n.id === this.modifySlideID ? 3 : 0; // EditorState+Tools.swift :: hitSegAny bonus 3
      for (let j = 0; j < n.segs.length; j++) {
        const s = n.segs[j];
        const qy = g.py(n.beat.value + s.beat.value);
        if (Math.abs(qy - p.y) > reach) continue;
        const qx = g.px(n.x + s.x);
        const d = hypot(qx - p.x, qy - p.y);
        if (d >= reach) continue;
        const score = d - bonus;
        if (score < bestScore) {
          bestScore = score;
          best = [i, j];
        }
      }
    }
    return best;
  }

  private dragSeg(current: Point2D, g: LaneGeo): void {
    const id = this.segDragNoteID;
    const i = id !== null ? this.indexOfNote(id) : null;
    if (i === null || this.segDragIndex >= this.chart.notes[i].segs.length) {
      this.dragMode = 'ignore';
      return;
    }
    const n = this.chart.notes[i];
    const cur = n.segs[this.segDragIndex];
    let segBeat = this.segDragOrig ? this.segDragOrig.beat : cur.beat;
    if (this.allowSegVerticalMove) {
      let b = this.snapBeat(g.beatOf(current.y + this.segDragGrab.height));
      if (!this.allowUnorderedSeg) {
        const myBeat = n.beat.add(cur.beat);
        const j = this.segDragIndex;
        const prevBeat = j === 0 ? n.beat : n.beat.add(n.segs[j - 1].beat);
        if (!prevBeat.greaterThan(myBeat) && b.lessThan(prevBeat)) b = prevBeat;
        if (j + 1 < n.segs.length) {
          const nextBeat = n.beat.add(n.segs[j + 1].beat);
          if (!nextBeat.lessThan(myBeat) && b.greaterThan(nextBeat)) b = nextBeat;
        }
      }
      segBeat = b.sub(n.beat);
    }
    const q = this.snapNote(g.xOf(current.x + this.segDragGrab.width), n.w);
    const newSeg: Seg = { beat: segBeat, x: q.x - n.x };
    if (newSeg.beat.equals(cur.beat) && newSeg.x === cur.x) return;
    if (!this.segDragUndoPushed) {
      this.pushUndo();
      this.segDragUndoPushed = true;
    }
    this.chart.notes[i].segs[this.segDragIndex] = newSeg;
    this.emitFrame();
  }

  private finishSegDrag(): void {
    this.modifySegIndex = null;
    const pushed = this.segDragUndoPushed;
    const orig = this.segDragOrig;
    const id = this.segDragNoteID;
    this.segDragNoteID = null;
    this.segDragOrig = null;
    this.segDragUndoPushed = false;
    if (!pushed) {
      this.emitFrame();
      return;
    }
    if (id !== null && orig) {
      const i = this.indexOfNote(id);
      if (i !== null && this.segDragIndex < this.chart.notes[i].segs.length) {
        const s = this.chart.notes[i].segs[this.segDragIndex];
        if (s.beat.equals(orig.beat) && s.x === orig.x) {
          this.dropLastUndo();
          this.emitUI();
          return;
        }
      }
    }
    this.chartChanged();
  }

  // MARK: Lua Plugins (EditorState+Plugins.swift)

  runPlugin(item: PluginItem): void {
    // EditorState+Plugins.swift :: EditorState.runPlugin(_:)
    if (this.pluginRunning) return;
    if (item.isInteractive) {
      this.toggleInteractivePlugin(item);
      return;
    }
    if (!item.isRunnable) {
      this.showToast('このプラグインは実行できません');
      return;
    }
    // 別の実行型プラグインを動かすときも、操作型プラグインの後始末をしてから実行する
    this.stopInteractivePlugin();
    if (this._tool === 'plugin') this._tool = 'unselected';
    if (this.isPlaying) this.pause();
    this.popup = 'none';
    this.pluginRunning = true;
    this.pluginLog = '';
    this.emitUI();

    const title = item.title;
    const chartAtStart = this.chart;
    const snapshot = this.buildPluginSnapshot();
    const handle = LuaEngine.run({
      source: item.source,
      fileName: item.fileName,
      pluginName: title,
      snapshot,
      onLog: (chunk) => {
        if (this.activePluginHandle !== handle) return;
        this.pluginLog += chunk;
        this.emitUI();
      },
      onNotice: (text) => {
        if (this.activePluginHandle !== handle) return;
        this.showPluginNotice(text);
      },
      onPrompt: (prompt) => this.openPluginPromptDialog(handle, title, prompt),
    });
    this.activePluginHandle = handle;

    void handle.promise.then((outcome) => {
      const isCurrent = this.activePluginHandle === handle;
      if (isCurrent) {
        this.activePluginHandle = null;
        this.pluginRunning = false;
      } else {
        return;
      }

      if (this.chart !== chartAtStart) {
        this.emitUI();
        return;
      }

      let log = outcome.log;
      const unsupported = outcome.unsupported;
      const notified = outcome.notified;

      switch (outcome.result.status) {
        case 'ok':
          if (outcome.patch) {
            this.applyWorkerPatch(outcome.patch);
          }
          if (unsupported.length === 0) {
            if (!notified) this.showToast(`「${title}」を実行しました`);
          } else {
            const names = unsupported.join(', ');
            if (log.length > 0 && !log.endsWith('\n')) log += '\n';
            log += `[未対応] まだ対応していない関数が呼ばれたので、何もせずに通過しました: ${names}\n`;
            if (!notified) {
              this.showPluginNotice(`「${title}」を実行しました (未対応の関数を通過: ${names})`);
            }
          }
          break;
        case 'aborted':
          log = this.pluginLog;
          this.showToast(`「${title}」を中断しました`);
          break;
        case 'failed':
          this.resolvePluginDialog(null);
          this.pluginDialog = {
            id: ++this.pluginDialogSeq,
            kind: 'message',
            title: `${title} — エラー`,
            message: outcome.result.message,
          };
          break;
      }

      this.pluginLog = log;
      this.emitUI();
    });
  }

  private openPluginPromptDialog(
    handle: RunningPluginHandle,
    pluginTitle: string,
    prompt: PluginPromptRequest
  ): Promise<string | null> {
    if (this.activePluginHandle !== handle) {
      return Promise.resolve(null);
    }
    this.resolvePluginDialog(null);

    return new Promise((resolve) => {
      const id = ++this.pluginDialogSeq;
      this.pluginDialogResolver = resolve;

      switch (prompt.kind) {
        case 'input':
          this.pluginDialog = {
            id,
            kind: 'input',
            title: pluginTitle,
            message: prompt.message,
            defaultText: prompt.defaultText,
          };
          break;
        case 'choice':
          this.pluginDialog = {
            id,
            kind: 'choice',
            title: pluginTitle,
            message: prompt.message,
            options: prompt.options,
          };
          break;
        case 'filePick':
          this.pluginDialog = {
            id,
            kind: 'filePick',
            title: pluginTitle,
            message: prompt.message,
            fromPhotos: prompt.fromPhotos,
          };
          break;
        case 'imagePreview': {
          const vb = this.visibleBeats;
          const aspect = Number.isFinite(vb) && vb > 0 ? 820.0 / vb / 837.6 : 0.85;
          this.pluginDialog = {
            id,
            kind: 'imagePreview',
            title: pluginTitle,
            message: prompt.message,
            imageBytes: base64ToBytes(prompt.imageBase64),
            imageParams: {
              length: prompt.length,
              ticks: prompt.ticks,
              threshold: prompt.threshold,
              invert: prompt.invert,
              beatAspect: aspect,
            },
          };
          break;
        }
        case 'decodeImage':
          this.pluginDialogResolver = null;
          resolve(null);
          return;
      }
      this.emitUI();
    });
  }

  showPluginMessage(title: string, message: string): void {
    this.resolvePluginDialog(null);
    this.pluginDialog = {
      id: ++this.pluginDialogSeq,
      kind: 'message',
      title,
      message,
    };
    this.emitUI();
  }

  stopPlugin(): void {
    // EditorState+Plugins.swift :: EditorState.stopPlugin()
    if (this.activePluginHandle) {
      const h = this.activePluginHandle;
      h.stop();
    }
    this.resolvePluginDialog(null);
  }

  resolvePluginDialog(answer: string | null = null): void {
    // EditorState+Plugins.swift :: EditorState.resolvePluginDialog(_:)
    const res = this.pluginDialogResolver;
    this.pluginDialogResolver = null;
    if (this.pluginDialog) {
      this.pluginDialog = null;
      this.emitUI();
    }
    res?.(answer);
  }

  clearPluginLog(): void {
    this.pluginLog = '';
    this.emitUI();
  }

  private buildPluginSnapshot(): PluginSnapshot {
    const rawMeta = this.chart.root.meta;
    const meta =
      typeof rawMeta === 'object' && rawMeta !== null && !Array.isArray(rawMeta)
        ? (structuredClone(rawMeta) as Record<string, unknown>)
        : {};
    return {
      notes: this.chart.notes.map((n) => ({
        id: n.id,
        beat: [n.beat.m, n.beat.n, n.beat.d],
        x: n.x,
        w: n.w,
        type: n.type,
        segs: n.segs.map((s) => ({
          beat: [s.beat.m, s.beat.n, s.beat.d],
          x: s.x,
        })),
        extra: structuredClone(n.extra),
      })),
      times: this.chart.times.map((t) => ({
        beat: [t.beat.m, t.beat.n, t.beat.d],
        bpm: t.bpm,
      })),
      effects: this.chart.effects.map((e) => ({
        beat: [e.beat.m, e.beat.n, e.beat.d],
        kind: e.kind,
        value: e.value,
        extra: structuredClone(e.extra),
      })),
      selectedIDs: [...this.selectedIDs],
      orderIDs: [...this.orderIDs],
      currentSec: this.currentSec(),
      currentBeat: this.currentBeat(),
      divide: this.snapDen,
      widthUnits: this.widthUnits,
      gridLines: this.gridLines,
      meta,
    };
  }

  private applyWorkerPatch(patch: WorkerPatch): void {
    const idRemap = new Map<number, number>();
    const mapId = (id: number): NoteID => {
      if (id >= 0) return id;
      let mapped = idRemap.get(id);
      if (mapped === undefined) {
        mapped = nextNoteID();
        idRemap.set(id, mapped);
      }
      return mapped;
    };

    if (patch.dirty && patch.notes && patch.times && patch.effects) {
      // 1回の実行 = Undo 1回分 (PluginBridge.swift :: touch / EditorState+Plugins.swift)
      this.pushUndo();
      this.chart.notes = patch.notes.map((n) => ({
        id: mapId(n.id),
        beat: new Beat(n.beat[0], n.beat[1], n.beat[2]),
        x: n.x,
        w: n.w,
        type: n.type,
        segs: n.segs.map((s) => ({
          beat: new Beat(s.beat[0], s.beat[1], s.beat[2]),
          x: s.x,
        })),
        extra: n.extra,
      }));
      this.chart.times = patch.times.map((t) => ({
        beat: new Beat(t.beat[0], t.beat[1], t.beat[2]),
        bpm: t.bpm,
      }));
      this.chart.effects = patch.effects.map((e) => ({
        beat: new Beat(e.beat[0], e.beat[1], e.beat[2]),
        kind: e.kind,
        value: e.value,
        extra: e.extra,
      }));
    }

    if (patch.selectedChanged || patch.dirty) {
      this.selectedIDs = new Set(patch.selectedIDs.map(mapId));
    }
    if (patch.orderChanged || patch.dirty) {
      this.orderIDs = patch.orderIDs.map(mapId);
    }
    if (patch.gridChanged) {
      this.gridLines = patch.gridLines;
    }
    if (patch.seekToBeat) {
      const sb = new Beat(patch.seekToBeat[0], patch.seekToBeat[1], patch.seekToBeat[2]);
      this.setViewBeat(sb.value);
    }
    if (patch.dirty) {
      this.chartChanged();
    } else if (patch.selectedChanged || patch.orderChanged || patch.gridChanged) {
      this.emitUI();
    }
  }

  // MARK: Order tap (EditorState+Plugins.swift)

  orderTap(p: Point2D, g: LaneGeo): void {
    // EditorState+Plugins.swift :: orderTap(at:g:)
    let hitAny = false;
    const list = this.tapCandidateIndices(p, g);
    const count = list ? list.length : this.chart.notes.length;
    for (let k = count - 1; k >= 0; k--) {
      const i = list ? list[k] : k;
      const n = this.chart.notes[i];
      if (!isSlideNote(n) || !this.noteHit(n, p, g)) continue;
      hitAny = true;
      if (this.orderIDs.includes(n.id)) continue;
      this.orderIDs = [...this.orderIDs, n.id];
      this.showToast(this.orderIDs.length === 1 ? '1 番目を選択 (本体)' : `${this.orderIDs.length} 番目を追加`);
      this.emitUI();
      return;
    }
    if (hitAny) {
      this.showToast('このスライドは選択済みです');
    } else if (this.orderIDs.length > 0) {
      this.orderIDs = [];
      this.showToast('順番に選択をリセットしました');
      this.emitUI();
    }
  }

  // MARK: Interactive Plugins (EditorState+Plugins.swift :: PluginType 2)

  toggleInteractivePlugin(item: PluginItem): void {
    // EditorState+Plugins.swift :: EditorState.toggleInteractivePlugin(_:)
    if (this.pluginRunning) return;
    if (!item.isRunnable) {
      this.showToast('このプラグインは実行できません');
      return;
    }
    if (this.activePluginID === item.id) {
      this.stopInteractivePlugin();
      if (this._tool === 'plugin') this._tool = 'unselected';
      this.emitUI();
      return;
    }
    this.stopInteractivePlugin();
    if (this.isPlaying) this.pause();
    this.popup = 'none';
    this.pluginSprites = [];
    const loadGen = ++this.pluginSessionLoadGen;
    this.activePluginID = item.id;
    this.tool = 'plugin';
    this.emitUI();
    void import('../plugins/PluginSession')
      .then(({ PluginSession }) => {
        if (loadGen !== this.pluginSessionLoadGen || this.activePluginID !== item.id) return;
        const session = new PluginSession(item, this);
        this.pluginSession = session;
        if (!session.start()) {
          this.stopInteractivePlugin();
          if (this._tool === 'plugin') this._tool = 'unselected';
        }
        this.emitUI();
      })
      .catch((err) => {
        if (loadGen !== this.pluginSessionLoadGen) return;
        this.stopInteractivePlugin();
        if (this._tool === 'plugin') this._tool = 'unselected';
        this.showToast(
          `プラグインの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`
        );
      });
  }

  stopInteractivePlugin(): void {
    // EditorState+Plugins.swift :: EditorState.stopInteractivePlugin()
    this.pluginSessionLoadGen += 1;
    const s = this.pluginSession;
    if (!s) {
      this.activePluginID = null;
      this.pluginSprites = [];
      this.pluginDragStarted = false;
      return;
    }
    this.pluginSession = null;
    this.activePluginID = null;
    s.stop();
    this.pluginSprites = [];
    this.pluginDragStarted = false;
    this.emitUI();
  }

  pluginTouch(start: Point2D, current: Point2D, g: LaneGeo, phase: LanePhase): void {
    // EditorState+Plugins.swift :: EditorState.pluginTouch(start:current:g:phase:)
    const session = this.pluginSession;
    if (!session) return;
    if (phase === 'began') this.pluginDragStarted = false;
    if (!this.pluginDragStarted && this.dragMoved) {
      this.pluginDragStarted = true;
      session.setClick(start, g, this); // OnDragStart は指を置いた位置
      session.bridge.beginGesture();
      session.call('OnDragStart');
    }
    if (this.pluginDragStarted) {
      session.setClick(current, g, this);
      session.call('OnDragMove');
    }
    if (phase === 'ended') {
      if (this.pluginDragStarted) {
        session.call('OnDragEnd');
      } else {
        session.setClick(current, g, this);
        session.bridge.beginGesture();
        session.call('OnClick');
      }
      this.pluginDragStarted = false;
    }
  }

  // MARK: BPM (EditorState+Tools.swift :: addOrReplaceBPM / removeBPM)

  addOrReplaceBPM(beat: Beat, bpm: number): void {
    // EditorState+Tools.swift :: EditorState.addOrReplaceBPM(beat:bpm:)
    if (this.guardPluginEditing()) return;
    if (this._clampChartRange && beat.value < 0) return;
    const v = Math.max(10, Math.min(3000, bpm)); // EditorState+Tools.swift :: addOrReplaceBPM (10...3000)
    this.pushUndo();
    const idx = this.chart.times.findIndex((t) => t.beat.equals(beat));
    if (idx >= 0) {
      this.chart.times[idx].bpm = v;
    } else {
      this.chart.times.push({ beat, bpm: v });
    }
    this.chart.times.sort((a, b) => Beat.compare(a.beat, b.beat));
    this.chartChanged();
  }

  removeBPM(idx: number): void {
    // EditorState+Tools.swift :: EditorState.removeBPM(at:)
    if (this.guardPluginEditing()) return;
    if (!(idx > 0 && idx < this.chart.times.length)) {
      this.showToast('先頭のBPMは削除できません');
      return;
    }
    this.pushUndo();
    this.chart.times.splice(idx, 1);
    this.chartChanged();
  }

  // MARK: Effect (scroll / jump) (EditorState+Tools.swift :: addOrReplaceEffect / removeEffect)

  addOrReplaceEffect(beat: Beat, kind: EffectKind, value: number): void {
    // EditorState+Tools.swift :: EditorState.addOrReplaceEffect(beat:kind:value:)
    if (this.guardPluginEditing()) return;
    if (!Number.isFinite(value)) return;
    this.pushUndo();
    const idx = this.chart.effects.findIndex((e) => e.beat.equals(beat) && e.kind === kind);
    if (idx >= 0) {
      this.chart.effects[idx].value = value;
    } else {
      this.chart.effects.push({ beat, kind, value, extra: {} });
    }
    this.chart.effects.sort((a, b) => Beat.compare(a.beat, b.beat));
    this.chartChanged();
  }

  removeEffect(idx: number): void {
    // EditorState+Tools.swift :: EditorState.removeEffect(at:)
    if (this.guardPluginEditing()) return;
    if (!(idx >= 0 && idx < this.chart.effects.length)) return;
    this.pushUndo();
    this.chart.effects.splice(idx, 1);
    this.chartChanged();
  }

  // MARK: BPM Detection Mode (EditorState+BPMDetect.swift + Web Bug Fixes & UX Upgrades)

  bpmDetectChartKey(): string {
    return `${this.mcName}::${this.chart.soundFile}`;
  }

  enterBPMDetectMode(): void {
    if (this.isPlaying) this.pause();
    this.popup = 'none';
    this.metaOpen = false;
    this.closeSidePanel();
    if (this.editing) this.leaveEdit();
    this.setFX(false);

    this.loadBPMDetectIfNeeded();
    this.bpmDetect.viewSec = Math.max(0.0, this.currentSec());
    this.bpmDetect.tool = 'note';
    this.bpmDetect.resetTransientTools();
    this.bpmDetect.active = true;
    this.keyDirty = true;
    this.emitUI();
  }

  leaveBPMDetectMode(): void {
    if (!this.bpmDetect.active) return;
    if (this.isPlaying) this.pause();
    this.popup = 'none';
    this.closeSidePanel();
    this.lassoPoints = [];
    this.bpmDetect.resetTransientTools();
    this.saveBPMDetect();
    const sec = this.bpmDetect.viewSec;
    this.bpmDetect.active = false;
    this.setViewBeat(this.timeMap.beatAtSec(Math.max(0.0, sec)));
    this.keyDirty = true;
    this.emitUI();
  }

  loadBPMDetectIfNeeded(storage?: Pick<Storage, 'getItem'> | null): void {
    const key = this.bpmDetectChartKey();
    if (this.bpmDetect.loadedForChartKey === key) return;
    this.bpmDetect.loadedForChartKey = key;
    this.bpmDetect.clearHistory();
    const saved = BPMDetectPersistence.load(key, storage);
    if (saved) {
      this.bpmDetect.anchor = reduceBeat(new Beat(saved.anchor.m, saved.anchor.n, saved.anchor.d));
      this.bpmDetect.markers = saved.markers;
      this.bpmDetect.previewClick = saved.previewClick;
      this.bpmDetect.snapFirstMarker = saved.snapFirstMarker;
      this.bpmDetect.selectedIDs = new Set();
    } else {
      this.bpmDetect.anchor = Beat.zero;
      this.bpmDetect.markers = [];
      this.bpmDetect.previewClick = false;
      this.bpmDetect.snapFirstMarker = false;
      this.bpmDetect.selectedIDs = new Set();
    }
    this.bpmDetect.bumpRevision();
  }

  saveBPMDetect(storage?: Pick<Storage, 'setItem'> | null): void {
    const a = reduceBeat(this.bpmDetect.anchor);
    BPMDetectPersistence.save(
      {
        version: 1,
        anchor: { m: a.m, n: a.n, d: a.d },
        markers: this.bpmDetect.markers,
        previewClick: this.bpmDetect.previewClick,
        snapFirstMarker: this.bpmDetect.snapFirstMarker,
      },
      this.bpmDetectChartKey(),
      storage
    );
  }

  /** Bug 3 fix: Restore timeMs, x, AND anchor (plus drop uncommitted drag Undo snapshot) on pinch/cancel. */
  cancelBPMDetectTouchForPinch(): void {
    this.holdCancel();
    if (this.bpmDetect.dragMode === 'moving' && this.bpmDetect.dragMoved && this.bpmDetect.moveTargets.length > 0) {
      for (const t of this.bpmDetect.moveTargets) {
        const m = this.bpmDetect.markers.find((mk) => mk.id === t.id);
        if (m) {
          m.timeMs = t.origMs;
          m.x = t.origX;
        }
      }
      this.bpmDetect.anchor = this.bpmDetect.dragOrigAnchor;
      if (this.bpmDetect.dragSnapshotPushed) {
        this.bpmDetect.dropLastUndo();
      }
      this.bpmDetect.bumpRevision();
      this.keyDirty = true;
    }
    this.lassoPoints = [];
    this.bpmDetect.resetTransientTools();
    this.emitUI();
  }

  clampedBPMDetectSec(s: number): number {
    if (!Number.isFinite(s)) return this.bpmDetect.viewSec;
    if (this._clampChartRange) {
      return Math.min(Math.max(0.0, s), Math.max(1.0, this.totalSec));
    }
    return Math.max(-60.0, Math.min(s, Math.max(60.0, this.totalSec + 60.0)));
  }

  setBPMDetectViewSec(s: number): void {
    this.bpmDetect.viewSec = this.clampedBPMDetectSec(s);
    this.emitFrame();
  }

  toggleBPMDetectTool(t: EditTool): void {
    this.popup = 'none';
    this.lassoPoints = [];
    this.bpmDetect.rangeStartSec = null;
    this.bpmDetect.rangeEndSec = null;
    this.bpmDetect.tool = this.bpmDetect.tool === t ? 'unselected' : t;
    this.emitUI();
  }

  bpmDetectRemoveButtonTapped(): void {
    this.popup = 'none';
    if (this.bpmDetect.selectedIDs.size > 0) {
      const removed = this.removeSelectedBPMMarkers();
      if (removed > 0) {
        this.showToast(`${removed} 個の測定ノーツを削除しました`);
      }
      return;
    }
    this.toggleBPMDetectTool('remove');
  }

  removeSelectedBPMMarkers(): number {
    const ids = this.bpmDetect.selectedIDs;
    if (ids.size === 0) return 0;
    const prevCalc = this.bpmDetect.computed();
    const prevFirstID = prevCalc.ordered[0]?.id ?? null;
    this.bpmDetect.pushUndo();
    const before = this.bpmDetect.markers.length;
    this.bpmDetect.markers = this.bpmDetect.markers.filter((m) => !ids.has(m.id));
    this.bpmDetect.selectedIDs = new Set();
    const removed = before - this.bpmDetect.markers.length;
    if (removed > 0) {
      this.reanchorAfterBPMRemoval(prevCalc.beatsByID, prevFirstID);
      this.bpmDetect.bumpRevision();
      this.saveBPMDetect();
      this.keyDirty = true;
      this.emitUI();
    } else {
      this.bpmDetect.dropLastUndo();
    }
    return removed;
  }

  clearAllBPMMarkers(): void {
    if (this.bpmDetect.markers.length === 0) return;
    this.bpmDetect.pushUndo();
    this.bpmDetect.markers = [];
    this.bpmDetect.selectedIDs = new Set();
    this.bpmDetect.anchor = Beat.zero;
    this.bpmDetect.bumpRevision();
    this.saveBPMDetect();
    this.keyDirty = true;
    this.showToast('すべての測定ノーツを削除しました');
    this.emitUI();
  }

  /** Bug 1 fix: When the earliest marker is deleted, advance anchor to the new earliest marker's previous Beat. */
  private reanchorAfterBPMRemoval(prevBeatsByID: Map<string, Beat>, prevFirstID: string | null): void {
    if (this.bpmDetect.markers.length === 0) {
      this.bpmDetect.anchor = Beat.zero;
      return;
    }
    const newOrdered = BPMDetectCalculator.sortedMarkers(this.bpmDetect.markers);
    const newFirst = newOrdered[0];
    if (prevFirstID !== null && newFirst.id !== prevFirstID) {
      const prevBeat = prevBeatsByID.get(newFirst.id);
      if (prevBeat) {
        this.bpmDetect.anchor = reduceBeat(prevBeat);
      }
    }
  }

  beginBPMDetectSelectRange(): void {
    this.popup = 'none';
    this.lassoPoints = [];
    this.bpmDetect.rangeStartSec = null;
    this.bpmDetect.rangeEndSec = null;
    this.bpmDetect.tool = 'selectRange';
    this.showToast('範囲の始点と終点をタップしてください');
    this.emitUI();
  }

  toggleBPMDetectPreviewClick(): void {
    this.bpmDetect.previewClick = !this.bpmDetect.previewClick;
    this.bpmDetect.bumpRevision();
    this.saveBPMDetect();
    this.keyDirty = true;
    this.emitUI();
  }

  toggleBPMDetectSnapFirstMarker(): void {
    this.bpmDetect.snapFirstMarker = !this.bpmDetect.snapFirstMarker;
    this.saveBPMDetect();
    this.showToast(
      this.bpmDetect.snapFirstMarker
        ? '1個目の既存BPM自動スナップ: ON'
        : '1個目の既存BPM自動スナップ: OFF (自由配置)'
    );
    this.emitUI();
  }

  bpmDetectFocusedMarker(): { marker: BPMDetectMarker; beat: Beat; isFirst: boolean } | null {
    const calc = this.bpmDetect.computed();
    if (calc.ordered.length === 0) return null;
    const firstID = calc.ordered[0].id;
    if (this.bpmDetect.selectedIDs.size > 0) {
      for (let i = calc.ordered.length - 1; i >= 0; i--) {
        const m = calc.ordered[i];
        if (this.bpmDetect.selectedIDs.has(m.id)) {
          const b = calc.beatsByID.get(m.id);
          if (b) return { marker: m, beat: b, isFirst: m.id === firstID };
        }
      }
    }
    const curMs = this.currentSec() * 1000.0;
    let nearest = calc.ordered[0];
    let bestDist = Math.abs(nearest.timeMs - curMs);
    for (let i = 1; i < calc.ordered.length; i++) {
      const d = Math.abs(calc.ordered[i].timeMs - curMs);
      if (d < bestDist) {
        bestDist = d;
        nearest = calc.ordered[i];
      }
    }
    const b = calc.beatsByID.get(nearest.id);
    return b ? { marker: nearest, beat: b, isFirst: nearest.id === firstID } : null;
  }

  bpmDetectActiveSegment(): BPMDetectSegment | null {
    const calc = this.bpmDetect.computed();
    if (calc.segments.length === 0) return null;

    if (this.bpmDetect.selectedIDs.size > 0) {
      for (let i = calc.segments.length - 1; i >= 0; i--) {
        if (this.bpmDetect.selectedIDs.has(calc.segments[i].toID)) {
          return calc.segments[i];
        }
      }
      for (let i = 0; i < calc.segments.length; i++) {
        if (this.bpmDetect.selectedIDs.has(calc.segments[i].fromID)) {
          return calc.segments[i];
        }
      }
    }

    const curMs = this.currentSec() * 1000.0;
    const containing = calc.segments.find((seg) => curMs >= seg.fromMs && curMs <= seg.toMs);
    if (containing) return containing;

    let best = calc.segments[0];
    let bestDist = Math.abs((best.fromMs + best.toMs) * 0.5 - curMs);
    for (let i = 1; i < calc.segments.length; i++) {
      const s = calc.segments[i];
      const d = Math.abs((s.fromMs + s.toMs) * 0.5 - curMs);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  updateBPMDetectSegmentSpan(toMarkerID: string, spanText: string): boolean {
    const trimmed = spanText.trim();
    if (BPMBeatSpan.parse(trimmed) === null) {
      this.showToast('拍数の形式が不正です (例: 4, 1/2, 3/4, 1:1/4)');
      return false;
    }
    const idx = this.bpmDetect.markers.findIndex((m) => m.id === toMarkerID);
    if (idx < 0) return false;
    this.bpmDetect.pushUndo();
    this.bpmDetect.markers[idx] = { ...this.bpmDetect.markers[idx], beatsFromPrev: trimmed };
    this.bpmDetect.defaultBeatsFromPrev = trimmed;
    this.bpmDetect.bumpRevision();
    this.saveBPMDetect();
    this.keyDirty = true;
    this.emitUI();
    return true;
  }

  updateBPMDetectAnchorBeat(beatText: string): boolean {
    const parsed = BPMBeatSpan.parseAnchorBeat(beatText);
    if (!parsed) {
      this.showToast('基準Beatの形式が不正です (例: 0, 32, 16:1/2)');
      return false;
    }
    this.bpmDetect.pushUndo();
    this.bpmDetect.anchor = reduceBeat(parsed);
    this.bpmDetect.bumpRevision();
    this.saveBPMDetect();
    this.keyDirty = true;
    this.showToast(`基準Beatを ${this.bpmDetect.anchor.label} に設定しました`);
    this.emitUI();
    return true;
  }

  nudgeFocusedBPMMarker(deltaMs: number): boolean {
    const focused = this.bpmDetectFocusedMarker();
    if (!focused) return false;
    return this.setBPMMarkerMs(focused.marker.id, focused.marker.timeMs + deltaMs);
  }

  setFocusedBPMMarkerMs(timeMs: number): boolean {
    const focused = this.bpmDetectFocusedMarker();
    if (!focused) return false;
    return this.setBPMMarkerMs(focused.marker.id, timeMs);
  }

  private setBPMMarkerMs(markerID: string, rawMs: number): boolean {
    if (!Number.isFinite(rawMs)) return false;
    const idx = this.bpmDetect.markers.findIndex((m) => m.id === markerID);
    if (idx < 0) return false;
    const clamped = Math.max(0.0, rawMs);
    this.bpmDetect.pushUndo();
    this.bpmDetect.markers[idx] = { ...this.bpmDetect.markers[idx], timeMs: clamped };
    this.bpmDetect.selectedIDs = new Set([markerID]);
    this.bpmDetect.bumpRevision();
    this.saveBPMDetect();
    this.keyDirty = true;
    this.emitUI();
    return true;
  }

  commitSelectedBPMSegment(overrideBpmOrOpts?: number | { useRounded?: boolean }): boolean {
    const seg = this.bpmDetectActiveSegment();
    if (!seg) {
      this.showToast('測定ノーツを2つ以上置いてください');
      return false;
    }
    let rawBpm: number | null;
    if (typeof overrideBpmOrOpts === 'number') {
      rawBpm = overrideBpmOrOpts;
    } else {
      rawBpm = seg.bpm;
      if (rawBpm !== null && overrideBpmOrOpts?.useRounded) {
        const rounded = BPMDetectCalculator.roundedCandidate(rawBpm);
        if (rounded) rawBpm = rounded.value;
      }
    }
    if (rawBpm === null || !Number.isFinite(rawBpm)) {
      this.showToast('この区間のBPMを計算できません (時刻差や拍数を確認してください)');
      return false;
    }
    const clamped = Math.max(10, Math.min(3000, rawBpm));
    this.addOrReplaceBPM(seg.fromBeat, clamped);
    this.showToast(`${seg.fromBeat.label} に ${clamped.toFixed(3)} BPM を反映しました`);
    return true;
  }

  commitAllBPMSegments(useRounded = false): number {
    const calc = this.bpmDetect.computed();
    const valid: Array<{ beat: Beat; bpm: number }> = [];
    for (const seg of calc.segments) {
      if (seg.bpm === null || !Number.isFinite(seg.bpm) || seg.fromBeat.value < 0) continue;
      let val = seg.bpm;
      if (useRounded) {
        const cand = BPMDetectCalculator.roundedCandidate(val);
        if (cand) val = cand.value;
      }
      valid.push({ beat: seg.fromBeat, bpm: Math.max(10, Math.min(3000, val)) });
    }
    if (valid.length === 0) {
      this.showToast('反映できる有効な区間がありません');
      return 0;
    }
    if (this.isPlaying) this.pause();
    this.pushUndo();
    for (const { beat, bpm } of valid) {
      const idx = this.chart.times.findIndex((t) => t.beat.equals(beat));
      if (idx >= 0) {
        this.chart.times[idx] = { beat, bpm };
      } else {
        this.chart.times.push({ beat, bpm });
      }
    }
    this.chart.times.sort((a, b) => Beat.compare(a.beat, b.beat));
    this.chartChanged();
    this.showToast(`${valid.length} 区間のBPMをBPM listへ反映しました`);
    return valid.length;
  }

  addBPMDetectMarker(rawSec: number, rawX: number): BPMDetectMarker {
    const clampedSec = Math.max(0.0, rawSec);
    const snappedX = this.snapNote(rawX, this.widthUnits);
    const ordered = BPMDetectCalculator.sortedMarkers(this.bpmDetect.markers);
    const isFirstAnchor = ordered.length === 0 || clampedSec * 1000.0 < ordered[0].timeMs - 1e-3;

    this.bpmDetect.pushUndo();
    let marker: BPMDetectMarker;
    if (isFirstAnchor && this.bpmDetect.snapFirstMarker) {
      const snapped = BPMDetectCalculator.snapFirstMarker(clampedSec, this.timeMap, this.snapDen);
      this.bpmDetect.anchor = snapped.beat;
      marker = {
        id: makeBPMDetectMarkerId(),
        timeMs: snapped.timeMs,
        x: snappedX.x,
        w: snappedX.w,
        beatsFromPrev: this.bpmDetect.defaultBeatsFromPrev,
      };
    } else {
      if (isFirstAnchor) {
        const nearestBeat = reduceBeat(
          Beat.nearest(Math.max(0, this.timeMap.beatAtSec(clampedSec)), Math.max(1, this.snapDen))
        );
        if (ordered.length === 0 || Beat.compare(nearestBeat, this.bpmDetect.anchor) < 0) {
          this.bpmDetect.anchor = nearestBeat;
        }
      }
      marker = {
        id: makeBPMDetectMarkerId(),
        timeMs: clampedSec * 1000.0,
        x: snappedX.x,
        w: snappedX.w,
        beatsFromPrev: this.bpmDetect.defaultBeatsFromPrev,
      };
    }
    this.bpmDetect.markers = [...this.bpmDetect.markers, marker];
    this.bpmDetect.selectedIDs = new Set([marker.id]);
    this.bpmDetect.bumpRevision();
    this.saveBPMDetect();
    this.keyDirty = true;
    this.emitUI();
    return marker;
  }

  hitBPMDetectMarker(p: Point2D, g: LaneGeo): string | null {
    const scale = g.noteScale;
    const compact = this.compactLayout;
    const halfH = (compact ? 26 : 19) * scale;
    const tolX = compact ? 12 : 8;
    for (let i = this.bpmDetect.markers.length - 1; i >= 0; i--) {
      const m = this.bpmDetect.markers[i];
      const lineY = g.py(m.timeMs / 1000.0);
      const cy = lineY - 7.5 * scale;
      if (Math.abs(p.y - cy) > halfH) continue;
      const halfW = Math.max(12.0, (m.w / 255.0) * g.trackW * 0.5);
      const cx = g.px(m.x);
      if (Math.abs(p.x - cx) <= halfW + tolX) {
        return m.id;
      }
    }
    return null;
  }

  bpmDetectLaneTouch(
    start: Point2D,
    current: Point2D,
    size: { width: number; height: number },
    phase: LanePhase
  ): void {
    const g = this.geo(size.width, size.height);
    const moved = Math.hypot(current.x - start.x, current.y - start.y) > this.tapDragThreshold;
    switch (this.bpmDetect.tool) {
      case 'lasso':
        this.bpmDetectLassoTouch(current, g, phase === 'ended');
        break;
      case 'selectRange':
        if (phase === 'ended' && !moved) {
          this.bpmDetectRangeTap(current, g);
        }
        break;
      case 'remove':
        if (phase === 'ended' && !moved) {
          const hitID = this.hitBPMDetectMarker(current, g);
          if (hitID) {
            const prevCalc = this.bpmDetect.computed();
            const prevFirstID = prevCalc.ordered[0]?.id ?? null;
            this.bpmDetect.pushUndo();
            this.bpmDetect.markers = this.bpmDetect.markers.filter((m) => m.id !== hitID);
            this.bpmDetect.selectedIDs.delete(hitID);
            this.reanchorAfterBPMRemoval(prevCalc.beatsByID, prevFirstID);
            this.bpmDetect.bumpRevision();
            this.saveBPMDetect();
            this.keyDirty = true;
            this.emitUI();
          }
        }
        break;
      case 'note':
        this.bpmDetectNoteTouch(start, current, g, phase);
        break;
      default:
        break;
    }
  }

  private bpmDetectNoteTouch(start: Point2D, current: Point2D, g: LaneGeo, phase: LanePhase): void {
    if (phase === 'began') {
      this.bpmDetect.dragMoved = false;
      this.bpmDetect.dragTouchedID = null;
      this.bpmDetect.dragToggleOnTap = false;
      this.bpmDetect.dragSnapshotPushed = false;
      this.bpmDetect.dragOrigAnchor = this.bpmDetect.anchor;
      this.bpmDetect.dragOrigScrollSec = this.bpmDetect.viewSec;
      this.bpmDetect.moveTargets = [];

      const ordered = BPMDetectCalculator.sortedMarkers(this.bpmDetect.markers);
      this.bpmDetect.dragOrigFirstID = ordered[0]?.id ?? null;

      const hitID = this.hitBPMDetectMarker(start, g);
      if (hitID) {
        this.bpmDetect.dragTouchedID = hitID;
        if (this.bpmDetect.selectedIDs.has(hitID)) {
          this.bpmDetect.dragToggleOnTap = true;
        } else {
          this.bpmDetect.selectedIDs = new Set([hitID]);
        }
        this.bpmDetect.dragMode = 'moving';
        this.bpmDetect.moveAnchorSec = g.beatOf(start.y);
        this.bpmDetect.moveAnchorX = g.xOf(start.x);
        this.bpmDetect.moveTargets = this.bpmDetect.markers
          .filter((m) => this.bpmDetect.selectedIDs.has(m.id))
          .map((m) => ({ id: m.id, origMs: m.timeMs, origX: m.x, origW: m.w }));
        this.emitUI();
      } else {
        // Match normal Edit mode: empty space taps place/deselect without scrolling while a tool is active.
        this.bpmDetect.dragMode = 'pendingTap';
      }
      return;
    }

    if (phase === 'changed') {
      const dist = Math.hypot(current.x - start.x, current.y - start.y);
      if (dist > this.tapDragThreshold) this.bpmDetect.dragMoved = true;

      if (this.bpmDetect.dragMode === 'pendingTap') {
        return;
      }

      if (
        this.bpmDetect.dragMode !== 'moving' ||
        !this.bpmDetect.dragMoved ||
        this.bpmDetect.moveTargets.length === 0
      ) {
        return;
      }

      if (!this.bpmDetect.dragSnapshotPushed) {
        this.bpmDetect.pushUndo();
        this.bpmDetect.dragSnapshotPushed = true;
      }

      const curSec = g.beatOf(current.y);
      const rawDeltaMs = (curSec - this.bpmDetect.moveAnchorSec) * 1000.0;
      const rawDX = g.xOf(current.x) - this.bpmDetect.moveAnchorX;
      const dx = Math.round(rawDX);

      // Bug 2 fix: Lock first-marker identity to dragOrigFirstID captured at drag start
      let effectiveDeltaMs = rawDeltaMs;
      if (this.bpmDetect.snapFirstMarker && this.bpmDetect.dragOrigFirstID !== null) {
        const anchorTarget = this.bpmDetect.moveTargets.find((t) => t.id === this.bpmDetect.dragOrigFirstID);
        if (anchorTarget) {
          const snapped = BPMDetectCalculator.snapFirstMarker(
            Math.max(0.0, (anchorTarget.origMs + rawDeltaMs) / 1000.0),
            this.timeMap,
            this.snapDen
          );
          this.bpmDetect.anchor = snapped.beat;
          effectiveDeltaMs = snapped.timeMs - anchorTarget.origMs;
        }
      }

      let minOrigMs = Infinity;
      for (const t of this.bpmDetect.moveTargets) {
        if (t.origMs < minOrigMs) minOrigMs = t.origMs;
      }
      if (Number.isFinite(minOrigMs) && minOrigMs + effectiveDeltaMs < 0) {
        effectiveDeltaMs = -minOrigMs;
      }

      for (const t of this.bpmDetect.moveTargets) {
        const m = this.bpmDetect.markers.find((mk) => mk.id === t.id);
        if (!m) continue;
        m.timeMs = Math.max(0.0, t.origMs + effectiveDeltaMs);
        if (this.gridAlign && this.gridLines >= 1) {
          m.x = this.snapNote(t.origX + rawDX, t.origW).x;
        } else {
          m.x = this.laneFitted(t.origX + dx, t.origW);
        }
      }
      this.bpmDetect.bumpRevision();
      this.keyDirty = true;
      this.emitUI();
      return;
    }

    // phase === 'ended'
    const mode = this.bpmDetect.dragMode;
    const moved = this.bpmDetect.dragMoved;
    const toggleOnTap = this.bpmDetect.dragToggleOnTap;
    const touchedID = this.bpmDetect.dragTouchedID;
    this.bpmDetect.resetTransientTools();

    if (mode === 'moving') {
      if (moved) {
        this.saveBPMDetect();
        this.keyDirty = true;
        this.emitUI();
      } else if (toggleOnTap && touchedID) {
        this.bpmDetect.selectedIDs.delete(touchedID);
        this.bpmDetect.bumpRevision();
        this.emitUI();
      }
      return;
    }

    if (mode === 'pendingTap' && !moved) {
      if (this.bpmDetect.selectedIDs.size > 0) {
        this.bpmDetect.selectedIDs = new Set();
        this.bpmDetect.bumpRevision();
        this.emitUI();
      } else {
        const sec = g.beatOf(current.y);
        const x = g.xOf(current.x);
        this.addBPMDetectMarker(sec, x);
      }
    }
  }

  private bpmDetectLassoTouch(current: Point2D, g: LaneGeo, ended: boolean): void {
    if (!ended) {
      const last = this.lassoPoints[this.lassoPoints.length - 1];
      if (last && Math.hypot(current.x - last.x, current.y - last.y) < 3) return;
      this.lassoPoints.push(current);
      this.emitFrame();
      return;
    }
    const poly = this.lassoPoints;
    this.lassoPoints = [];
    if (poly.length < 3) {
      if (this.bpmDetect.selectedIDs.size > 0) {
        this.bpmDetect.selectedIDs = new Set();
        this.bpmDetect.bumpRevision();
        this.showToast('選択を解除しました');
      }
      this.emitUI();
      return;
    }
    let added = 0;
    for (const m of this.bpmDetect.markers) {
      const cy = g.py(m.timeMs / 1000.0) - 7.5 * g.noteScale;
      const pt = { x: g.px(m.x), y: cy };
      if (EditorState.bpmPointInPolygon(pt, poly)) {
        if (!this.bpmDetect.selectedIDs.has(m.id)) {
          this.bpmDetect.selectedIDs.add(m.id);
          added += 1;
        }
      }
    }
    if (added > 0) {
      this.bpmDetect.bumpRevision();
      this.showToast(`${added} 個を選択に追加しました`);
    }
    this.emitUI();
  }

  private static bpmPointInPolygon(p: Point2D, polygon: Point2D[]): boolean {
    let inside = false;
    let j = polygon.length - 1;
    for (let i = 0; i < polygon.length; i++) {
      const pi = polygon[i];
      const pj = polygon[j];
      if (
        (pi.y > p.y) !== (pj.y > p.y) &&
        p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y || 1e-6) + pi.x
      ) {
        inside = !inside;
      }
      j = i;
    }
    return inside;
  }

  private bpmDetectRangeTap(p: Point2D, g: LaneGeo): void {
    const sec = Math.max(0.0, g.beatOf(p.y));
    if (this.bpmDetect.rangeStartSec === null) {
      this.bpmDetect.rangeStartSec = sec;
      this.bpmDetect.rangeEndSec = null;
      this.emitFrame();
      return;
    }
    const s0 = this.bpmDetect.rangeStartSec;
    const lo = Math.min(s0, sec);
    const hi = Math.max(s0, sec);
    const ids = new Set<string>();
    for (const m of this.bpmDetect.markers) {
      const t = m.timeMs / 1000.0;
      if (t >= lo - 1e-6 && t <= hi + 1e-6) ids.add(m.id);
    }
    this.bpmDetect.selectedIDs = ids;
    this.bpmDetect.rangeStartSec = null;
    this.bpmDetect.rangeEndSec = null;
    this.bpmDetect.tool = 'unselected';
    this.bpmDetect.bumpRevision();
    this.showToast(`${ids.size} 個の測定ノーツを選択しました`);
    this.emitUI();
  }

  private bpmDetectWidthSliderBegan(): void {
    this.bpmDetectWidthSliderEnded();
    this.bpmDetect.widthUndoPushed = false;
    this.bpmDetect.widthTargets = this.bpmDetect.markers
      .filter((m) => this.bpmDetect.selectedIDs.has(m.id))
      .map((m) => ({ id: m.id, origX: m.x, origW: m.w }));
  }

  private bpmDetectWidthSliderMoved(v: number): void {
    this.widthUnits = v;
    if (this.bpmDetect.widthTargets.length === 0) {
      this.emitUI();
      return;
    }
    const newW = this.snapWidth(v);
    if (!this.bpmDetect.widthUndoPushed) {
      this.bpmDetect.pushUndo();
      this.bpmDetect.widthUndoPushed = true;
    }
    for (const t of this.bpmDetect.widthTargets) {
      const m = this.bpmDetect.markers.find((mk) => mk.id === t.id);
      if (!m) continue;
      m.w = newW;
      if (!this.allowNoteOverflow) {
        m.x = this.laneFitted(t.origX, newW);
      }
    }
    this.bpmDetect.bumpRevision();
    this.emitUI();
  }

  private bpmDetectWidthSliderEnded(): void {
    const targets = this.bpmDetect.widthTargets;
    const pushed = this.bpmDetect.widthUndoPushed;
    this.bpmDetect.widthTargets = [];
    this.bpmDetect.widthUndoPushed = false;
    if (targets.length === 0) return;

    let changed = false;
    for (const t of targets) {
      const m = this.bpmDetect.markers.find((mk) => mk.id === t.id);
      if (m && (m.w !== t.origW || m.x !== t.origX)) {
        changed = true;
        break;
      }
    }
    if (changed) {
      this.saveBPMDetect();
    } else if (pushed) {
      this.bpmDetect.dropLastUndo();
    }
    this.emitUI();
  }

  /**
   * Bug 5 fix: When previewClick is ON and no marker is selected, schedule preview clicks
   * for ALL valid segments so playback seamlessly transitions across multiple segments!
   */
  bpmDetectKeySoundTimes(): number[] {
    const out: number[] = [];
    for (const m of this.bpmDetect.markers) {
      out.push(m.timeMs / 1000.0);
    }
    if (this.bpmDetect.previewClick) {
      const calc = this.bpmDetect.computed();
      if (this.bpmDetect.selectedIDs.size > 0) {
        const activeSeg = this.bpmDetectActiveSegment();
        if (activeSeg && activeSeg.bpm !== null && activeSeg.bpm > 0) {
          const spb = 60.0 / activeSeg.bpm;
          const lo = Math.max(0.0, activeSeg.fromMs / 1000.0);
          const hi = Math.max(activeSeg.toMs / 1000.0, lo + spb * 4.0);
          out.push(...previewBeatTimesForSegment(activeSeg, lo, hi, 4096, false));
        }
      } else {
        for (let i = 0; i < calc.segments.length; i++) {
          const seg = calc.segments[i];
          if (seg.bpm === null || seg.bpm <= 0) continue;
          const spb = 60.0 / seg.bpm;
          const lo = Math.max(0.0, seg.fromMs / 1000.0);
          const isLast = i === calc.segments.length - 1;
          const hi = isLast
            ? Math.max(seg.toMs / 1000.0, lo + spb * 4.0)
            : seg.toMs / 1000.0;
          out.push(...previewBeatTimesForSegment(seg, lo, hi, 4096, false));
        }
      }
    }
    return out;
  }
}

