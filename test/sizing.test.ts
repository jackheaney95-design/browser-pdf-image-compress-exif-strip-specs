import { describe, expect, test } from 'bun:test';
import {
  DPI_PRESETS,
  fitWithin,
  formatKB,
  MAX_CANVAS_PIXELS,
  outputName,
  pagePixels,
  percentSaved,
  presetDpi,
  presetMax,
  qualityToEncoder,
  SIZE_PRESETS,
  uniqueNames,
} from '../src/sizing';

describe('size presets', () => {
  test('exact preset ladder', () => {
    expect(SIZE_PRESETS.map((p) => [p.id, p.max])).toEqual([
      ['hero', 1920],
      ['ecom', 1200],
      ['email', 800],
      ['original', null],
    ]);
    expect(DPI_PRESETS.map((p) => p.dpi)).toEqual([110, 150, 220]);
    expect(presetMax('custom', 99999)).toBe(8000);
    expect(presetMax('custom', 3)).toBe(16);
    expect(presetDpi('custom', 500).dpi).toBe(300);
    expect(presetDpi('balanced')).toEqual({ dpi: 150, quality: 0.72 });
  });

  test('fitWithin keeps aspect, never upscales, caps canvas area', () => {
    expect(fitWithin(6000, 4000, 1920)).toEqual({ width: 1920, height: 1280, scaled: true });
    expect(fitWithin(4000, 6000, 1200)).toEqual({ width: 800, height: 1200, scaled: true });
    expect(fitWithin(640, 480, 1920)).toEqual({ width: 640, height: 480, scaled: false });
    expect(fitWithin(3000, 2000, null)).toEqual({ width: 3000, height: 2000, scaled: false });
    const huge = fitWithin(12000, 9000, null);
    expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(() => fitWithin(0, 10, 100)).toThrow();
  });

  test('PDF page pixels at DPI', () => {
    expect(pagePixels(595.28, 841.89, 150)).toMatchObject({ width: 1240, height: 1754 });
    expect(pagePixels(595.28, 841.89, 110)).toMatchObject({ width: 909, height: 1286 });
    expect(pagePixels(595.28, 841.89, 220)).toMatchObject({ width: 1819, height: 2572 });
    const big = pagePixels(5000, 5000, 300);
    expect(big.width * big.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS + 10000);
  });
});

describe('compression math', () => {
  test('quality slider maps 10..100 to 0.1..1 and clamps', () => {
    expect(qualityToEncoder(80)).toBe(0.8);
    expect(qualityToEncoder(5)).toBe(0.1);
    expect(qualityToEncoder(150)).toBe(1);
  });
  test('percent saved and KB formatting', () => {
    expect(percentSaved(2_000_000, 150_000)).toBe(92.5);
    expect(percentSaved(1000, 1000)).toBe(0);
    expect(percentSaved(1000, 1200)).toBe(-20);
    expect(percentSaved(0, 10)).toBe(0);
    expect(formatKB(512)).toBe('0.50 KB');
    expect(formatKB(150 * 1024)).toBe('150.0 KB');
    expect(formatKB(2.5 * 1024 * 1024)).toBe('2.50 MB');
  });
  test('output names never overwrite the original and are unique in a ZIP', () => {
    expect(outputName('IMG_0042.JPG', 'webp')).toBe('IMG_0042-shrunk.webp');
    expect(outputName('report.final.pdf', 'pdf')).toBe('report.final-shrunk.pdf');
    expect(uniqueNames(['a.webp', 'A.webp', 'a.webp', 'b.webp'])).toEqual(['a.webp', 'A-2.webp', 'a-3.webp', 'b.webp']);
  });
});
