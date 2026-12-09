# Reduce file size: JPEG 2000 pictures, like Acrobat

2026-12-09. The user: "check <a scanned letter> acrobat reduce smaller than us", then "do jpeg 2000 like acrobat", "go with A".

## Why
On a scanned letter of the user's (11 pages, ten 300 ppi JPEG pages, 7.6 MB) Acrobat's Reduced Size PDF is 1.2 MB, ours
2.4 MB. Both resample to 150 ppi (1240 × 1753); Acrobat stores the pictures as JPEG 2000 (/JPXDecode), we store JPEG 0.75.
Measured (that letter's page 4, against the original scaled with Lanczos): JPEG 2000 at the same PSNR is ~40 % smaller than JPEG
(163 KB at 36.4 dB vs 269 KB at 36.6 dB). Acrobat's pictures are ~45 % of our JPEGs and visibly lose some colour.

## Approaches
- **A. @cornerstonejs/codec-openjpeg 1.3.6 (picked).** MIT wrapper (Chris Hafey / Cornerstone) of OpenJPEG (BSD-2), the
  same engine pdf.js decodes with. Encoder only: openjpegwasm.js 58 KB + .wasm 373 KB. No eval (the CSP allows only
  'wasm-unsafe-eval'). ~0.25 s per 1240 × 1753 picture.
- B. Build OpenJPEG to WebAssembly ourselves (Emscripten on this PC): more control, much more work.
- (Lower JPEG quality: not what was asked; ~20 % smaller.)

## Design
- reduce.js, every picture it already redoes (same rules: > 225 ppi → 150 ppi, ≥ 20 KB, grey/RGB 8-bit, JPEG/Flate):
  make the JPEG as today, then a JPEG 2000 of the same resized pixels with a target size of `JPX_SHARE` (0.45) × the
  JPEG's size (compression ratio = raw bytes / target; one encode). Keep the smaller of the two; still kept only when
  ≥ 10 % smaller than the picture was.
- JPEG 2000 as a raw codestream (FF 4F FF 51), `/Filter /JPXDecode`, `/BitsPerComponent 8`, the picture's own
  `/ColorSpace` kept (DeviceRGB, ICCBased); grey pictures stay grey (1 component, DeviceGray) — no longer turned into RGB.
  Soft masks as today (Flate).
- When a JPEG 2000 picture is written and the file's header says PDF < 1.5, the header becomes 1.5 (/JPXDecode is 1.5).
- The encoder loads once, lazily, from app/vendor/openjpeg/ (copy-vendor.js); if it can't load or a picture fails, that
  picture stays JPEG — Reduce never fails because of it. Its log lines are silenced.
- Shared by Save ▾ › Save as Reduced Size PDF and File Explorer › Reduce file size (both use reduce.js).
- About › credits: a row for the encoder (version checked by check-credits.js) and OpenJPEG (BSD-2) in the note.

## Trade-off
Acrobat, Edge, Chrome, Foxit, pdf.js read JPEG 2000; some very old or simple viewers (some phone apps, printers' print
from USB) can't. Acrobat takes the same risk.

## Tests
- reduce-test on the user's letter (local only, never committed): ≤ 1.4 MB, pictures /JPXDecode, pdf.js renders every
  page, PSNR per page vs the original ≥ Acrobat's; a grey picture stays DeviceGray; an encoder failure falls back to JPEG.
- reduce-replace-test (right-click) still passes; What's new entry at release.
