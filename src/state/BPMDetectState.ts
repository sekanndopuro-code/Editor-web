// BPMDetectState.swift — Independent state store + dedicated Undo/Redo stack for BPM Detection Mode.
import { Beat } from '../core/Beat';
import {
  BPMDetectCalculator,
  type BPMDetectComputed,
  type BPMDetectMarker,
} from '../core/BPMDetectModel';
import type { EditTool } from './EditorState';

export interface BPMDetectSnapshot {
  anchor: Beat;
  markers: BPMDetectMarker[];
  selectedIDs: string[];
}

export interface BPMDetectMoveTarget {
  id: string;
  origMs: number;
  origX: number;
  origW: number;
}

export interface BPMDetectWidthTarget {
  id: string;
  origX: number;
  origW: number;
}

export type BPMDetectDragMode = 'idle' | 'moving' | 'pendingPanOrTap';

const MAX_UNDO_HISTORY = 60;

export class BPMDetectState {
  static readonly minVisibleSec = 0.05;
  static readonly maxVisibleSec = 20.0;
  static readonly zoomStops = [
    20.0, 16.0, 12.0, 8.0, 6.0, 4.0, 3.0, 2.0, 1.5, 1.0,
    0.75, 0.5, 0.35, 0.25, 0.15, 0.10, 0.05,
  ] as const;

  active = false;
  /** Viewport center/playline time (sec) while paused. */
  viewSec = 0;
  /** Vertical span displayed on the lane (sec). */
  visibleSec = 4.0;
  /** Active tool inside BPM Detection Mode ('unselected' | 'note' | 'remove' | 'lasso' | 'selectRange'). */
  tool: EditTool = 'note';
  /** Measurement markers (unsorted allowed; sorted ascending by timeMs during compute). */
  markers: BPMDetectMarker[] = [];
  /** Anchor Beat attached to the earliest marker. */
  anchor: Beat = Beat.zero;
  /** Selected marker IDs. */
  selectedIDs: Set<string> = new Set();
  /** Preview click & preview beat grid ON/OFF. */
  previewClick = false;
  /** Auto-snap 1st marker to existing BPM list + offset (default OFF per user preference). */
  snapFirstMarker = false;
  /** Time range selection start/end in seconds. */
  rangeStartSec: number | null = null;
  rangeEndSec: number | null = null;
  /** Default beat span for newly placed markers (inherits last edited span). */
  defaultBeatsFromPrev = '4';
  /** Monotonic revision counter for memoizing compute(). */
  revision = 0;

  // Dedicated Undo/Redo stack so Undo/Redo in BPM Detection Mode never mutates the hidden main chart.
  private undoStack: BPMDetectSnapshot[] = [];
  private redoStack: BPMDetectSnapshot[] = [];
  private prevRedoStack: BPMDetectSnapshot[] | null = null;

  // Transient gesture/drag state
  dragMode: BPMDetectDragMode = 'idle';
  dragMoved = false;
  dragTouchedID: string | null = null;
  dragToggleOnTap = false;
  dragOrigAnchor: Beat = Beat.zero;
  dragOrigFirstID: string | null = null;
  dragOrigScrollSec = 0;
  dragSnapshotPushed = false;
  moveTargets: BPMDetectMoveTarget[] = [];
  moveAnchorSec = 0;
  moveAnchorX = 0;
  widthTargets: BPMDetectWidthTarget[] = [];
  widthUndoPushed = false;
  loadedForChartKey: string | null = null;

  // Memoized compute cache
  private cachedRev = -1;
  private cachedComputed: BPMDetectComputed = { ordered: [], beatsByID: new Map(), segments: [] };

  bumpRevision(): void {
    this.revision += 1;
  }

  computed(): BPMDetectComputed {
    if (this.cachedRev === this.revision) return this.cachedComputed;
    this.cachedComputed = BPMDetectCalculator.compute(this.markers, this.anchor);
    this.cachedRev = this.revision;
    return this.cachedComputed;
  }

  resetTransientTools(): void {
    this.rangeStartSec = null;
    this.rangeEndSec = null;
    this.dragMode = 'idle';
    this.dragMoved = false;
    this.dragTouchedID = null;
    this.dragToggleOnTap = false;
    this.dragOrigAnchor = this.anchor;
    this.dragOrigFirstID = null;
    this.dragOrigScrollSec = this.viewSec;
    this.dragSnapshotPushed = false;
    this.moveTargets = [];
    this.widthTargets = [];
    this.widthUndoPushed = false;
  }

  // MARK: Dedicated Undo / Redo

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  clearHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.prevRedoStack = null;
  }

  private captureSnapshot(): BPMDetectSnapshot {
    return {
      anchor: this.anchor,
      markers: this.markers.map((m) => ({ ...m })),
      selectedIDs: Array.from(this.selectedIDs),
    };
  }

  pushUndo(): void {
    this.undoStack.push(this.captureSnapshot());
    if (this.undoStack.length > MAX_UNDO_HISTORY) {
      this.undoStack.shift();
    }
    this.prevRedoStack = this.redoStack;
    this.redoStack = [];
  }

  dropLastUndo(): void {
    if (this.undoStack.length === 0) return;
    this.undoStack.pop();
    if (this.prevRedoStack !== null) {
      this.redoStack = this.prevRedoStack;
      this.prevRedoStack = null;
    }
  }

  undo(): boolean {
    const snap = this.undoStack.pop();
    if (!snap) return false;
    this.prevRedoStack = null;
    this.redoStack.push(this.captureSnapshot());
    this.anchor = snap.anchor;
    this.markers = snap.markers.map((m) => ({ ...m }));
    this.selectedIDs = new Set(snap.selectedIDs);
    this.bumpRevision();
    return true;
  }

  redo(): boolean {
    const snap = this.redoStack.pop();
    if (!snap) return false;
    this.prevRedoStack = null;
    this.undoStack.push(this.captureSnapshot());
    this.anchor = snap.anchor;
    this.markers = snap.markers.map((m) => ({ ...m }));
    this.selectedIDs = new Set(snap.selectedIDs);
    this.bumpRevision();
    return true;
  }

  // MARK: Zoom

  get zoomLabel(): string {
    if (this.visibleSec >= 1.0) {
      return `${this.visibleSec.toFixed(1)}s`;
    }
    return `${Math.round(this.visibleSec * 1000)}ms`;
  }

  zoomIn(): void {
    const next = BPMDetectState.zoomStops.find((s) => s < this.visibleSec - 1e-4);
    this.visibleSec = next !== undefined ? next : BPMDetectState.minVisibleSec;
  }

  zoomOut(): void {
    let prev: number | undefined;
    for (let i = BPMDetectState.zoomStops.length - 1; i >= 0; i--) {
      if (BPMDetectState.zoomStops[i] > this.visibleSec + 1e-4) {
        prev = BPMDetectState.zoomStops[i];
        break;
      }
    }
    this.visibleSec = prev !== undefined ? prev : BPMDetectState.maxVisibleSec;
  }

  pinchZoom(startVisibleSec: number, scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0.01) return;
    const next = startVisibleSec / scale;
    this.visibleSec = Math.min(Math.max(BPMDetectState.minVisibleSec, next), BPMDetectState.maxVisibleSec);
  }
}
