# Fill in PDF forms, as in Acrobat — design

Date: 2026-12-08. Asked by the user: "can type in form", then "do the form feature like acrobat" (way 1 below).
Their form: a Khmer tax form (Form P101), one page, 240 text boxes, 39 tick boxes, a Reset button.
What happens to a filled form: **it is printed, and the file is saved too** — so what you see, what prints and what
is saved must all show the same values, in Sastra and in Acrobat.

## Why
Today Sastra shows a form's boxes as part of the page picture: you can see them but not click into them. The user
fills real forms (tax, office) and wants to do it in Sastra the way Acrobat does it.

## What the test form needs (measured)
- 240 text boxes (7 comb boxes = one letter per square, e.g. the tax number), 39 tick boxes, one Reset button
  (`ResetForm` action). No XFA. Not encrypted.
- Scripts, Acrobat's standard ones: 153 money boxes with `AFNumber_Format` / `AFNumber_Keystroke` (e.g. whole numbers
  followed by " R"), 38 totals with `AFSimple_Calculate("SUM", …)`, 2 `AFSpecial_KeystrokeEx`, 3 digit-only keystroke
  checks, one compressed calculate script; a calculation order (`/CO`, 39 boxes).
- Fonts in the form: Helvetica, Helvetica-Bold, ZapfDingbats (not embedded) and `KhmerOSContent` (embedded TrueType,
  **WinAnsiEncoding**), used by two boxes (Tax branch, Text4).
