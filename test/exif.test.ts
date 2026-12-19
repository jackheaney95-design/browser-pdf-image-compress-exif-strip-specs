import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  buildComSegment,
  buildExifApp1,
  buildTiff,
  decimalToDms,
  dmsToDecimal,
  insertJpegSegment,
  listJpegSegments,
  parseTiff,
  readJpegMetadata,
  stripJpegMetadata,
} from '../src/exif';
import { headline, inspectMetadata, sniff, stripMetadata } from '../src/metadata';
import { SAMPLE_EXIF } from '../src/sampleMeta';

const tiny = new Uint8Array(readFileSync(new URL('./fixtures/tiny.jpg', import.meta.url)));
const BRISBANE = { lat: -27.4698, lon: 153.0251, alt: 28 };
const fields = { make: 'Sony', model: 'ILCE-7M4', software: 'ShrinkDrop sample generator 1.0', dateTime: '2026:12:18 09:41:27', lensModel: 'FE 24-70mm F2.8 GM II', gps: BRISBANE };

describe('GPS maths', () => {
  test('decimal <-> DMS round trip with hemisphere refs', () => {
    expect(decimalToDms(-27.4698)).toEqual([27, 28, 11.28]);
    expect(dmsToDecimal([27, 28, 11.28], 'S')).toBeCloseTo(-27.4698, 6);
    expect(dmsToDecimal([153, 1, 30.36], 'E')).toBeCloseTo(153.0251, 6);
    expect(dmsToDecimal([74, 0, 21.6], 'W')).toBeCloseTo(-74.006, 6);
  });
});

describe('EXIF writer + TIFF parser', () => {
  for (const le of [true, false]) {
    test(`${le ? 'little' : 'big'}-endian TIFF round trip: camera, software, dates, lens and GPS`, () => {
      const t = parseTiff(buildTiff(fields, le));
      const get = (n: string) => t.tags.find((x) => x.name === n)?.value;
      expect(get('Make')).toBe('Sony');
      expect(get('Model')).toBe('ILCE-7M4');
      expect(get('Software')).toBe('ShrinkDrop sample generator 1.0');
      expect(get('DateTime')).toBe('2026:12:18 09:41:27');
      expect(get('DateTimeOriginal')).toBe('2026:12:18 09:41:27');
      expect(get('LensModel')).toBe('FE 24-70mm F2.8 GM II');
      expect(get('GPSLatitudeRef')).toBe('S');
      expect(get('GPSLongitudeRef')).toBe('E');
      expect(t.gps!.lat).toBeCloseTo(-27.4698, 4);
      expect(t.gps!.lon).toBeCloseTo(153.0251, 4);
      expect(t.gps!.alt).toBe(28);
      expect(t.orientation).toBe(1);
      expect(t.tags.filter((x) => x.group === 'GPS').length).toBeGreaterThanOrEqual(6);
    });
  }

  test('rejects garbage without throwing', () => {
    expect(parseTiff(new Uint8Array([1, 2, 3])).tags).toEqual([]);
    expect(parseTiff(new Uint8Array(32)).tags).toEqual([]);
    const bad = buildTiff(fields);
    new DataView(bad.buffer).setUint32(4, 999999, true);
    expect(parseTiff(bad).tags).toEqual([]);
  });
});

