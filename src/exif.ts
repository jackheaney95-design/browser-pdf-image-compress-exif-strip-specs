/**
 * Pure TypeScript EXIF / TIFF reader and writer plus JPEG (APPn / COM) metadata inspector and stripper.
 * No DOM, no dependencies: runs in the browser, in Bun tests and in Node.
 */

export type MetaGroup = 'EXIF' | 'GPS' | 'Thumbnail' | 'XMP' | 'IPTC' | 'ICC' | 'Comment' | 'Text' | 'Time' | 'Other';

export interface MetaTag {
  group: MetaGroup;
  name: string;
  value: string;
}

export interface GpsPoint {
  lat: number;
  lon: number;
  alt?: number;
}

export interface TiffResult {
  tags: MetaTag[];
  gps: GpsPoint | null;
  orientation: number | null;
}

const IFD0_NAMES: Record<number, string> = {
  0x010e: 'ImageDescription',
  0x010f: 'Make',
  0x0110: 'Model',
  0x0112: 'Orientation',
  0x011a: 'XResolution',
  0x011b: 'YResolution',
  0x0128: 'ResolutionUnit',
  0x0131: 'Software',
  0x0132: 'DateTime',
  0x013b: 'Artist',
  0x0213: 'YCbCrPositioning',
  0x8298: 'Copyright',
  0x8769: 'ExifIFDPointer',
  0x8825: 'GPSInfoIFDPointer',
  0x0201: 'JPEGInterchangeFormat',
  0x0202: 'JPEGInterchangeFormatLength',
  0x0103: 'Compression',
};

const EXIF_NAMES: Record<number, string> = {
  0x829a: 'ExposureTime',
  0x829d: 'FNumber',
  0x8822: 'ExposureProgram',
  0x8827: 'ISOSpeedRatings',
  0x9000: 'ExifVersion',
  0x9003: 'DateTimeOriginal',
  0x9004: 'DateTimeDigitized',
  0x9010: 'OffsetTime',
  0x9011: 'OffsetTimeOriginal',
  0x9201: 'ShutterSpeedValue',
  0x9202: 'ApertureValue',
  0x9204: 'ExposureBiasValue',
  0x9207: 'MeteringMode',
  0x9209: 'Flash',
  0x920a: 'FocalLength',
  0x927c: 'MakerNote',
  0x9286: 'UserComment',
  0xa001: 'ColorSpace',
  0xa002: 'PixelXDimension',
  0xa003: 'PixelYDimension',
  0xa405: 'FocalLengthIn35mmFilm',
  0xa430: 'CameraOwnerName',
  0xa431: 'BodySerialNumber',
  0xa432: 'LensSpecification',
  0xa433: 'LensMake',
  0xa434: 'LensModel',
  0xa435: 'LensSerialNumber',
  0xa420: 'ImageUniqueID',
};

const GPS_NAMES: Record<number, string> = {
  0x00: 'GPSVersionID',
  0x01: 'GPSLatitudeRef',
  0x02: 'GPSLatitude',
  0x03: 'GPSLongitudeRef',
  0x04: 'GPSLongitude',
  0x05: 'GPSAltitudeRef',
  0x06: 'GPSAltitude',
  0x07: 'GPSTimeStamp',
  0x10: 'GPSImgDirectionRef',
  0x11: 'GPSImgDirection',
  0x12: 'GPSMapDatum',
  0x1d: 'GPSDateStamp',
};

/** Byte size of one value of each TIFF field type (1..12). */
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

type Raw = number[] | string | Uint8Array;

interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  value: Raw;
}

function ascii(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) {
    if (b === 0) break;
    s += String.fromCharCode(b);
  }
  return s.trim();
}

