/**
 * Pure TypeScript PNG chunk reader / metadata stripper (tEXt, zTXt, iTXt, eXIf, tIME, iCCP) and WebP RIFF
 * metadata reader (EXIF, XMP, ICCP). zTXt / compressed iTXt are inflated with fflate (bundled, no CDN).
 */
import { unzlibSync } from 'fflate';
import { concat, parseTiff, type MetadataReport, type MetaTag } from './exif';

export const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
/** Ancillary chunks that carry metadata rather than pixels or colour handling. */
export const PNG_META_CHUNKS = ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'iCCP'];

export interface PngChunk {
  type: string;
  offset: number;
  length: number;
  data: Uint8Array;
}

export function isPng(b: Uint8Array): boolean {
  return b.length > 8 && PNG_SIG.every((v, i) => b[i] === v);
}

export function listPngChunks(b: Uint8Array): PngChunk[] {
  if (!isPng(b)) throw new Error('Not a PNG (bad signature)');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: PngChunk[] = [];
  let p = 8;
  while (p + 12 <= b.length) {
    const length = dv.getUint32(p);
    if (p + 12 + length > b.length) throw new Error(`Corrupt PNG: chunk at byte ${p} runs past the end`);
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    out.push({ type, offset: p, length, data: b.subarray(p + 8, p + 8 + length) });
    p += 12 + length;
    if (type === 'IEND') return out;
  }
  throw new Error('Corrupt PNG: missing IEND chunk (truncated file)');
}

const latin1 = (u: Uint8Array) => Array.from(u, (c) => String.fromCharCode(c)).join('');

function textChunk(c: PngChunk): MetaTag {
  const d = c.data;
  const z = d.indexOf(0);
  const keyword = latin1(d.subarray(0, z < 0 ? d.length : z));
  let value = '';
  try {
    if (c.type === 'tEXt') value = latin1(d.subarray(z + 1));
    else if (c.type === 'zTXt') value = latin1(unzlibSync(d.subarray(z + 2)));
    else {
      // iTXt: keyword \0 compressionFlag method language \0 translated \0 text
      const flag = d[z + 1];
      let q = z + 3;
      q = d.indexOf(0, q) + 1; // language tag
      q = d.indexOf(0, q) + 1; // translated keyword
      const body = d.subarray(q);
      value = new TextDecoder().decode(flag ? unzlibSync(body) : body);
    }
  } catch {
    value = `${d.length} bytes (unreadable)`;
  }
  const short = value.length > 120 ? `${value.slice(0, 117)}…` : value;
  return { group: /XML:com\.adobe\.xmp/.test(keyword) ? 'XMP' : 'Text', name: `${c.type} ${keyword}`, value: short };
}

export function readPngMetadata(b: Uint8Array): MetadataReport {
  const rep: MetadataReport = { format: 'png', tags: [], gps: null, orientation: null, containers: [] };
  for (const c of listPngChunks(b)) {
    if (!PNG_META_CHUNKS.includes(c.type)) continue;
    rep.containers.push(c.type);
    if (c.type === 'eXIf') {
      const t = parseTiff(c.data);
      rep.tags.push(...t.tags);
      rep.gps ??= t.gps;
      rep.orientation ??= t.orientation;
    } else if (c.type === 'tIME') {
      const dv = new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength);
      const p2 = (n: number) => String(n).padStart(2, '0');
      rep.tags.push({ group: 'Time', name: 'tIME last modified', value: c.length >= 7 ? `${dv.getUint16(0)}-${p2(c.data[2])}-${p2(c.data[3])} ${p2(c.data[4])}:${p2(c.data[5])}:${p2(c.data[6])}` : '?' });
    } else if (c.type === 'iCCP') {
      rep.tags.push({ group: 'ICC', name: 'iCCP colour profile', value: latin1(c.data.subarray(0, Math.max(0, c.data.indexOf(0)))) || `${c.length} bytes` });
    } else rep.tags.push(textChunk(c));
  }
  return rep;
}

