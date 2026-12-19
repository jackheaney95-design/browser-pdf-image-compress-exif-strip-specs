import { describe, expect, test } from 'bun:test';
import { zlibSync } from 'fflate';
import { buildTiff } from '../src/exif';
import { inspectMetadata } from '../src/metadata';
import { insertPngChunks, listPngChunks, listWebpChunks, pngChunk, readPngMetadata, readWebpMetadata, stripPngMetadata, stripWebpMetadata } from '../src/png';
import { makePng } from './helpers';

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...a: Uint8Array[]) => Uint8Array.from(a.flatMap((x) => [...x]));

function webp(chunks: [string, Uint8Array][]): Uint8Array {
  const body = cat(enc('WEBP'), ...chunks.map(([t, d]) => {
    const h = new Uint8Array(8);
    h.set(enc(t), 0);
    new DataView(h.buffer).setUint32(4, d.length, true);
    return cat(h, d, d.length & 1 ? new Uint8Array(1) : new Uint8Array());
  }));
  const riff = new Uint8Array(8);
  riff.set(enc('RIFF'));
  new DataView(riff.buffer).setUint32(4, body.length, true);
  return cat(riff, body);
}

describe('PNG metadata chunks', () => {
  const base = makePng();
  const time = new Uint8Array([0x07, 0xea, 12, 18, 9, 41, 27]);
  const loaded = insertPngChunks(base, [
    pngChunk('tEXt', enc('Author\0Jane Photographer')),
    pngChunk('zTXt', cat(enc('Comment\0'), new Uint8Array([0]), zlibSync(enc('Shot at the Brisbane warehouse')))),
    pngChunk('iTXt', cat(enc('Description\0'), new Uint8Array([0, 0]), enc('en\0Beschreibung\0Unicode caption ✓'))),
    pngChunk('iTXt', cat(enc('XML:com.adobe.xmp\0'), new Uint8Array([1, 0]), enc('\0\0'), zlibSync(enc('<x:xmpmeta/>')))),
    pngChunk('eXIf', buildTiff({ make: 'Apple', model: 'iPhone 15 Pro', gps: { lat: -33.8568, lon: 151.2153 } })),
    pngChunk('tIME', time),
  ]);

  test('lists chunks with valid structure', () => {
    const types = listPngChunks(loaded).map((c) => c.type);
    expect(types[0]).toBe('IHDR');
    expect(types.at(-1)).toBe('IEND');
    expect(types).toEqual(expect.arrayContaining(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'IDAT']));
  });

  test('reads tEXt, inflates zTXt and compressed iTXt, parses eXIf GPS, decodes tIME', () => {
    const rep = readPngMetadata(loaded);
    const v = (n: string) => rep.tags.find((t) => t.name === n)?.value;
    expect(v('tEXt Author')).toBe('Jane Photographer');
    expect(v('zTXt Comment')).toBe('Shot at the Brisbane warehouse');
    expect(v('iTXt Description')).toBe('Unicode caption ✓');
    expect(v('iTXt XML:com.adobe.xmp')).toBe('<x:xmpmeta/>');
    expect(rep.tags.find((t) => t.name === 'iTXt XML:com.adobe.xmp')!.group).toBe('XMP');
    expect(v('Model')).toBe('iPhone 15 Pro');
    expect(rep.gps!.lat).toBeCloseTo(-33.8568, 4);
    expect(v('tIME last modified')).toBe('2026-12-18 09:41:27');
  });

  test('strip removes all metadata chunks, keeps IHDR/IDAT/IEND, re-parse finds 0 tags', () => {
    const clean = stripPngMetadata(loaded);
    expect(readPngMetadata(clean).tags.length).toBe(0);
    expect(inspectMetadata(clean).tags.length).toBe(0);
    expect(listPngChunks(clean).map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(Buffer.from(clean).equals(Buffer.from(base))).toBe(true);
  });

  test('rejects truncated PNGs', () => {
    expect(() => listPngChunks(loaded.subarray(0, 40))).toThrow(/Corrupt PNG/);
    expect(() => listPngChunks(new Uint8Array(20))).toThrow(/Not a PNG/);
  });
});

describe('WebP RIFF metadata', () => {
  test('EXIF / XMP / ICCP chunks are reported; a plain VP8 WebP reports 0 tags', () => {
    const dirty = webp([
      ['VP8X', new Uint8Array(10)],
      ['ICCP', new Uint8Array(21)],
      ['VP8 ', new Uint8Array(30)],
      ['EXIF', cat(enc('Exif\0\0'), buildTiff({ make: 'Sony', gps: { lat: -27.47, lon: 153.02 } }))],
      ['XMP ', enc('<x:xmpmeta/>')],
    ]);
    expect(listWebpChunks(dirty).map((c) => c.type)).toEqual(['VP8X', 'ICCP', 'VP8 ', 'EXIF', 'XMP ']);
    const rep = readWebpMetadata(dirty);
    expect(rep.containers).toEqual(['ICCP', 'EXIF', 'XMP']);
    expect(rep.gps!.lat).toBeCloseTo(-27.47, 2);
    expect(inspectMetadata(webp([['VP8 ', new Uint8Array(30)]])).tags.length).toBe(0);
  });

  test('strip removes ICCP / EXIF / XMP, clears VP8X flags, fixes the RIFF size and keeps image chunks', () => {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x20 | 0x10 | 0x08 | 0x04; // ICC + alpha + EXIF + XMP
    const img = Uint8Array.from({ length: 31 }, (_, i) => i);
    const dirty = webp([
      ['VP8X', vp8x],
      ['ICCP', new Uint8Array(456)],
      ['ALPH', new Uint8Array(5)],
      ['VP8 ', img],
      ['EXIF', cat(enc('Exif\0\0'), buildTiff({ make: 'Sony' }))],
      ['XMP ', enc('<x:xmpmeta/>')],
    ]);
    const clean = stripWebpMetadata(dirty);
    expect(listWebpChunks(clean).map((c) => c.type)).toEqual(['VP8X', 'ALPH', 'VP8 ']);
    expect(listWebpChunks(clean)[0].data[0]).toBe(0x10);
    expect([...listWebpChunks(clean)[2].data]).toEqual([...img]);
    expect(new DataView(clean.buffer).getUint32(4, true)).toBe(clean.length - 8);
    expect(inspectMetadata(clean).tags.length).toBe(0);
  });
});