function readIfd(view: DataView, start: number, le: boolean): { entries: IfdEntry[]; next: number } | null {
  if (start < 8 || start + 2 > view.byteLength) return null;
  const n = view.getUint16(start, le);
  if (n > 1000 || start + 2 + n * 12 + 4 > view.byteLength) return null;
  const entries: IfdEntry[] = [];
  for (let i = 0; i < n; i++) {
    const p = start + 2 + i * 12;
    const tag = view.getUint16(p, le);
    const type = view.getUint16(p + 2, le);
    const count = view.getUint32(p + 4, le);
    const size = TYPE_SIZE[type];
    if (!size || count > 1_000_000) continue;
    const bytes = size * count;
    const off = bytes <= 4 ? p + 8 : view.getUint32(p + 8, le);
    if (off + bytes > view.byteLength) continue;
    const u8 = new Uint8Array(view.buffer, view.byteOffset + off, bytes);
    let value: Raw;
    if (type === 2) value = ascii(u8);
    else if (type === 1 || type === 6 || type === 7) value = u8.slice();
    else {
      const arr: number[] = [];
      for (let k = 0; k < Math.min(count, 64); k++) {
        const q = off + k * size;
        if (type === 3) arr.push(view.getUint16(q, le));
        else if (type === 8) arr.push(view.getInt16(q, le));
        else if (type === 4) arr.push(view.getUint32(q, le));
        else if (type === 9) arr.push(view.getInt32(q, le));
        else if (type === 5) {
          const d = view.getUint32(q + 4, le);
          arr.push(d ? view.getUint32(q, le) / d : 0);
        } else if (type === 10) {
          const d = view.getInt32(q + 4, le);
          arr.push(d ? view.getInt32(q, le) / d : 0);
        } else if (type === 11) arr.push(view.getFloat32(q, le));
        else if (type === 12) arr.push(view.getFloat64(q, le));
      }
      value = arr;
    }
    entries.push({ tag, type, count, value });
  }
  return { entries, next: view.getUint32(start + 2 + n * 12, le) };
}

function fmt(v: Raw): string {
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) {
    const text = ascii(v);
    return /^[\x20-\x7e]{2,}$/.test(text) ? text : `${v.length} bytes`;
  }
  return v.map((x) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 10000) / 10000))).join(', ');
}

/** Degrees/minutes/seconds rationals + N/S/E/W ref -> signed decimal degrees. */
export function dmsToDecimal(dms: number[], ref: string): number {
  const [d = 0, m = 0, s = 0] = dms;
  const v = d + m / 60 + s / 3600;
  return /^[SW]/i.test(ref) ? -v : v;
}

/** Decimal degrees -> [deg, min, sec] with seconds rounded to 1/10000. */
export function decimalToDms(value: number): [number, number, number] {
  const a = Math.abs(value);
  const d = Math.floor(a);
  const mFloat = (a - d) * 60;
  const m = Math.floor(mFloat);
  const s = Math.round((mFloat - m) * 60 * 10000) / 10000;
  return [d, m, s];
}

/** Parse a TIFF structure (the body of an EXIF APP1 segment after "Exif\0\0", or a PNG eXIf / WebP EXIF chunk). */
export function parseTiff(data: Uint8Array): TiffResult {
  const out: TiffResult = { tags: [], gps: null, orientation: null };
  if (data.length < 8) return out;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const bo = view.getUint16(0, false);
  if (bo !== 0x4949 && bo !== 0x4d4d) return out;
  const le = bo === 0x4949;
  if (view.getUint16(2, le) !== 42) return out;
  const seen = new Set<number>();
  const walk = (offset: number, names: Record<number, string>, group: MetaGroup): IfdEntry[] => {
    if (seen.has(offset)) return [];
    seen.add(offset);
    const ifd = readIfd(view, offset, le);
    if (!ifd) return [];
    for (const e of ifd.entries) {
      if (e.tag === 0x8769 || e.tag === 0x8825) continue;
      out.tags.push({ group, name: names[e.tag] ?? `Tag 0x${e.tag.toString(16).padStart(4, '0')}`, value: fmt(e.value) });
    }
    return ifd.entries;
  };
  const ifd0Off = view.getUint32(4, le);
  const ifd0 = walk(ifd0Off, IFD0_NAMES, 'EXIF');
  const orient = ifd0.find((e) => e.tag === 0x0112);
  if (orient && Array.isArray(orient.value)) out.orientation = orient.value[0] ?? null;
  const exifPtr = ifd0.find((e) => e.tag === 0x8769);
  if (exifPtr && Array.isArray(exifPtr.value)) walk(exifPtr.value[0], EXIF_NAMES, 'EXIF');
  const gpsPtr = ifd0.find((e) => e.tag === 0x8825);
  if (gpsPtr && Array.isArray(gpsPtr.value)) {
    const g = walk(gpsPtr.value[0], GPS_NAMES, 'GPS');
    const get = (t: number) => g.find((e) => e.tag === t)?.value;
    const lat = get(2);
    const lon = get(4);
    if (Array.isArray(lat) && Array.isArray(lon)) {
      const point: GpsPoint = { lat: dmsToDecimal(lat, String(get(1) ?? 'N')), lon: dmsToDecimal(lon, String(get(3) ?? 'E')) };
      const alt = get(6);
      if (Array.isArray(alt) && alt.length) {
        const ref = get(5);
        point.alt = ref instanceof Uint8Array && ref[0] === 1 ? -alt[0] : alt[0];
      }
      out.gps = point;
    }
  }
  // IFD1 = embedded thumbnail.
  const ifd0Info = readIfd(view, ifd0Off, le);
  if (ifd0Info && ifd0Info.next) walk(ifd0Info.next, IFD0_NAMES, 'Thumbnail');
  return out;
}