- pdf.js 6.4.299 (already in the app) has everything: `AnnotationLayer` (real HTML boxes over the page),
  `annotationStorage` (the typed values), `saveDocument()` (writes values and draws the boxes' look), and the script
  sandbox (`build/pdf.sandbox.mjs` + `wasm/quickjs-eval.{js,wasm}`, ~0.5 MB; `web/pdf_viewer.mjs` has
  `PDFScriptingManager` / `GenericScripting`). `getFieldObjects()` returns a **Map** of 280 fields with their scripts
  (also a Map), `getCalculationOrderIds()` 39.
- Tried in Node: `saveDocument()` after setting values wrote "Hello ABC" and "1,234,567.00" with proper appearances.
  For Khmer typed in "Tax branch" it stored the value but **drew no appearance** and set `NeedAppearances true` —
  so on paper (Sastra prints from the drawn look) the Khmer would be blank, and Acrobat would redraw it with a font
  that can't show Khmer. This must be fixed by Sastra (see "Khmer").

## Goals
1. Open a PDF with form fields → the boxes work: type in text boxes, tick boxes, pick radio buttons, choose from
   drop-down and list boxes, press the form's own buttons (Reset; others as pdf.js supports).
2. The form's own scripts run as in Acrobat: number style (1,000 / " R"), keys a box refuses, totals that add up by
   themselves, in the file's calculation order.
3. Acrobat's look and feel (details below): a bar saying the file has fields, field highlight on/off, Tab / Shift+Tab
   go box to box (across pages), Clear form.
4. Typing marks the file as changed (• in the title, close asks). Save / Save As write a file that shows the values
   in Sastra, Acrobat, Edge and Chrome, and stays fillable.
5. Print shows the values exactly as on screen, Khmer included. Save as PDF, Export images, Reduce, Split, Combine,
   copying pages to another file — all carry the values.
6. Undo as in Acrobat (see "Undo").

## Non-goals (this round)
- Fill & Sign (typing text anywhere on a page that has no fields). Separate feature: the user wants it later
  ("fill & sign later", 2026-12-08).
- Making or changing fields (Acrobat's Prepare Form).
- XFA ("dynamic") forms: show a plain message in the bar — "This form needs Adobe's dynamic forms (XFA), which Sastra
  PDF can't fill." — and treat the file as normal.
- Digital signature fields: shown as they are; signing is not part of this.
- "Flatten" (turning the boxes into plain page content), import/export of form data (FDF/XFDF), submit-by-email/web.
- Print options "form fields only" / "document only" (Acrobat's Comments & Forms list). Print = page with values.

## Anti-goals (would be a failure even if it "works")
- A saved or printed form with missing or wrong values — above all blank or broken Khmer.
- A saved file Acrobat shows differently from Sastra, or that is no longer fillable.
- A form's script reaching anything outside its sandbox (files, network, the app), or popping a Windows message box.
- Typing in a box that triggers app shortcuts (Delete deleting pages, H/V/F switching tools, Space panning…).
- Slowing down files that have no fields.

## Approaches
1. **pdf.js's own form layer + its script sandbox + its save** — chosen by the user ("way 1"). The same engine
   Firefox uses to fill forms; least new code; Acrobat-like behaviour comes with it. Cost: the script sandbox ships
   (~0.5 MB; today `copy-vendor.js` leaves `quickjs-eval.*` out on purpose), and Sastra must fix Khmer itself.
2. Our own boxes, our own number style and totals, saving with pdf-lib. Much more code; pdf-lib can't shape Khmer at
   all; forms made a little differently would break. Rejected.
3. Way 1 without scripts. Totals wouldn't add up and numbers wouldn't be styled — wrong for tax forms. Rejected.

## Design

### Showing the boxes
- `drawPage` renders the canvas with `annotationMode: AnnotationMode.ENABLE_FORMS` and the document's
  `annotationStorage` when the document has fields (other files unchanged), then builds an `AnnotationLayer` div for
  that page over the canvas, under the marks SVG. Values live in `d.pdf.annotationStorage`, so a page whose layer is
  dropped by `trimPages` and drawn again shows the current values.
- The layer follows zoom, rotation, crop boxes, two-page view, flow and Maximized (pdf.js's `--scale-factor` /
  `setLayerDimensions`). The needed rules from `web/pdf_viewer.css` (`.annotationLayer` part only) go into
  index.html's CSS.
- Boxes take clicks under the Select and Hand tools (as Acrobat's hand tool fills forms; a drag that starts on a box
  types/selects, it doesn't pan). Under Draw and Crop tools the layer ignores the mouse.
- Present: no typing; pages show the values (rendered with `ENABLE_STORAGE`).
- Thumbnails show the values too (render with `ENABLE_STORAGE`), redrawn when a box is finished, not per key.

### Acrobat's look and feel
- **Form bar** (per document with fields, at the top of the page area, app style, not a Windows box):
  "This file has form fields you can fill in." · **Highlight fields** (toggle, on by default, remembered in
  localStorage `sastra-form-highlight`) · **Clear form** · × (hides the bar for this document until it is reopened).
- Highlight = Acrobat's light blue fill on every box (Acrobat default `rgb(204,215,255)`), required boxes with a red
  border. The page is always white, so the same colours in both themes. Off = boxes look as the file draws them.
- Mouse: I-beam over text boxes, hand pointer over tick boxes / buttons.
- Tab / Shift+Tab: next / previous box in the file's tab order; from the last box of a page to the first of the
  next (scroll there; draw that page's layer first). Enter in a one-line box finishes it, as Acrobat.
- Clear form and the form's Reset button ask first in the app's own box (`askConfirm`): "Clear every field in this
  form?" (Acrobat asks too). Clearing is one undo step.
- Shortcuts: while the focus is in a box, the app's keys stay off except the ones that work in fields today (Ctrl+S,
  Ctrl+P, Ctrl+Tab…); `isInput` already covers `INPUT/SELECT/TEXTAREA`. Check pdf.js's comb and tick-box elements are
  covered (tick boxes are `<input type=checkbox>`: Space must tick, not pan).
- A form script's `app.alert` → the app's own box (`askChoice`), never a Windows box. Script asks to print →
  the app's print screen. Mail, submit, launching, opening URLs → ignored.

### The form's scripts
- Only for documents where `hasJSActions()` (or any field action) is true; nothing loads for other files.
- One sandbox per open document, made when the document is first shown, destroyed when the document is reloaded
  (every page edit makes a new `d.pdf`) or closed. Wiring through pdf.js's `PDFScriptingManager` (with a minimal
  stand-in for the viewer it expects) or `GenericScripting` + the sandbox events directly — builder's choice; either
  must deliver `updatefromsandbox` to the boxes and run calculate in `/CO` order.
- `copy-vendor.js` also copies `pdf.sandbox.min.mjs` and `quickjs-eval.{js,wasm}` (and whatever of `pdf_viewer.mjs`
  is used); its comment about leaving scripts out is updated. CSP already allows `wasm-unsafe-eval`; no
  `unsafe-eval` is added. About's credits: QuickJS (MIT) joins pdf.js's bundled parts.

### Values into the file (save, print, every export)
- New `formsIn(d)`: when the storage has changes, `d.pdf.saveDocument()` → bytes, then the Khmer pass (below);
  cached like `marksIn`'s `d.sealed` (same storage revision → same bytes). `marksIn(d)` starts from `formsIn(d)`, so
  every existing path (Save, page edits, split, combine, Reduce, print via `outPdf`, export) carries the values with no
  change at the call sites. CLAUDE.md's rule becomes "use `await marksIn(d)`" as before, now covering forms too.
- A box still being typed in is finished first (as if left) before Save, Print, an export or a page edit, so its
  latest text and the totals it drives go in. My call.
- Before any page edit (`commit`) the values are already in the bytes it gets; after `reload()` the fresh pdf.js copy
  reads them back from the file.
- Saving with pdf.js appends an update to the file (incremental save), as Acrobat often does. Fine for size.
- Signed files: filling is allowed (Acrobat allows it); with no marks the save stays pdf.js's incremental update, so
  the signed part is untouched. Warn once, as marks do.
- Protected files: filling is allowed only when the file's permissions allow filling forms (Acrobat's rule); else the
  boxes are read-only and the bar says why. Builder checks pdf.js's `saveDocument()` keeps the protection; if it can't
  save a protected file, such files are read-only.

### Khmer (and any text the file's font can't show)
- After `saveDocument()`, every text box whose value the box's font can't encode (pdf.js leaves it with no fresh
  appearance and sets `NeedAppearances`) gets its look drawn by Sastra: the text set in Noto Sans Khmer (shipped with
  the app), in the box's size, colour and alignment, vector, shaped correctly by Chromium. My call: make it with
  Chromium's own PDF maker (main process, a hidden window, `printToPDF` of the text at the box's size) and place that
  page as the box's appearance (pdf-lib `embedPage` → `/AP /N`). If that proves unworkable, a 600 dpi picture of the
  text is the fallback. Then `NeedAppearances` is removed, so Acrobat keeps Sastra's look instead of redrawing with
  the WinAnsi Khmer font.
- On screen the box is an HTML input, which Chromium already shows correctly; Present and thumbnails may need the same
  drawn look — builder checks.

### Undo
- Inside a box, Ctrl+Z / Ctrl+Y undo typing in that box (the input's own undo).
- Leaving a box (or a tick, a pick, Clear form, Reset) is one step in the document's undo list, with the totals it
  changed. Undo puts those boxes back as they were; redo again. Page edits, marks and form steps share one list in
  time order, so Ctrl+Z always undoes the last thing done.
- Shape (builder may refine): a history entry is `{ bytes, marks, values }`, `values` = the storage changes on top of
  `bytes`. A page edit first takes the values into the bytes (`formsIn`), so its entry before is the old bytes + old
  values; undoing reloads those bytes and puts the values back into the new storage.

### Files without fields
Nothing changes: no bar, no layer, no sandbox, same rendering mode, same speed.

## What's left to the builder
- Exact wiring of the sandbox (manager vs. direct), how pdf.js's events reach the per-page layers in Sastra's viewer.
- The Khmer drawing method details (printToPDF page size limits, font size from `DA`, auto size `0 Tf`, comb boxes,
  multi-line) and the fallback.
- Which pdf.js options pdf.js needs on `getDocument` for forms (e.g. `enableXfa: false`), and where thumbnails/Present
  draw from.
- Tests (Playwright, the scratchpad as other suites): type, tick, totals, number style, Tab order across pages, Clear
  form / Reset with the question, highlight on/off, dirty + close question, Save → reopen in Sastra and in pdf-lib
  (values + appearances present, `NeedAppearances` gone), print via `printToPDF` shows the values (Khmer included,
  checked by pixels), undo/redo of box steps mixed with page edits, a page edit keeps values, files without fields
  unchanged, a protected and a signed form. The user's form stays OUT of git (the repository is public): tests make
  their own form with pdf-lib (text, comb, tick, radio, dropdown, a SUM total, a Khmer box with a WinAnsi font).
- Real Acrobat check (its COM interface, as for marks): a Sastra-saved form opens with the same values and looks.
- What's new entry at release.