describe('JPEG APP1 / COM inspector and stripper', () => {
  const withExif = insertJpegSegment(tiny, buildExifApp1(fields));
  const xmp = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><exif:GPSLatitude>27,28S</exif:GPSLatitude></x:xmpmeta>');
  const xmpSeg = new Uint8Array([0xff, 0xe1, (xmp.length + 2) >> 8, (xmp.length + 2) & 255, ...xmp]);
  const loaded = insertJpegSegment(insertJpegSegment(withExif, xmpSeg), buildComSegment('Shot for client X'));

  test('segments are listed from SOI to SOS and the APP1 lands after JFIF', () => {
    const { segments } = listJpegSegments(withExif);
    expect(segments[0].marker).toBe(0xd8);
    expect(segments[1].marker).toBe(0xe0);
    expect(segments[2].marker).toBe(0xe1);
    expect(segments.at(-1)!.marker).toBe(0xda);
  });

  test('reads EXIF, GPS, XMP and comments', () => {
    const rep = readJpegMetadata(loaded);
    expect(rep.gps!.lat).toBeCloseTo(-27.4698, 4);
    expect(rep.containers).toEqual(expect.arrayContaining(['APP1 EXIF', 'APP1 XMP', 'COM']));
    expect(rep.tags.find((t) => t.group === 'XMP')!.value).toContain('contains GPS');
    expect(rep.tags.some((t) => t.value === 'Shot for client X')).toBe(true);
    const h = headline(rep);
    expect(h.map((r) => r.label)).toEqual(expect.arrayContaining(['GPS location', 'Camera', 'Software', 'Date taken', 'Lens']));
    expect(h.find((r) => r.label === 'Camera')!.value).toBe('Sony ILCE-7M4');
  });

  test('ffmpeg-made fixture carries a COM comment that counts as metadata', () => {
    expect(readJpegMetadata(tiny).tags.length).toBe(1);
  });

  test('strip removes every metadata segment, keeps image data byte-identical, and the re-parse finds 0 tags', () => {
    const clean = stripJpegMetadata(loaded);
    expect(readJpegMetadata(clean).tags).toEqual([]);
    expect(inspectMetadata(clean).tags.length).toBe(0);
    const scan = (b: Uint8Array) => b.subarray(listJpegSegments(b).scanStart);
    expect(Buffer.from(scan(clean)).equals(Buffer.from(scan(loaded)))).toBe(true);
    expect(clean.length).toBeLessThan(loaded.length);
    expect(Buffer.from(clean).includes(Buffer.from('ILCE-7M4'))).toBe(false);
    expect(Buffer.from(clean).includes(Buffer.from('JFIF'))).toBe(true);
    expect(stripMetadata(loaded)).toEqual(clean);
  });

  test('rejects non-JPEG and truncated input', () => {
    expect(() => listJpegSegments(new Uint8Array([1, 2, 3, 4]))).toThrow(/Not a JPEG/);
    expect(() => listJpegSegments(loaded.subarray(0, 30))).toThrow(/Corrupt/);
  });

  test('sample EXIF block is a realistic Brisbane Sony ILCE-7M4 photo', () => {
    const rep = readJpegMetadata(insertJpegSegment(tiny, buildExifApp1(SAMPLE_EXIF)));
    expect(rep.gps!.lat).toBeCloseTo(-27.47, 1);
    expect(rep.gps!.lon).toBeCloseTo(153.02, 1);
    expect(rep.tags.find((t) => t.name === 'Model')!.value).toBe('ILCE-7M4');
    expect(rep.tags.length).toBeGreaterThanOrEqual(15);
  });

  test('format sniffing', () => {
    expect(sniff(tiny)).toBe('jpeg');
    expect(sniff(new TextEncoder().encode('%PDF-1.7\n'))).toBe('pdf');
    expect(sniff(new Uint8Array(10))).toBe('unknown');
  });
});

describe('encoder ICC profile', () => {
  test('an APP2 ICC_PROFILE segment (as Chrome adds to canvas JPEGs) is reported and removed losslessly', () => {
    const icc = new Uint8Array([...new TextEncoder().encode('ICC_PROFILE\0'), 1, 1, ...new Uint8Array(456)]);
    const seg = new Uint8Array([0xff, 0xe2, (icc.length + 2) >> 8, (icc.length + 2) & 255, ...icc]);
    const withIcc = insertJpegSegment(stripJpegMetadata(tiny), seg);
    expect(readJpegMetadata(withIcc).tags).toEqual([{ group: 'ICC', name: 'ICC colour profile', value: '456 bytes' }]);
    expect(readJpegMetadata(stripMetadata(withIcc)).tags.length).toBe(0);
  });
});