/* ------------------------------------------------------------------ JPEG ------------------------------------------------------------------ */

export interface JpegSegment {
  marker: number;
  /** Offset of the 0xFF marker byte. */
  offset: number;
  /** Total bytes including the 2-byte marker and 2-byte length (0 length for SOI / standalone markers). */
  size: number;
  /** Segment payload (after the length field). */
  data: Uint8Array;
}

export function isJpeg(b: Uint8Array): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/** Lists header segments from SOI up to and including SOS. Entropy-coded data after SOS is not walked. */
export function listJpegSegments(b: Uint8Array): { segments: JpegSegment[]; scanStart: number } {
  if (!isJpeg(b)) throw new Error('Not a JPEG (missing FFD8 start-of-image marker)');
  const segments: JpegSegment[] = [{ marker: 0xd8, offset: 0, size: 2, data: new Uint8Array() }];
  let p = 2;
  while (p < b.length) {
    if (b[p] !== 0xff) throw new Error(`Corrupt JPEG: expected a marker at byte ${p}`);
    while (b[p] === 0xff && p < b.length) p++; // fill bytes
    const marker = b[p];
    const start = p - 1;
    p++;
    if (marker === 0xd9) {
      segments.push({ marker, offset: start, size: 2, data: new Uint8Array() });
      return { segments, scanStart: start };
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      segments.push({ marker, offset: start, size: 2, data: new Uint8Array() });
      continue;
    }
    if (p + 2 > b.length) throw new Error('Corrupt JPEG: truncated segment length');
    const len = (b[p] << 8) | b[p + 1];
    if (len < 2 || p + len > b.length) throw new Error(`Corrupt JPEG: bad segment length at byte ${start}`);
    const seg: JpegSegment = { marker, offset: start, size: len + 2, data: b.subarray(p + 2, p + len) };
    segments.push(seg);
    p += len;
    if (marker === 0xda) return { segments, scanStart: p };
  }
  throw new Error('Corrupt JPEG: no start-of-scan marker');
}

const startsWith = (d: Uint8Array, sig: string) => d.length >= sig.length && [...sig].every((c, i) => d[i] === c.charCodeAt(0));

export const EXIF_SIG = 'Exif\0\0';
export const XMP_SIG = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT_SIG = 'http://ns.adobe.com/xmp/extension/\0';

export interface MetadataReport {
  format: 'jpeg' | 'png' | 'webp' | 'unknown';
  tags: MetaTag[];
  gps: GpsPoint | null;
  orientation: number | null;
  /** Human-readable list of the metadata containers found (APP1 EXIF, tEXt, ...). */
  containers: string[];
}

