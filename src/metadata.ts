/** Format sniffing + one entry point for image metadata inspection and lossless stripping. */
import { isJpeg, readJpegMetadata, stripJpegMetadata, type MetadataReport } from './exif';
import { isPng, isWebp, readPngMetadata, readWebpMetadata, stripPngMetadata, stripWebpMetadata } from './png';

export type { MetadataReport, MetaTag, GpsPoint } from './exif';

export function sniff(b: Uint8Array): 'jpeg' | 'png' | 'webp' | 'pdf' | 'unknown' {
  if (isJpeg(b)) return 'jpeg';
  if (isPng(b)) return 'png';
  if (isWebp(b)) return 'webp';
  if (b.length > 5 && String.fromCharCode(...b.subarray(0, 5)) === '%PDF-') return 'pdf';
  return 'unknown';
}

/** Reads metadata from a JPEG, PNG or WebP. Unknown formats return an empty report. */
export function inspectMetadata(b: Uint8Array): MetadataReport {
  const f = sniff(b);
  if (f === 'jpeg') return readJpegMetadata(b);
  if (f === 'png') return readPngMetadata(b);
  if (f === 'webp') return readWebpMetadata(b);
  return { format: 'unknown', tags: [], gps: null, orientation: null, containers: [] };
}

/** Lossless metadata strip for JPEG / PNG / WebP (image data untouched). */
export function stripMetadata(b: Uint8Array): Uint8Array {
  const f = sniff(b);
  if (f === 'jpeg') return stripJpegMetadata(b);
  if (f === 'png') return stripPngMetadata(b);
  if (f === 'webp') return stripWebpMetadata(b);
  throw new Error(`Lossless strip supports JPEG, PNG and WebP, not ${f}`);
}

/** The headline fields people care about: GPS, camera, software, dates. */
export function headline(rep: MetadataReport): { label: string; value: string }[] {
  const pick = (...names: string[]) => rep.tags.find((t) => names.includes(t.name))?.value;
  const rows: { label: string; value: string }[] = [];
  if (rep.gps) rows.push({ label: 'GPS location', value: `${rep.gps.lat.toFixed(5)}, ${rep.gps.lon.toFixed(5)}${rep.gps.alt !== undefined ? ` (alt ${Math.round(rep.gps.alt)} m)` : ''}` });
  const make = pick('Make');
  const model = pick('Model');
  if (make || model) rows.push({ label: 'Camera', value: [make, model].filter(Boolean).join(' ') });
  const lens = pick('LensModel');
  if (lens) rows.push({ label: 'Lens', value: lens });
  const sw = pick('Software');
  if (sw) rows.push({ label: 'Software', value: sw });
  const dt = pick('DateTimeOriginal', 'DateTime');
  if (dt) rows.push({ label: 'Date taken', value: dt });
  const owner = pick('Artist', 'CameraOwnerName', 'BodySerialNumber');
  if (owner) rows.push({ label: 'Owner / serial', value: owner });
  return rows;
}