/** Removes every metadata chunk (tEXt, zTXt, iTXt, eXIf, tIME, iCCP) and keeps all other chunks byte-for-byte. */
export function stripPngMetadata(b: Uint8Array): Uint8Array {
  const keep = listPngChunks(b).filter((c) => !PNG_META_CHUNKS.includes(c.type));
  return concat([b.subarray(0, 8), ...keep.map((c) => b.subarray(c.offset, c.offset + 12 + c.length))]);
}

/* ----------------------------------------------------------- PNG chunk writer (tests, CC0 specs) ----------------------------------------------------------- */

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of buf) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Inserts chunks right after IHDR. */
export function insertPngChunks(png: Uint8Array, chunks: Uint8Array[]): Uint8Array {
  const ihdr = listPngChunks(png)[0];
  const at = ihdr.offset + 12 + ihdr.length;
  return concat([png.subarray(0, at), ...chunks, png.subarray(at)]);
}

/* ------------------------------------------------------------------ WebP ------------------------------------------------------------------ */

export function isWebp(b: Uint8Array): boolean {
  return b.length > 12 && latin1(b.subarray(0, 4)) === 'RIFF' && latin1(b.subarray(8, 12)) === 'WEBP';
}

export function listWebpChunks(b: Uint8Array): { type: string; data: Uint8Array }[] {
  if (!isWebp(b)) throw new Error('Not a WebP');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: { type: string; data: Uint8Array }[] = [];
  let p = 12;
  while (p + 8 <= b.length) {
    const type = latin1(b.subarray(p, p + 4));
    const len = dv.getUint32(p + 4, true);
    if (p + 8 + len > b.length) break;
    out.push({ type, data: b.subarray(p + 8, p + 8 + len) });
    p += 8 + len + (len & 1);
  }
  return out;
}

export function readWebpMetadata(b: Uint8Array): MetadataReport {
  const rep: MetadataReport = { format: 'webp', tags: [], gps: null, orientation: null, containers: [] };
  for (const c of listWebpChunks(b)) {
    if (c.type === 'EXIF') {
      const body = latin1(c.data.subarray(0, 6)) === 'Exif\0\0' ? c.data.subarray(6) : c.data;
      const t = parseTiff(body);
      rep.tags.push(...t.tags);
      rep.gps ??= t.gps;
      rep.containers.push('EXIF');
    } else if (c.type === 'XMP ') {
      rep.tags.push({ group: 'XMP', name: 'XMP packet', value: `${c.data.length} bytes` });
      rep.containers.push('XMP');
    } else if (c.type === 'ICCP') {
      rep.tags.push({ group: 'ICC', name: 'ICC colour profile', value: `${c.data.length} bytes` });
      rep.containers.push('ICCP');
    }
  }
  return rep;
}

/** VP8X feature flags (byte 0 of the VP8X payload). */
const VP8X_ICC = 0x20;
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

/**
 * Removes EXIF, XMP and ICCP chunks from a WebP, clears the matching VP8X flags and fixes the RIFF size.
 * Image chunks (VP8 / VP8L / ALPH / ANIM / ANMF) are kept byte-for-byte.
 */
export function stripWebpMetadata(b: Uint8Array): Uint8Array {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [];
  let p = 12;
  while (p + 8 <= b.length) {
    const type = latin1(b.subarray(p, p + 4));
    const len = dv.getUint32(p + 4, true);
    const end = Math.min(b.length, p + 8 + len + (len & 1));
    if (type !== 'EXIF' && type !== 'XMP ' && type !== 'ICCP') {
      const chunk = b.slice(p, end);
      if (type === 'VP8X' && chunk.length > 8) chunk[8] &= ~(VP8X_ICC | VP8X_EXIF | VP8X_XMP);
      parts.push(chunk);
    }
    p = end;
  }
  const body = concat([new TextEncoder().encode('WEBP'), ...parts]);
  const head = new Uint8Array(8);
  head.set(new TextEncoder().encode('RIFF'));
  new DataView(head.buffer).setUint32(4, body.length, true);
  return concat([head, body]);
}