/** Reads every metadata container in a JPEG: EXIF (incl. GPS + thumbnail), XMP, IPTC (APP13), ICC (APP2), comments, other APPn. */
export function readJpegMetadata(b: Uint8Array): MetadataReport {
  const rep: MetadataReport = { format: 'jpeg', tags: [], gps: null, orientation: null, containers: [] };
  const { segments } = listJpegSegments(b);
  for (const s of segments) {
    const m = s.marker;
    if (m === 0xe1 && startsWith(s.data, EXIF_SIG)) {
      const t = parseTiff(s.data.subarray(6));
      rep.tags.push(...t.tags);
      rep.gps ??= t.gps;
      rep.orientation ??= t.orientation;
      rep.containers.push('APP1 EXIF');
    } else if (m === 0xe1 && (startsWith(s.data, XMP_SIG) || startsWith(s.data, XMP_EXT_SIG))) {
      const xml = new TextDecoder().decode(s.data.subarray(s.data.indexOf(0) + 1));
      rep.tags.push({ group: 'XMP', name: 'XMP packet', value: `${xml.length} characters${/GPS/i.test(xml) ? ' (contains GPS)' : ''}` });
      rep.containers.push('APP1 XMP');
    } else if (m === 0xe2 && startsWith(s.data, 'ICC_PROFILE\0')) {
      rep.tags.push({ group: 'ICC', name: 'ICC colour profile', value: `${s.data.length - 14} bytes` });
      rep.containers.push('APP2 ICC');
    } else if (m === 0xed) {
      rep.tags.push({ group: 'IPTC', name: 'Photoshop / IPTC block', value: `${s.data.length} bytes` });
      rep.containers.push('APP13 IPTC');
    } else if (m === 0xfe) {
      rep.tags.push({ group: 'Comment', name: 'JPEG comment', value: ascii(s.data).slice(0, 120) || `${s.data.length} bytes` });
      rep.containers.push('COM');
    } else if (m >= 0xe1 && m <= 0xef && m !== 0xee) {
      rep.tags.push({ group: 'Other', name: `APP${m - 0xe0} segment`, value: ascii(s.data.subarray(0, 24)) || `${s.data.length} bytes` });
      rep.containers.push(`APP${m - 0xe0}`);
    } else if (m === 0xe0 && !startsWith(s.data, 'JFIF\0')) {
      rep.tags.push({ group: 'Other', name: 'APP0 extension', value: ascii(s.data.subarray(0, 8)) || `${s.data.length} bytes` });
      rep.containers.push('APP0 ext');
    }
  }
  return rep;
}

/**
 * Losslessly removes every metadata segment from a JPEG (EXIF + GPS + thumbnail, XMP, ICC, IPTC, comments, other APPn)
 * while keeping the image data byte-for-byte. Keeps APP0 JFIF (density) and APP14 Adobe (needed to decode colour correctly).
 */
export function stripJpegMetadata(b: Uint8Array): Uint8Array {
  const { segments, scanStart } = listJpegSegments(b);
  const keep = segments.filter((s) => {
    const m = s.marker;
    if (m === 0xfe) return false;
    if (m === 0xe0) return startsWith(s.data, 'JFIF\0');
    if (m === 0xee) return startsWith(s.data, 'Adobe');
    if (m >= 0xe1 && m <= 0xef) return false;
    return true;
  });
  const head = keep.reduce((n, s) => n + s.size, 0);
  const out = new Uint8Array(head + (b.length - scanStart));
  let o = 0;
  for (const s of keep) {
    out.set(b.subarray(s.offset, s.offset + s.size), o);
    o += s.size;
  }
  out.set(b.subarray(scanStart), o);
  return out;
}

/* --------------------------------------------------------------- EXIF writer --------------------------------------------------------------- */

export interface ExifFields {
  make?: string;
  model?: string;
  software?: string;
  /** "YYYY:MM:DD HH:MM:SS" */
  dateTime?: string;
  artist?: string;
  lensModel?: string;
  orientation?: number;
  gps?: GpsPoint;
}

interface WEntry {
  tag: number;
  type: number;
  data: Uint8Array;
  count: number;
}

function enc(le: boolean) {
  const u16 = (v: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, le);
    return b;
  };
  const u32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, le);
    return b;
  };
  return { u16, u32 };
}

function asciiEntry(tag: number, s: string): WEntry {
  const data = new TextEncoder().encode(`${s}\0`);
  return { tag, type: 2, data, count: data.length };
}

function rationalEntry(tag: number, values: number[], le: boolean, denom = 10000): WEntry {
  const data = new Uint8Array(values.length * 8);
  const dv = new DataView(data.buffer);
  values.forEach((v, i) => {
    dv.setUint32(i * 8, Math.round(v * denom), le);
    dv.setUint32(i * 8 + 4, denom, le);
  });
  return { tag, type: 5, data, count: values.length };
}

function ifdSize(entries: WEntry[]): number {
  let s = 2 + entries.length * 12 + 4;
  for (const e of entries) if (e.data.length > 4) s += e.data.length + (e.data.length & 1);
  return s;
}

function writeIfd(entries: WEntry[], at: number, le: boolean): Uint8Array {
  const { u16, u32 } = enc(le);
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  const out = new Uint8Array(ifdSize(sorted));
  out.set(u16(sorted.length), 0);
  let dataOff = 2 + sorted.length * 12 + 4;
  sorted.forEach((e, i) => {
    const p = 2 + i * 12;
    out.set(u16(e.tag), p);
    out.set(u16(e.type), p + 2);
    out.set(u32(e.count), p + 4);
    if (e.data.length <= 4) out.set(e.data, p + 8);
    else {
      out.set(u32(at + dataOff), p + 8);
      out.set(e.data, dataOff);
      dataOff += e.data.length + (e.data.length & 1);
    }
  });
  return out; // next-IFD offset stays 0
}

