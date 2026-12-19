/** Compression presets and size math (pure, testable). */

export type ImageFormat = 'webp' | 'jpeg' | 'png';
export type SizePresetId = 'hero' | 'ecom' | 'email' | 'original' | 'custom';
export type DpiPresetId = 'email' | 'balanced' | 'print' | 'custom';

export const SIZE_PRESETS: { id: Exclude<SizePresetId, 'custom'>; label: string; max: number | null }[] = [
  { id: 'hero', label: 'Web Hero 1920px', max: 1920 },
  { id: 'ecom', label: 'Shopify / E-comm 1200px', max: 1200 },
  { id: 'email', label: 'Email 800px', max: 800 },
  { id: 'original', label: 'Original size', max: null },
];

export const DPI_PRESETS: { id: Exclude<DpiPresetId, 'custom'>; label: string; dpi: number; quality: number }[] = [
  { id: 'email', label: 'Email-ready 110 DPI', dpi: 110, quality: 0.6 },
  { id: 'balanced', label: 'Balanced 150 DPI', dpi: 150, quality: 0.72 },
  { id: 'print', label: 'Print 220 DPI', dpi: 220, quality: 0.82 },
];

export const FORMATS: { id: ImageFormat; label: string; mime: string; ext: string; lossy: boolean }[] = [
  { id: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp', lossy: true },
  { id: 'jpeg', label: 'JPEG', mime: 'image/jpeg', ext: 'jpg', lossy: true },
  { id: 'png', label: 'PNG', mime: 'image/png', ext: 'png', lossy: false },
];

export const QUALITY_MIN = 10;
export const QUALITY_MAX = 100;
export const CUSTOM_MIN_PX = 16;
export const CUSTOM_MAX_PX = 8000;
export const CUSTOM_MIN_DPI = 50;
export const CUSTOM_MAX_DPI = 300;
/** Largest canvas we will allocate (pixels), to stay inside mobile browser limits. */
export const MAX_CANVAS_PIXELS = 40_000_000;

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Slider percent (10..100) -> encoder quality (0.1..1). */
export function qualityToEncoder(percent: number): number {
  return clamp(Math.round(percent), QUALITY_MIN, QUALITY_MAX) / 100;
}

export function presetMax(id: SizePresetId, custom?: number): number | null {
  if (id === 'custom') return clamp(Math.round(custom ?? 1600), CUSTOM_MIN_PX, CUSTOM_MAX_PX);
  return SIZE_PRESETS.find((p) => p.id === id)?.max ?? null;
}

export function presetDpi(id: DpiPresetId, custom?: number): { dpi: number; quality: number } {
  if (id === 'custom') return { dpi: clamp(Math.round(custom ?? 130), CUSTOM_MIN_DPI, CUSTOM_MAX_DPI), quality: 0.72 };
  const p = DPI_PRESETS.find((x) => x.id === id)!;
  return { dpi: p.dpi, quality: p.quality };
}

/** Fit (w, h) inside a max x max box keeping aspect ratio. Never upscales; null max keeps the original size. */
export function fitWithin(w: number, h: number, max: number | null): { width: number; height: number; scaled: boolean } {
  if (!(w > 0 && h > 0)) throw new Error('Image has no size');
  let scale = max && Math.max(w, h) > max ? max / Math.max(w, h) : 1;
  if (w * h * scale * scale > MAX_CANVAS_PIXELS) scale = Math.sqrt(MAX_CANVAS_PIXELS / (w * h));
  if (scale >= 1) return { width: w, height: h, scaled: false };
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scaled: true };
}

/** Pixel size of a PDF page (points, 1/72 in) rendered at dpi, capped to the canvas limit. */
export function pagePixels(widthPt: number, heightPt: number, dpi: number): { width: number; height: number; scale: number } {
  let scale = dpi / 72;
  if (widthPt * heightPt * scale * scale > MAX_CANVAS_PIXELS) scale = Math.sqrt(MAX_CANVAS_PIXELS / (widthPt * heightPt));
  return { width: Math.max(1, Math.round(widthPt * scale)), height: Math.max(1, Math.round(heightPt * scale)), scale };
}

/** Percent saved, 1 decimal place. Negative when the output is bigger. */
export function percentSaved(before: number, after: number): number {
  if (before <= 0) return 0;
  return Math.round((1 - after / before) * 1000) / 10;
}

export function formatKB(bytes: number): string {
  const kb = bytes / 1024;
  if (kb >= 1024) return `${(kb / 1024).toFixed(2)} MB`;
  return `${kb < 10 ? kb.toFixed(2) : kb.toFixed(1)} KB`;
}

/** photo.final.PNG + webp -> photo.final.webp; adds a suffix so originals are never overwritten. */
export function outputName(name: string, ext: string, suffix = '-shrunk'): string {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'file';
  return `${base}${suffix}.${ext}`;
}

/** Unique names for a ZIP (photo.webp, photo-2.webp, ...). */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const key = n.toLowerCase();
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    if (!k) return n;
    const m = n.match(/^(.*?)(\.[^.]+)?$/)!;
    return `${m[1]}-${k + 1}${m[2] ?? ''}`;
  });
}
