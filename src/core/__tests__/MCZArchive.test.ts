import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { ChartData } from '../ChartModel';
import { detectFileKind, exportMCZBlob, pickMediaForChart, unpackMCZ } from '../MCZArchive';

describe('detectFileKind', () => {
  it('classifies chart, archive, audio, and image files accurately', () => {
    expect(detectFileKind('chart.mc')).toBe('mc');
    expect(detectFileKind('pack.MCZ')).toBe('mcz');
    expect(detectFileKind('song.ogg')).toBe('audio');
    expect(detectFileKind('bg.webp')).toBe('image');
    expect(detectFileKind('unknown.bin', 'audio/mpeg')).toBe('audio');
    expect(detectFileKind('unknown.bin', 'image/png')).toBe('image');
  });

  it('does not misclassify extensionless filenames as chart/media files', () => {
    expect(detectFileKind('mc')).toBeNull();
    expect(detectFileKind('ogg')).toBeNull();
    expect(detectFileKind('png')).toBeNull();
    expect(detectFileKind('.mc')).toBeNull();
  });
});

describe('MCZArchive export & unpack', () => {
  it('round-trips chart, audio, and background through exportMCZBlob and unpackMCZ', async () => {
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { version: 'Normal', creator: 'Author', background: 'bg.jpg', song: { title: 'My Song' } },
        time: [{ beat: [0, 0, 1], bpm: 150 }],
        note: [
          { beat: [1, 0, 1], x: 64, w: 64 },
          { beat: [0, 0, 1], sound: 'music.ogg', vol: 100, offset: 0, type: 1 },
        ],
      })
    );
    const audioBytes = new Uint8Array([1, 2, 3, 4]);
    const bgBytes = new Uint8Array([9, 8, 7]);

    const { blob, fileName } = await exportMCZBlob({
      chart,
      mcName: 'normal.mc',
      audioData: audioBytes,
      bgData: bgBytes,
    });
    expect(fileName).toBe('My Song.mcz');

    const unpacked = await unpackMCZ(await blob.arrayBuffer(), fileName);
    expect(unpacked.charts).toHaveLength(1);
    expect(unpacked.charts[0].name).toBe('normal.mc');
    expect(unpacked.charts[0].label).toBe('Normal  by Author');
    expect(Array.from(unpacked.files.get('music.ogg') ?? [])).toEqual([1, 2, 3, 4]);
    expect(Array.from(unpacked.files.get('bg.jpg') ?? [])).toEqual([9, 8, 7]);

    const picked = pickMediaForChart(unpacked.charts[0].text, unpacked.fileNames);
    expect(picked).toEqual({ audioName: 'music.ogg', imageName: 'bg.jpg' });
  });

  it('sanitizes Zip Slip traversal paths on exportMCZBlob', async () => {
    const chart = ChartData.parse(
      JSON.stringify({
        meta: { background: '../../evil/bg.png', song: { title: '../bad/title:name' } },
        time: [{ beat: [0, 0, 1], bpm: 120 }],
        note: [{ beat: [0, 0, 1], sound: '../../../etc/passwd.ogg', vol: 100, offset: 0, type: 1 }],
      })
    );

    const { blob, fileName } = await exportMCZBlob({
      chart,
      mcName: '../../escape/chart.mc',
      audioData: new Uint8Array([1, 2]),
      bgData: new Uint8Array([3, 4]),
    });

    expect(fileName).not.toContain('/');
    expect(fileName).not.toContain(':');

    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const paths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);
    expect(paths.length).toBe(3);
    for (const p of paths) {
      expect(p).not.toContain('..');
      expect(p.startsWith('/')).toBe(false);
      // Every file must sit cleanly inside the single top-level folder ("chart/<leaf>")
      expect(p.split('/').length).toBe(2);
    }
    expect(paths).toContain('chart/chart.mc');
    expect(paths).toContain('chart/passwd.ogg');
    expect(paths).toContain('chart/bg.png');
  });

  it('ignores macOS junk and traversal entries on unpackMCZ and matches media case-insensitively', async () => {
    const zip = new JSZip();
    zip.file('__MACOSX/._song.mc', 'junk');
    zip.file('folder/.DS_Store', 'junk');
    zip.file('folder/Song.OGG', new Uint8Array([5, 6]));
    zip.file(
      'folder/test.mc',
      JSON.stringify({
        time: [{ beat: [0, 0, 1], bpm: 120 }],
        note: [{ beat: [0, 0, 1], sound: 'song.ogg', type: 1 }],
      })
    );

    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    const unpacked = await unpackMCZ(buf, 'pack.mcz');
    expect(unpacked.fileNames).toEqual(['Song.OGG', 'test.mc']);
    expect(pickMediaForChart(unpacked.charts[0].text, unpacked.fileNames)).toEqual({
      audioName: 'Song.OGG',
      imageName: null,
    });
  });
});