/** Builds a TIFF/EXIF structure with IFD0, an Exif sub-IFD and a GPS sub-IFD. */
export function buildTiff(f: ExifFields, le = true): Uint8Array {
  const { u16, u32 } = enc(le);
  const ifd0: WEntry[] = [];
  if (f.make) ifd0.push(asciiEntry(0x010f, f.make));
  if (f.model) ifd0.push(asciiEntry(0x0110, f.model));
  ifd0.push({ tag: 0x0112, type: 3, data: new Uint8Array([...u16(f.orientation ?? 1), 0, 0]), count: 1 });
  if (f.software) ifd0.push(asciiEntry(0x0131, f.software));
  if (f.dateTime) ifd0.push(asciiEntry(0x0132, f.dateTime));
  if (f.artist) ifd0.push(asciiEntry(0x013b, f.artist));
  const exif: WEntry[] = [{ tag: 0x9000, type: 7, data: new TextEncoder().encode('0232'), count: 4 }];
  if (f.dateTime) exif.push(asciiEntry(0x9003, f.dateTime), asciiEntry(0x9004, f.dateTime));
  if (f.lensModel) exif.push(asciiEntry(0xa434, f.lensModel));
  const gps: WEntry[] = [];
  if (f.gps) {
    gps.push({ tag: 0x00, type: 1, data: new Uint8Array([2, 3, 0, 0]), count: 4 });
    gps.push(asciiEntry(0x01, f.gps.lat < 0 ? 'S' : 'N'));
    gps.push(rationalEntry(0x02, decimalToDms(f.gps.lat), le));
    gps.push(asciiEntry(0x03, f.gps.lon < 0 ? 'W' : 'E'));
    gps.push(rationalEntry(0x04, decimalToDms(f.gps.lon), le));
    if (f.gps.alt !== undefined) {
      gps.push({ tag: 0x05, type: 1, data: new Uint8Array([f.gps.alt < 0 ? 1 : 0, 0, 0, 0]), count: 1 });
      gps.push(rationalEntry(0x06, [Math.abs(f.gps.alt)], le, 100));
    }
  }
  // Pointers are placeholders first so IFD0's size is known, then patched with real offsets.
  ifd0.push({ tag: 0x8769, type: 4, data: u32(0), count: 1 });
  if (gps.length) ifd0.push({ tag: 0x8825, type: 4, data: u32(0), count: 1 });
  const ifd0At = 8;
  const exifAt = ifd0At + ifdSize(ifd0);
  const gpsAt = exifAt + ifdSize(exif);
  ifd0.find((e) => e.tag === 0x8769)!.data = u32(exifAt);
  if (gps.length) ifd0.find((e) => e.tag === 0x8825)!.data = u32(gpsAt);
  const parts = [
    new Uint8Array([...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(ifd0At)]),
    writeIfd(ifd0, ifd0At, le),
    writeIfd(exif, exifAt, le),
    ...(gps.length ? [writeIfd(gps, gpsAt, le)] : []),
  ];
  return concat(parts);
}

/** A complete APP1 segment (FFE1 + length + "Exif\0\0" + TIFF). */
export function buildExifApp1(f: ExifFields, le = true): Uint8Array {
  const tiff = buildTiff(f, le);
  const len = 2 + 6 + tiff.length;
  if (len > 0xffff) throw new Error('EXIF block too large for one APP1 segment');
  return concat([new Uint8Array([0xff, 0xe1, len >> 8, len & 255]), new TextEncoder().encode(EXIF_SIG), tiff]);
}

/** Inserts a segment straight after SOI (and after APP0 JFIF if present, as the EXIF spec recommends). */
export function insertJpegSegment(jpeg: Uint8Array, segment: Uint8Array): Uint8Array {
  const { segments } = listJpegSegments(jpeg);
  const app0 = segments[1]?.marker === 0xe0 ? segments[1] : null;
  const at = app0 ? app0.offset + app0.size : 2;
  return concat([jpeg.subarray(0, at), segment, jpeg.subarray(at)]);
}

/** A JPEG comment (COM) segment. */
export function buildComSegment(text: string): Uint8Array {
  const t = new TextEncoder().encode(text);
  const len = t.length + 2;
  return concat([new Uint8Array([0xff, 0xfe, len >> 8, len & 255]), t]);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
