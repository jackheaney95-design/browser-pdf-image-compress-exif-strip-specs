# browser-pdf-image-compress-exif-strip-specs

CC0 open reference specs & pure-TypeScript EXIF/APP1 JPEG metadata parser, stripper, and browser-local image/PDF compression sizing utilities (by CrispSuite [ShrinkDrop](https://shrinkdrop.crispsuite.com)).

Everything here is dependency-light TypeScript that runs unchanged in the browser, Bun and Node: no DOM, no network, no native code. It is the reference for how ShrinkDrop inspects and removes image metadata and sizes its outputs, published so anyone can reuse, audit or port it.

## What's inside

| File | What it does |
| --- | --- |
| `src/exif.ts` | JPEG segment walker (SOI → SOS), TIFF/EXIF IFD reader (IFD0, Exif sub-IFD, GPS sub-IFD, IFD1 thumbnail; II and MM byte order), GPS DMS ↔ decimal, EXIF **writer** (`buildTiff`, `buildExifApp1`), JPEG metadata inspector and **lossless stripper** (drops APP1 EXIF/XMP, APP2 ICC, APP13 IPTC, other APPn and COM; keeps APP0 JFIF and APP14 Adobe; scan data byte-identical). |
| `src/png.ts` | PNG chunk walker, `tEXt` / `zTXt` / `iTXt` (incl. compressed XMP) / `eXIf` / `tIME` / `iCCP` reader and lossless stripper, chunk writer with CRC-32; WebP RIFF `EXIF` / `XMP ` / `ICCP` reader and stripper (clears the VP8X flags and fixes the RIFF size). |
| `src/metadata.ts` | Format sniffing and one entry point: `inspectMetadata(bytes)`, `stripMetadata(bytes)`, `headline(report)` (GPS, camera, lens, software, date, owner). |
| `src/sizing.ts` | Compression presets and maths: 1920 / 1200 / 800px / original size presets, 110 / 150 / 220 DPI PDF presets, `fitWithin` (aspect-preserving, never upscales, canvas-area cap), `pagePixels`, quality slider mapping, `% saved`, KB formatting, safe output and ZIP names. |
| `specs/SPEC.md` | The rules in prose: which containers count as metadata, what is kept, verification, sizing. |
| `test/` | 24 Bun tests with 100+ assertions, using a real ffmpeg-made JPEG fixture and synthetic PNG / WebP files. |

## Quick start

```ts
import { buildExifApp1, insertJpegSegment } from './src/exif';
import { headline, inspectMetadata, stripMetadata } from './src/metadata';

const report = inspectMetadata(jpegBytes);      // JPEG, PNG or WebP
console.log(report.gps, headline(report));      // { lat: -27.4698, lon: 153.0251, alt: 28 }, [...]
const clean = stripMetadata(jpegBytes);         // lossless: image data untouched
console.log(inspectMetadata(clean).tags.length); // 0
```

```ts
import { fitWithin, percentSaved, presetMax } from './src/sizing';
fitWithin(6000, 4000, presetMax('ecom')); // { width: 1200, height: 800, scaled: true }
percentSaved(3_513_651, 86_016);          // 97.6
```

## Run the tests

```sh
bun install
bun test
```

## Why browser-local

Product photos, client work and news images often carry GPS coordinates, camera serials and owner names. Stripping them should not require uploading the file to someone else's server. ShrinkDrop re-encodes images on a canvas in the browser, then runs this parser on the output and shows "0 metadata tags remaining" only when that is true. Note that browsers add an sRGB ICC profile to canvas JPEG and WebP output; `stripMetadata` removes it losslessly (sRGB is the default colour space).

## License

[CC0 1.0 Universal](LICENSE): public domain dedication. Use it for anything, no attribution required.

ShrinkDrop and CrispSuite are operated by Jack Heaney Media (Australia). Not affiliated with any image or PDF compression service mentioned elsewhere.
