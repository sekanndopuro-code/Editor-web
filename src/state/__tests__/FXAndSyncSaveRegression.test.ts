import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawFXNotes, fxRanges } from '../../canvas/RenderersFX';
import { ChartData } from '../../core/ChartModel';
import { EditorSessionStorage } from '../EditorSessionStorage';
import { EditorState } from '../EditorState';

function makeMockCanvasCtx() {
  const fills: number[] = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(() => {
      fills.push(1);
    }),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, fills };
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('FX negative scroll/jump slide culling & sync backup on close', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws a slide in FX mode when its head is above top of screen but a segment folds back via negative scroll', () => {
    // BPM 60 -> 1 beat = 1 second.
    // Slide starts at beat 10 (well above screen at now=0), then negative scroll (-4x) at beat 10
    // pulls beat 12.5 back down to p = 10 - 4*2.5 = 0 (right at playline).
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { version: 'Test', song: { title: 'FXNegScroll', artist: 'A' } },
        time: [{ beat: [0, 0, 1], bpm: 60 }],
        effect: [
          { beat: [0, 0, 1], scroll: 1 },
          { beat: [10, 0, 1], scroll: -4 },
        ],
        note: [
          {
            beat: [10, 0, 1],
            x: 100,
            w: 40,
            seg: [{ beat: [2, 1, 2], x: 40 }],
          },
        ],
      })
    );
    const state = new EditorState(chart, 'fx_neg.mc');
    state.setFX(true);
    state.setViewBeat(0);

    const g = state.geo(400, 820);
    expect(g.fx).not.toBeNull();
    const ranges = fxRanges(g, g.fx!, 30);
    const { ctx, fills } = makeMockCanvasCtx();

    drawFXNotes(ctx, g, g.fx!, state, ranges);
    expect(fills.length).toBeGreaterThan(0);
  });

  it('draws a slide in FX mode when its head is above top of screen but a negative jump pulls its segment into view', () => {
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { version: 'Test', song: { title: 'FXNegJump', artist: 'A' } },
        time: [{ beat: [0, 0, 1], bpm: 60 }],
        effect: [
          { beat: [0, 0, 1], scroll: 1 },
          { beat: [11, 0, 1], jump: -10000 },
        ],
        note: [
          {
            beat: [10, 0, 1],
            x: 100,
            w: 40,
            seg: [{ beat: [2, 0, 1], x: 40 }],
          },
        ],
      })
    );
    const state = new EditorState(chart, 'fx_jump.mc');
    state.setFX(true);
    state.setViewBeat(0);

    const g = state.geo(400, 820);
    expect(g.fx).not.toBeNull();
    const ranges = fxRanges(g, g.fx!, 30);
    const { ctx, fills } = makeMockCanvasCtx();

    drawFXNotes(ctx, g, g.fx!, state, ranges);
    expect(fills.length).toBeGreaterThan(0);
  });

  it('still culls a normal positive-scroll slide completely above the top of the screen', () => {
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { version: 'Test', song: { title: 'FXNormalCull', artist: 'A' } },
        time: [{ beat: [0, 0, 1], bpm: 60 }],
        note: [
          {
            beat: [20, 0, 1],
            x: 100,
            w: 40,
            seg: [{ beat: [2, 0, 1], x: 40 }],
          },
        ],
      })
    );
    const state = new EditorState(chart, 'fx_normal.mc');
    state.setFX(true);
    state.setViewBeat(0);

    const g = state.geo(400, 820);
    expect(g.fx).not.toBeNull();
    // Pass a wide range explicitly so culling is tested inside drawFXNotes itself.
    const { ctx, fills } = makeMockCanvasCtx();
    drawFXNotes(ctx, g, g.fx!, state, [{ lo: 0, hi: 30, pxPerBeat: g.ppb }]);
    expect(fills.length).toBe(0);
  });

  it('synchronously persists pending edits on flushPendingSave and clears on clearSession', async () => {
    const storage = makeMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    // Simulate environment where IndexedDB is unavailable/killed before async open finishes
    vi.stubGlobal('indexedDB', undefined);

    let timerCallback: (() => void) | null = null;
    vi.stubGlobal('window', {
      setTimeout: (fn: () => void) => {
        timerCallback = fn;
        return 42;
      },
      clearTimeout: () => {
        timerCallback = null;
      },
    });

    const chart = ChartData.parse(
      JSON.stringify({
        meta: { version: 'Test', song: { title: 'SyncBackupTest', artist: 'A' } },
        time: [{ beat: [0, 0, 1], bpm: 120 }],
        note: [{ beat: [1, 0, 1], x: 128, w: 32 }],
      })
    );
    const state = new EditorState(chart, 'sync_test.mc');

    // Schedule a debounced save (1.2s timer pending, not yet fired)
    state.scheduleSave();
    expect(timerCallback).not.toBeNull();
    expect(storage.length).toBe(0);

    // App closes / backgrounds immediately within 1.2s -> flushPendingSave writes sync backup
    state.flushPendingSave();
    expect(storage.length).toBe(1);

    // On next launch, loadChartOnly and loadSession recover the synchronously backed-up chart
    const restoredOnly = await EditorSessionStorage.loadChartOnly();
    expect(restoredOnly).not.toBeNull();
    expect(restoredOnly?.mcName).toBe('sync_test.mc');
    expect(restoredOnly?.mcText).toContain('SyncBackupTest');

    const restoredSession = await EditorSessionStorage.loadSession();
    expect(restoredSession).not.toBeNull();
    expect(restoredSession?.chart.mcName).toBe('sync_test.mc');

    // Pressing Quit (clearSession) synchronously removes the emergency backup
    await EditorSessionStorage.clearSession();
    expect(storage.length).toBe(0);
    expect(await EditorSessionStorage.loadChartOnly()).toBeNull();
  });
});
