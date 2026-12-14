import { describe, expect, it } from 'vitest';
import { BUILTIN_PLUGINS } from '../BuiltinPlugins';
import { PluginBridgeWorker } from '../PluginBridgeWorker';
import { PluginStore } from '../PluginStore';
import type { PluginSnapshot } from '../PluginTypes';

function makeSnapshot(): PluginSnapshot {
  return {
    times: [{ beat: [0, 0, 1], bpm: 120 }],
    notes: [
      { id: 1, beat: [1, 0, 1], x: 64, w: 40, type: 0, segs: [{ beat: [1, 0, 1], x: 20 }], extra: {} },
      { id: 2, beat: [3, 0, 1], x: 128, w: 40, type: 0, segs: [], extra: {} },
    ],
    effects: [],
    selectedIDs: [1],
    orderIDs: [1],
    currentBeat: 0,
    currentSec: 0,
    divide: 4,
    widthUnits: 40,
    gridLines: 4,
    meta: { song: { title: 'Test Song' } },
  };
}

describe('Plugin optimizations (Phase 5)', () => {
  it('ships built-in join_end_to_start.lua with bulk DeleteNotes support', () => {
    const plugin = BUILTIN_PLUGINS.find((p) => p.fileName === 'join_end_to_start.lua');
    expect(plugin).toBeDefined();
    expect(plugin!.source).toContain('Editor.DeleteNotes');
    expect(plugin!.source).toContain('Editor:DeleteNotes');
  });

  it('matches handleDirect() and handle() JSON bridge outputs', () => {
    const b1 = new PluginBridgeWorker(makeSnapshot(), 'test', {});
    const b2 = new PluginBridgeWorker(makeSnapshot(), 'test', {});

    expect(b1.handleDirect('noteCount', [])).toBe(2);
    expect(JSON.parse(b2.handle('noteCount', '[]'))[0]).toBe(2);

    expect(b1.handleDirect('noteX', ['1'])).toBe(64);
    expect(JSON.parse(b2.handle('noteX', '["1"]'))[0]).toBe(64);

    const added1 = b1.handleDirect('addNote', [2, 0, 1, 100, 32, 1]);
    const added2 = JSON.parse(b2.handle('addNote', '[2,0,1,100,32,1]'))[0];
    expect(added1).toBe(added2);
    expect(b1.handleDirect('noteCount', [])).toBe(3);
  });

  it('caps plugin log output at 64KB with a single truncation notice', () => {
    const emitted: string[] = [];
    const bridge = new PluginBridgeWorker(makeSnapshot(), 'logTest', {
      onLog: (chunk) => emitted.push(chunk),
    });
    const chunk = 'A'.repeat(10_000);
    for (let i = 0; i < 12; i++) {
      bridge.handleDirect('log', [chunk]);
    }
    const log = bridge.takeLog();
    expect(log.length).toBeLessThan(70_000);
    expect(log).toContain('ログが長すぎるため以降を省略しました');
    expect(emitted.join('')).toBe(log);
  });

  it('produces deterministic PluginStore source hashes', () => {
    const h1 = PluginStore.hashPluginSource('PluginName = "A"');
    const h2 = PluginStore.hashPluginSource('PluginName = "A"');
    const h3 = PluginStore.hashPluginSource('PluginName = "B"');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});
