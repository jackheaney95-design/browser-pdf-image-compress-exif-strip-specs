# Metadata inspection, stripping and sizing spec (ShrinkDrop reference)

## 1. Containers that count as metadata

| Format | Container | Counted as | Stripped |
| --- | --- | --- | --- |
| JPEG | APP1 `Exif\0\0` + TIFF (IFD0, Exif IFD, GPS IFD, IFD1 thumbnail) | one tag per IFD entry (pointer tags excluded) | yes |
| JPEG | APP1 `http://ns.adobe.com/xap/1.0/\0` (XMP) and XMP extension | 1 tag per packet | yes |
| JPEG | APP2 `ICC_PROFILE\0` | 1 tag | yes |
| JPEG | APP13 (Photoshop / IPTC) | 1 tag | yes |
| JPEG | COM | 1 tag | yes |
| JPEG | other APP1–APP15 except APP14 `Adobe`; APP0 that is not `JFIF\0` | 1 tag each | yes |
| JPEG | APP0 `JFIF\0` (density), APP14 `Adobe` (colour transform) | not metadata | kept |
| PNG | `tEXt`, `zTXt`, `iTXt` (XMP when keyword is `XML:com.adobe.xmp`) | 1 tag per chunk | yes |
| PNG | `eXIf` (TIFF) | one tag per IFD entry | yes |
| PNG | `tIME`, `iCCP` | 1 tag each | yes |
| PNG | `IHDR`, `PLTE`, `tRNS`, `IDAT`, `IEND`, `gAMA`, `cHRM`, `sRGB`, `pHYs`… | not metadata | kept |
| WebP | `EXIF`, `XMP `, `ICCP` chunks | as above | yes; VP8X bits 0x20 / 0x08 / 0x04 cleared, RIFF size rewritten |
| PDF | trailer `/Info` dictionary entries; every `/Type /Metadata` stream | 1 per Info key + 1 per XMP stream | yes (objects deleted, not just unreferenced) |

## 2. GPS

`GPSLatitude` / `GPSLongitude` are three RATIONALs (degrees, minutes, seconds). Decimal = d + m/60 + s/3600, negated when `GPSLatitudeRef` is `S` or `GPSLongitudeRef` is `W`. Altitude is negated when `GPSAltitudeRef` = 1. The writer stores seconds with denominator 10000.

## 3. Robustness

* Walkers bound-check every offset and length; malformed IFDs are skipped, never followed out of range; IFD loops are broken with a visited set.
* JPEG: fill bytes (`FF FF`) are skipped; RSTn / standalone markers have no length; walking stops at SOS and the entropy-coded remainder is copied verbatim.
* PNG: a file without `IEND` is reported as truncated.

## 4. Verification rule

After any re-encode or strip, parse the output again with the same inspector. Report "0 metadata tags remaining" only when `inspectMetadata(output).tags.length === 0` (images) or Info fields + XMP streams = 0 (PDF).

## 5. Sizing

* Size presets: Web Hero 1920px, Shopify / E-comm 1200px, Email 800px, Original. Custom: 16–8000px.
* `fitWithin(w, h, max)`: fit inside a max × max box, keep aspect ratio, never upscale, and cap the canvas at 40,000,000 pixels.
* Quality slider 10–100% maps to encoder quality 0.10–1.00. PNG ignores quality (lossless).
* PDF presets: Email-ready 110 DPI (JPEG 60%), Balanced 150 DPI (72%), Print 220 DPI (82%); custom 50–300 DPI. Page pixels = points / 72 × DPI, area-capped like images. Keep the smaller of the rasterised and the lossless metadata-stripped copy.
* `% saved = round1((1 − after / before) × 100)`; negative when the output grew. Output names add `-shrunk` and never overwrite the original; ZIP names are de-duplicated case-insensitively.
