/** Fixed, fictional sample metadata (Sony ILCE-7M4, Brisbane CBD GPS) used by the tests and the ShrinkDrop demo. */
import type { ExifFields } from './exif';

export const SAMPLE_EXIF: ExifFields = {
  make: 'Sony',
  model: 'ILCE-7M4',
  software: 'ILCE-7M4 v2.01',
  dateTime: '2026:12:18 09:41:27',
  artist: 'Sample Studio Photographer',
  lensModel: 'FE 24-70mm F2.8 GM II',
  orientation: 1,
  gps: { lat: -27.4698, lon: 153.0251, alt: 28 },
};
