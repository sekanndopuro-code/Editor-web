export function createDemoChartJSON(): string {
  const beat = (m: number, n = 0, d = 1): [number, number, number] => [m, n, d];
  const notes: Record<string, unknown>[] = [];

  for (let i = 0; i < 64; i++) {
    const x = 24 + ((i * 53) % 208);
    notes.push({ beat: beat(i), x, w: 48 });
    if (i % 4 === 2) {
      notes.push({ beat: beat(i, 1, 2), x: 255 - x, w: 40 });
    }
  }

  const segs = [
    { beat: beat(1), x: 40 },
    { beat: beat(2), x: 100 },
    { beat: beat(3), x: 60 },
  ];
  for (let k = 0; k < 4; k++) {
    notes.push({ beat: beat(8 + k * 12), x: 60, w: 48, seg: segs });
  }

  notes.push({ beat: beat(30), x: 128, w: 200, type: 4 });

  const root = {
    meta: {
      mode: 5,
      version: 'Demo',
      creator: 'demo',
      background: '',
      song: { title: 'Demo Chart', artist: 'Demo', id: 0 },
    },
    time: [
      { beat: beat(0), bpm: 150 },
      { beat: beat(16), bpm: 180 },
      { beat: beat(32), bpm: 120.5 },
      { beat: beat(48), bpm: 200 },
    ],
    effect: [
      { beat: beat(0), scroll: 1.0 },
      { beat: beat(8), scroll: 1.5 },
      { beat: beat(24), scroll: 0.5 },
      { beat: beat(40), jump: 500 },
      { beat: beat(56), scroll: 1.0 },
    ],
    note: notes,
  };

  return JSON.stringify(root);
}
