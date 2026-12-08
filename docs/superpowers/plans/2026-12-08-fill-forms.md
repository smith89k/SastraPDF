# Fill in PDF forms, as in Acrobat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real, fillable form boxes in Sastra PDF — typing, ticking, the form's own scripts (number style, totals), an
Acrobat-like form bar, undo, and values (Khmer included) that save and print exactly as shown.

**Architecture:** pdf.js 6.4.299's `AnnotationLayer` draws HTML boxes over each page canvas and keeps values in
`d.pdf.annotationStorage`; one QuickJS sandbox per document (pdf.js's `pdf.sandbox.mjs`) runs the form's scripts;
`formsIn(d)` turns the values into bytes with `saveDocument()` plus a Sastra pass that draws Khmer (text the file's font
can't show) through Chromium's `printToPDF`, and `marksIn(d)` starts from it so every existing save/export/edit path
carries the values.

**Tech Stack:** Electron 44.7.2, pdf.js 6.4.299 (already vendored), pdf-lib 1.17.1, Playwright (`playwright-core`,
test folder only), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-08-fill-forms-design.md` — read it first; this plan argues from it.

## Global Constraints

- No new npm dependency in the app. pdf.js files newly shipped: `build/pdf.sandbox.min.mjs`,
  `wasm/quickjs-eval.js`, `wasm/quickjs-eval.wasm` (copied by `scripts/copy-vendor.js`). `web/pdf_viewer.mjs` is NOT
  shipped: the sandbox is wired by our own code.
- CSP stays as it is (`'wasm-unsafe-eval'`, no `'unsafe-eval'`).
- No Windows message boxes: the form's `alert` / `confirm` / `prompt` never reach `window.alert` etc.
- Files with no form fields behave exactly as today: same `page.render` options, no bar, no layer, no sandbox.
- Highlight colour `rgb(204,215,255)`; required boxes red border (`--accent` is NOT used: it's the form's colour, the
  same in both themes). localStorage key `sastra-form-highlight` ('0' = off; default on).
- Copy (exact): bar "This file has form fields you can fill in." · button "Highlight fields" · button "Clear form" ·
  question "Clear every field in this form?" (Cancel / Clear) · XFA "This form needs Adobe's dynamic forms (XFA), which
  Sastra PDF can't fill." · no-fill "This file is protected: its form can't be filled in." · signed (toast, once per
  doc) "This file is signed. Filling it in keeps the signature, but the new values aren't part of what was signed."
- The user's real form (`docs/Form P101 V2_20240716 (1).pdf`) is NEVER committed (the repository is public). Tests make
  their own forms.
- Work on main, one commit per task, never push (CLAUDE.md, the user's rule).
- Launching Electron from Claude's shell: `unset ELECTRON_RUN_AS_NODE`; test launches use their own
  `--user-data-dir`; poll with `page.evaluate` (CSP blocks `waitForFunction`); end with `taskkill /PID <pid> /T /F`.

## Review Focus

1. **Ctrl+S (or Ctrl+P) pressed while the cursor is still in a box** → the saved/printed file has the latest text and
   the totals it drives. (Task 3 test `ctrl-s-in-box`.)
2. **Two open forms with the same internal box ids** (e.g. two copies of one form) → typing in one never changes the
   other, and sandbox updates go to the right tab. (Task 4 test `two-copies`.)
3. **Type, then a page edit (rotate), then Ctrl+Z, then Ctrl+Z** → first undo un-rotates and the typed value is still
   there; second undo removes the typed value. (Task 6 test `undo-mixed`.)
4. **Scroll far away (page canvas and layer freed by `trimPages`) and back, or zoom** → the value is still shown, there
   is exactly one `.annotationLayer` per page. (Task 2 test `layer-survives`.)
5. **Khmer typed into a box whose font is plain Helvetica** (not only the Khmer boxes) → prints and saves visibly.
   (Task 8 test `khmer-in-latin-box`.)

---

## Test setup (used by every task)

Tests live in this session's scratchpad `t\` (as before: they are not in the repository):
`C:\Users\taing\AppData\Local\Temp\claude\s\031292443877\scratchpad\t`.

- `t\package.json` with `playwright-core` (`npm i playwright-core@1.64.1` there).
- `t\launch.js`: `launch({ files, ud })` → `{ app, page, pid }` — `_electron.launch({ executablePath: <repo>\node_modules\electron\dist\electron.exe, args: [<repo>, '--user-data-dir=' + ud, ...files], env: {...process.env, ELECTRON_RUN_AS_NODE: undefined} })`, `waitForLoadState('load')`, closes What's new (`<html data-notes>`), waits until `.page canvas` exists; `quit(pid)` = `taskkill /PID <pid> /T /F`. `pollFor(page, fn, ms)` loops `page.evaluate`.
- `t\make-forms.js` (pdf-lib, run with node) writes `t\pdfs\`:
  - `form.pdf` — 2 pages. Page 1: text `name` (Helvetica 10), comb text `tin` (MaxLen 9), check box `agree`, radio
    group `kind` (a / b), dropdown `month` (Jan…Dec), number boxes `a1`, `a2` with `/AA` `/F` =
    `AFNumber_Format(0, 0, 0, 0, " R", false);` and `/K` = `AFNumber_Keystroke(0, 0, 0, 0, " R", false);`, total `sum`
    with `/C` = `AFSimple_Calculate("SUM", new Array ("a1", "a2"));` (+ the same /F); AcroForm `/CO [sum]`; a push button
    `reset` with `/A << /S /ResetForm >>`. Page 2: text `note`, text `branch` whose `/DA` uses a WinAnsi TrueType font
    (embed any TTF from `C:\Windows\Fonts` with `customName`, or Helvetica if that's simpler: the point is a simple font).
    JavaScript actions are set through `field.acroField.dict.set(PDFName.of('AA'), context.obj({...}))` with
    `{ S: 'JavaScript', JS: PDFHexString.fromText(js) }`.
  - `form-plain.pdf` — same boxes, no scripts. `nofields.pdf` — 3 plain pages. `form-copy.pdf` = byte copy of `form.pdf`.
- `t\forms-test.js` — one file, groups picked by `TASKS=2,3,…` (one group per task below), prints `ok N - …` /
  `not ok N - …` and a pass count. `t\unit\*.test.js` — `node --test`.

---

### Task 1: Ship the script sandbox; test setup

**Files:**
- Modify: `scripts/copy-vendor.js` (files list + the comment about `quickjs-eval.*`)
- Create (scratchpad): `t\package.json`, `t\launch.js`, `t\make-forms.js`, `t\forms-test.js` (group 1)

**Interfaces:**
- Produces: `app/vendor/pdf.sandbox.min.mjs`, `app/vendor/pdfjs/wasm/quickjs-eval.{js,wasm}`; the test helpers above.

- [ ] **Step 1: Write group 1 of forms-test.js** — `vendor-present`: the three files exist under `app/vendor`;
  `app-opens-form`: launching with `t\pdfs\form.pdf` shows 2 `.page` elements and no console errors.
- [ ] **Step 2: Run** `node make-forms.js && TASKS=1 node forms-test.js` → `vendor-present` FAILS.
- [ ] **Step 3: copy-vendor.js** copies `pdfjs-dist/build/pdf.sandbox.min.mjs` to `app/vendor/` and stops skipping
  `quickjs-eval.*` (delete `skip`); the comment says the sandbox runs a form's own scripts (number style, totals), sealed
  in WebAssembly. Run `pnpm run postinstall`.
- [ ] **Step 4: Run** `TASKS=1 node forms-test.js` → all ok.
- [ ] **Step 5: Commit** `build: ship pdf.js's form-script sandbox (QuickJS) with the app`.

---

### Task 2: Boxes on the page (`app/forms.js`)

**Files:**
- Create: `app/forms.js` (`window.SastraForms`, classic script, loaded after `crop.js`)
- Modify: `app/index.html` — `<script src="forms.js">`; CSS for `.annotationLayer` (copied from
  `node_modules/pdfjs-dist/web/pdf_viewer.css`, the `.annotationLayer` rules only) + highlight; `loadPdf`, `drawPage`,
  `trimPages`, `closeDoc`, `setTool`, `drawThumb`
- Test: `t\forms-test.js` group 2

**Interfaces:**
- Consumes: `pdfjsLib` (index.html), `d.pdf`, `d.sizes`, `state.tool`.
- Produces (`window.SastraForms`):
  - `init(api)` — `api = { active(): d, askConfirm, askChoice, toast, printCmd(), onEdited(d), onStep(d, before), pdfjs(): pdfjsLib }`
  - `async prepare(d)` — end of `loadPdf`: sets `d.form = { has, xfa, canFill, objects /* Map from getFieldObjects */, calcOrder, docActions, signedWarned }`; `has` = any Widget annotation with a `fieldType`.
  - `has(d): boolean`
  - `renderOpts(d): object` — `{}` for files without fields, else `{ annotationMode: AnnotationMode.ENABLE_FORMS, annotationStorage: d.pdf.annotationStorage }` (thumbnails: `ENABLE_STORAGE` via `renderOpts(d, 'thumb')`).
  - `async layer(d, i, el, page, vp)` — builds (or replaces) `el`'s single `.annotationLayer` div, inserted right after the canvas (before `svg.marks`).
  - `drop(el)` — removes the page's layer (called where `trimPages` frees a canvas).
  - `toolChanged(tool)` — layers take the mouse only for `select` and `hand` (class on `#pages`).
  - `close(d)` — destroys the doc's sandbox (Task 4) and listeners; called before every `closePdf(d.pdf)`.

- [ ] **Step 1: Write group 2 tests**
  - `boxes-shown`: `form.pdf` → page 1 has `.annotationLayer input[type=text]` count ≥ 4 and one `input[type=checkbox]`.
  - `type-and-tick`: click `name`, type "Sok Dara", click `agree` → `input.value === 'Sok Dara'`, checkbox checked, tab shows the unsaved dot.
  - `layer-survives`: type in `name`, `Ctrl+2`, scroll to page 2 and far enough that page 1's canvas is freed (`page 1 has no canvas`), scroll back → value still "Sok Dara"; `.page[data-i="0"] .annotationLayer` count === 1.
  - `draw-tool-blocks`: choose Pen (`#d…` button the Draw section uses), click on `name` → focus is not in an input.
  - `maximized-types`: press F (Maximize) → click `name`, type "X" → value "X"; Restore → still "X".
  - `no-fields-unchanged`: `nofields.pdf` → no `.annotationLayer`, no `.form-bar`; `SastraForms.has` false (read via DOM only: `.annotationLayer` absent).
- [ ] **Step 2: Run** `TASKS=2 node forms-test.js` → FAIL (no layer).
- [ ] **Step 3: Implement `app/forms.js` (Task 2 part) and wire index.html**
  - `drawPage`: `page.render({ canvasContext, viewport, ...SastraForms.renderOpts(d) })`, then after the canvas is in place `await SastraForms.layer(d, i, el, page, vp)` with the CSS-size viewport (`page.getViewport({ scale: d.zoom })`: the layer is CSS-sized, the canvas is dpr-sized).
  - `layer` calls `new AnnotationLayer({ div, page, viewport, accessibilityManager: null, annotationCanvasMap: null, annotationEditorUIManager: null, structTreeLayer: null }).render({ annotations: await page.getAnnotations({ intent: 'display' }), viewport, linkService, renderForms: true, annotationStorage: d.pdf.annotationStorage, enableScripting: !!d.form.sandbox, hasJSActions: !!d.form.sandbox, fieldObjects: d.form.objects, imageResourcesPath: '' })` where `linkService` is a small object with `eventBus` (Task 4) and no-op navigation (`goToDestination`, `getDestinationHash`… → `''`), link annotations keep the app's current behaviour (external links open in the browser via main.js). Set `--scale-factor` on the div (pdf.js `setLayerDimensions(div, viewport)`).
  - `annotationStorage.onSetModified` → `api.onEdited(d)` (index.html: `d.dirty = true; renderTabs(); updateUI()`).
  - `trimPages` calls `SastraForms.drop(el)`; `closeDoc` and `loadPdf` call `SastraForms.close(d)` before `closePdf`; `setTool` calls `SastraForms.toolChanged(t)`.
  - CSS: `.page .annotationLayer{position:absolute;inset:0}`, pointer-events none unless `#pages.forms-live`; with `html:not(.forms-plain)` (highlight on) text/choice/checkbox widgets get `background:rgb(204,215,255)`, required (`[required]`) a `1px solid red` outline; I-beam cursor over text inputs, pointer over checkboxes/radios/buttons.
- [ ] **Step 4: Run** `TASKS=1,2 node forms-test.js` → all ok.
- [ ] **Step 5: Commit** `feat: form boxes on the page — type, tick and choose in PDF forms (pdf.js form layer)`.

---

### Task 3: Keys inside boxes

**Files:**
- Modify: `app/index.html` (the main `keydown` handler, `isInput`), `app/forms.js`
- Test: group 3

**Interfaces:**
- Produces: `SastraForms.inBox(el): boolean` (inside `.annotationLayer`); `async SastraForms.finish()` — blurs the focused box and resolves after its commit and any sandbox calculation it triggers have landed in the storage (wait for the `updatefromsandbox` burst: resolve on the next macrotask after the last update, max 300 ms).

- [ ] **Step 1: Write group 3 tests**
  - `space-ticks`: focus `agree`, press Space → checked, viewer did not enter hand mode (`#viewer` lacks `.hand`).
  - `letters-type`: in `name` type "HVF" and press Delete/Backspace → page count unchanged, tool unchanged, text edited.
  - `tab-across-pages`: focus the last box on page 1, press Tab → focus in a box on page 2 (`document.activeElement.closest('.page').dataset.i === '1'`); Shift+Tab goes back to page 1.
  - `ctrl-s-in-box`: open `form.pdf` from a scratch copy (has a path), type "Late text" in `name` and press Ctrl+S without leaving → file on disk, read by pdf-lib, has `name` = "Late text".
  - `enter-finishes`: type in `note`, press Enter → focus left the box, value kept.
- [ ] **Step 2: Run** → FAIL on `ctrl-s-in-box`, `tab-across-pages`.
- [ ] **Step 3: Implement**
  - Main keydown: before `if (isInput(e.target) …) return;` — when `SastraForms.inBox(e.target)` and Ctrl/Cmd is held: Ctrl+S / Ctrl+Shift+S / Ctrl+P / Ctrl+O / Ctrl+W run their command (each command itself calls `await SastraForms.finish()` first — Task 7); Ctrl+Z / Ctrl+Y stay with the box (native undo).
  - Tab from the last box of a page / Shift+Tab from the first: `preventDefault`, `goTo(next page)`, wait until that page's layer exists (`pollFor` style loop in forms.js, max 2 s), focus its first (last) focusable box in DOM order.
  - Enter in a single-line text input: blur (finishes it).
- [ ] **Step 4: Run** `TASKS=2,3` → all ok.
- [ ] **Step 5: Commit** `feat: keys in form boxes as in Acrobat — Tab across pages, Enter finishes, Ctrl+S saves the box being typed`.

---

### Task 4: The form's scripts (`app/form-script.js`)

**Files:**
- Create: `app/form-script.js` (`window.SastraFormScript`, loaded before `forms.js`)
- Modify: `app/forms.js` (`prepare`, `layer`'s `linkService.eventBus`, `close`), `app/index.html` (script tag)
- Test: group 4

**Interfaces:**
- Produces:
  - `SastraFormScript.create({ d, objects, calcOrder, docActions, storage, route }): Promise<Script|null>` — loads `./vendor/pdf.sandbox.min.mjs` once, `QuickJSSandbox(<abs url of vendor/pdfjs/wasm/>)`; `sandbox.create({ objects /* values overridden from storage (see setValues) */, calculationOrder, appInfo:{ platform: navigator.platform, language: navigator.language }, docInfo:{ ...docProperties, actions: docActions } })`, then dispatches `{ id:'doc', name:'Open' }` and `PageOpen` for the current page.
  - `Script = { dispatch(detail), destroy() }` — `dispatch` sets the module's `current = d` around a synchronous `sandbox.dispatchEvent(detail)`.
  - Routing: one `window` listener for `updatefromsandbox`; the target doc is `current` (set during dispatch) else the active doc. With an `id`: the element `[data-element-id=id]` INSIDE that doc's pages (`#pages` only shows the active doc; if the target isn't active → `storage.setValue(id, detail)`); without `id`: `print` → `api.printCmd()`; `page-num`, `FirstPage`, `LastPage`, `NextPage`, `PrevPage` → `goTo`; `zoom*`, `layout`, `SaveAs`, `clear`, `println` → ignored (`error` → `console.warn`).
  - `alert` / `confirm` / `prompt`: before the first sandbox is made, replace `window.alert` with a function that queues `api.askChoice(msg, [['OK','primary']])` (non-blocking, returns `undefined`), `window.confirm` → `false`, `window.prompt` → `null` (synchronous callers can't wait for our box; Acrobat forms rarely use them). Nothing in the app used them before.
- Only made when `objects` has any action OR `docActions` (spec: "only for documents with scripts"); `d.form.sandbox`.
- `SastraForms.setValues` (Task 6) re-creates the sandbox so its copy of the values matches the storage.

- [ ] **Step 1: Write group 4 tests**
  - `sum-updates`: type 1000 in `a1`, Tab, 234 in `a2`, Tab → `sum` shows "1,234 R"; `a1` shows "1,000 R".
  - `keystroke-rejects`: type "12x" in `a1` → value "12".
  - `reset-button-asks` comes in Task 5; here `alert-is-app-box`: run `form.pdf` with a doc-level script `app.alert("Hi")` (variant `form-alert.pdf` made by make-forms.js) → a `.modal.ask` with "Hi" appears; no native dialog (Playwright `page.on('dialog')` never fires).
  - `two-copies`: open `form.pdf` and `form-copy.pdf`; in copy 2 type 5 in `a1` → copy 2 `sum` "5 R"; switch to copy 1 → its `a1` empty, `sum` "0 R" (or as the file had it).
  - `plain-form-no-sandbox`: `form-plain.pdf` → typing works; `window.__sastraSandboxes` (a debug counter the module keeps on `window`) is 0.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement form-script.js; forms.js `prepare` calls it; `layer` passes `linkService.eventBus = { dispatch(name, detail) { if (name === 'dispatcheventinsandbox') d.form.sandbox?.dispatch(detail.detail ?? detail) }, on(){}, off(){} }` (check the exact detail shape pdf.js's AnnotationLayer sends — `this.linkService.eventBus?.dispatch("dispatcheventinsandbox", { source: this, detail: {...} })`).
- [ ] **Step 4: Run** `TASKS=2,3,4` → all ok.
- [ ] **Step 5: Commit** `feat: forms run their own scripts (number style, totals) in pdf.js's sealed sandbox; their messages use the app's boxes`.

---

### Task 5: The form bar, highlight, Clear form, Reset

**Files:**
- Modify: `app/forms.js` (`sync(d)`, `setHighlight(on)`, `clear(d)`), `app/index.html` (bar markup at the top of
  `#viewer`'s area, CSS, `updateUI` → `SastraForms.sync(active())`; head script reads `sastra-form-highlight` and sets
  `html.forms-plain` before first paint)
- Test: group 5

**Interfaces:**
- Produces: `SastraForms.sync(d)`, `setHighlight(on: boolean)`, `async clear(d): boolean` (asked; true when cleared).

- [ ] **Step 1: Write group 5 tests**
  - `bar-shows`: `form.pdf` → `.form-bar` visible with the exact copy; `nofields.pdf` → hidden.
  - `highlight-toggle`: click "Highlight fields" → `html.forms-plain`, `name` input background is not rgb(204, 215, 255); reload the app (same profile) → still off; click again → on.
  - `clear-asks`: type in `name`, click "Clear form" → `.modal.ask` "Clear every field in this form?"; Cancel keeps the text; again + Clear → empty, `sum` back to its start value.
  - `reset-button-asks`: type in `name`, click the form's `reset` button → the same question; Clear empties.
  - `bar-close`: click × → bar hidden for this doc; open another form → its bar shows.
  - `xfa-message`: (make-forms adds `xfa.pdf` = form.pdf with an `/XFA` array in AcroForm) → bar shows the XFA copy and no boxes take input.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**
  - Bar: `.form-bar` row (app style: `--chrome`, 32 px) above `#viewer`; text, a toggle button (`aria-pressed`), "Clear form", × (sets `d.form.barClosed`). XFA / no-fill: the message replaces the text, the buttons hide, `#pages` loses `forms-live`.
  - `canFill`: `!protected || permissions` include `PermissionFlag.FILL_INTERACTIVE_FORMS` or `MODIFY_ANNOTATIONS` (`d.pdf.getPermissions()`; `null` = no limits). If pdf.js's `saveDocument()` throws on a protected file in Task 7's check, `canFill` is false for every protected file.
  - Signed (`SastraMarks.isSigned(d.bytes)`): the signed toast the first time a box changes (`d.form.signedWarned`).
  - Reset button: capture-phase `click` on `.annotationLayer .buttonWidgetAnnotation` elements whose annotation has `resetForm` → stop it, `askConfirm`; on yes set a pass flag and `el.click()` again (pdf.js then resets those fields and fires `resetform` events). The whole reset is ONE undo step (Task 6: `api.onStep(d, before)` with the snapshot taken before).
  - Clear form: every field in `d.form.objects` → `storage.setValue(id, { value: defaultValue ?? '' , formattedValue: null })` (check boxes: their off value), then `resetform` event on each rendered element, then the sandbox is re-created (values) — one undo step.
- [ ] **Step 4: Run** `TASKS=2,3,4,5` → all ok.
- [ ] **Step 5: Commit** `feat: form bar as in Acrobat — highlight fields, Clear form; the form's Reset asks first`.

---

### Task 6: Undo and redo with form values

**Files:**
- Modify: `app/index.html` (`pushHistory`, `commit`, `changeMarks`, `stepHistory`), `app/forms.js`
- Test: group 6

**Interfaces:**
- Produces: `SastraForms.values(d): { key: string, map: object } | null` — snapshot from `d.pdf.annotationStorage.serializable` (`key` = its `hash`, `map` = `structuredClone(Object.fromEntries(map))`); `async SastraForms.setValues(d, snap)` — replaces the storage with `snap` (remove keys not in it, set the rest), updates rendered boxes (`updatefromsandbox`-style detail `{ value, formattedValue }` on each element), re-creates the sandbox with objects' `value` overridden from the storage.
- History entry shape becomes `{ bytes, marks, values }` (`values` = snapshot or null). `pushHistory(d, values = SastraForms.values(d))`.

- [ ] **Step 1: Write group 6 tests**
  - `box-is-a-step`: type "A" in `name`, Tab; type "B" in `note`, Tab; Ctrl+Z (focus on the viewer) → `note` empty, `name` "A"; Ctrl+Z → `name` empty; Ctrl+Y → "A".
  - `totals-undo-together`: type 7 in `a1`, Tab → `sum` "7 R"; Ctrl+Z → `a1` empty and `sum` back; type 3 in `a2` → `sum` "3 R" (sandbox no longer thinks `a1` = 7).
  - `undo-mixed`: type "A" in `name`, Tab; rotate page 1 (Ctrl+Shift+R); Ctrl+Z → page not rotated, `name` "A"; Ctrl+Z → `name` empty.
  - `undo-in-box`: type "abc" in `name` (stay in it), Ctrl+Z → native undo inside the box (value "" or "ab"), the history length unchanged (no page undo toast).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**
  - forms.js: on `focusin` in a layer take `before = values(d)`; on the box's commit (`change`/`blur` after the sandbox settles, i.e. `finish()` logic) if `values(d).key !== before.key` → `api.onStep(d, before)`; index.html `onStep` = `pushHistory(d, before); d.future = []; d.dirty = true; renderTabs(); updateUI()`.
  - `commit`: `pushHistory(d)` (current values) — its new bytes came through `marksIn` → `formsIn`, so after `reload` the values are in the file and the new storage is empty.
  - `stepHistory`: push `{ bytes, marks, values: SastraForms.values(d) }` onto `to`; if `e.bytes === d.bytes` → marks as today, then `await SastraForms.setValues(d, e.values)`; else reload `e.bytes`, then `setValues(d, e.values)`.
- [ ] **Step 4: Run** `TASKS=2,3,4,5,6` → all ok.
- [ ] **Step 5: Commit** `feat: undo and redo fill-ins as in Acrobat — each finished box is one step, page edits keep the values`.

---

### Task 7: Values into the file — save, print, export, edits, Present, thumbnails

**Files:**
- Modify: `app/index.html` (`marksIn`, `outPdf`, `saveActive`, `saveAsActive`, `saveReducedActive`, `printCmd`,
  `exportPages`/split/combine call sites only where they test `marks.length`, `showCanvas`, `drawThumb`), `app/forms.js`
- Test: group 7

**Interfaces:**
- Produces: `async SastraForms.formsIn(d): Uint8Array` — `d.bytes` when `values(d)` is null; else `await d.pdf.saveDocument()` → `SastraFormLook.fix(bytes, desk?.textPdf)` (Task 8; identity until then) → cached in `d.formSealed = { bytes: d.bytes, key, out }`. `SastraForms.changed(d): boolean` (= `values(d) !== null`).
- index.html: `const needsOut = d => d.marks.length || SastraForms.changed(d);` replaces the `marks.length ?` tests in save/saveAs/printCmd. `marksIn(d)`: `const base = await SastraForms.formsIn(d); if (!d.marks.length) return base;` and the `sealed` cache compares `base`. `outPdf(d)` returns `d.pdf` only when `!needsOut(d)`.
- Every command that writes or prints (`saveActive`, `saveAsActive`, `saveReducedActive`, `printCmd`, export, split, combine, `commit`'s callers through `busy`) first `await SastraForms.finish()`.

- [ ] **Step 1: Write group 7 tests**
  - `save-reopen`: type "Sok Dara", tick `agree`, 1000 in `a1`; Save As to `t\out\filled.pdf` (swap main's save dialog as earlier suites did, or Ctrl+S on a scratch copy) → pdf-lib reads `name` "Sok Dara", `agree` checked, `a1` "1000"; every changed widget has `/AP /N`; reopening in the app shows "Sok Dara" and "1,000 R".
  - `print-shows-values`: swap main's `print` handler for `printToPDF` (as print-test did) → print page 1 → the PDF, rendered back with pdf.js at 100 dpi, has dark pixels inside `name`'s rectangle (compare with an empty print: more dark pixels).
  - `page-edit-keeps`: type in `name`, delete page 2 → page 1 still shows the value (from the file now: the storage is empty).
  - `split-carries`: type in `name`, Split to tabs (page 1) → the new tab shows the value.
  - `present-shows`: type in `name`, F5 → the show canvas has dark pixels in `name`'s rectangle.
  - `thumb-shows`: type in `name`, Tab → page 1's thumbnail redraws (its canvas changes) within 2 s.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** as in Interfaces. Thumbnails: `drawThumb` passes `SastraForms.renderOpts(d, 'thumb')`; after a form step `redrawMarkThumbs`-style refresh of that page's thumbnail. Present: `showCanvas` draws from `await outPdf(d)` (the exact saved look, Khmer included).
- [ ] **Step 4: Run** `TASKS=2,3,4,5,6,7` → all ok.
- [ ] **Step 5: Commit** `feat: filled-in values go into the file — save, print, export, page edits, Present and thumbnails`.

---

### Task 8: Khmer (text the file's font can't show)

**Files:**
- Create: `app/form-look.js` (`window.SastraFormLook`, no DOM, `node --test` works — same `root` idiom as marks.js),
  `app/textbox.html` (the hidden window's page: `vendor/fonts/fonts.css`, a `<div id="t">`, CSP as index.html)
- Modify: `main.js` (`ipcMain.handle('text-pdf', …)`), `preload.js` (`textPdf: o => ipcRenderer.invoke('text-pdf', o)`),
  `app/index.html` (script tag), `app/forms.js` (`formsIn` calls `fix`)
- Test: `t\unit\form-look.test.js`, group 8

**Interfaces:**
- `SastraFormLook.needsOwnLook(value: string, font: { subtype: string, encoding: string|null }): boolean` — true when
  `font.subtype !== 'Type0'` and `value` has a character outside WinAnsiEncoding (for `/Encoding` WinAnsi, Standard or
  none). Pure.
- `async SastraFormLook.fix(bytes: Uint8Array, textPdf: (o) => Promise<Uint8Array>): Uint8Array` — pdf-lib: for every
  text field widget whose `/V` `needsOwnLook` under its `/DA` font (looked up in the widget, field or AcroForm `/DR`),
  call `textPdf({ text, width, height, fontSize /* DA size; 0 = fit the box like Acrobat's auto */, color /* DA rg/g */, align /* Q */, comb /* MaxLen when comb */, multiline })`, `embedPdf` its first page and set the widget's `/AP << /N … >>` to a Form XObject drawing that page at the box's size (BBox = the widget's Rect size, honouring `/MK /R` rotation). If at least one box was drawn and no other box still lacks a fresh appearance, delete AcroForm `/NeedAppearances`. Returns `bytes` unchanged when nothing needs it (no pdf-lib load beyond a cheap check of `/V` strings).
- main.js `text-pdf`: one hidden `BrowserWindow` (`show:false`, `sandbox:true`, `contextIsolation`, no preload), loads
  `app/textbox.html` once and is reused; each call sets the text and style via `webContents.executeJavaScript` with the
  values JSON-encoded (never string-built HTML), then `printToPDF({ pageSize: { width: in, height: in }, margins: { marginType: 'none' }, printBackground: false })`; boxes smaller than printToPDF accepts are drawn on a larger page and clipped by the BBox. Calls are queued (one at a time). If printToPDF fails → fallback: renderer draws the text on a canvas at 600 dpi and `fix` embeds it as a picture.

- [ ] **Step 1: Write unit tests** (`node --test t\unit\form-look.test.js`)
  - `needsOwnLook('Hello 1,000 R', {subtype:'Type1', encoding:'WinAnsiEncoding'}) === false`
  - `needsOwnLook('សាខាខណ្ឌ', {subtype:'TrueType', encoding:'WinAnsiEncoding'}) === true`
  - `needsOwnLook('សាខា', {subtype:'Type0', encoding:'Identity-H'}) === false`
  - `fix` on a pdf-lib-made form whose `branch` `/V` is Khmer, with a fake `textPdf` returning a 1-page pdf-lib PDF → the widget has `/AP /N` (a stream) and AcroForm has no `/NeedAppearances`; on a form with only Latin values → returns the same bytes object.
- [ ] **Step 2: Write group 8 tests**
  - `khmer-saves`: type "សាខាខណ្ឌដូនពេញ" in `branch`, save → reopen in the app: the box's rectangle on the canvas (layer hidden via `html.forms-plain` + a test-only `.annotationLayer{visibility:hidden}`) has dark pixels; pdf.js `getTextContent` of a render of the saved file contains "ខណ្ឌ" OR the pixels check passes (text extraction from a Form XObject made by Chromium may split clusters).
  - `khmer-prints`: as `print-shows-values` but for `branch`.
  - `khmer-in-latin-box`: type Khmer in `note` (Helvetica) → save → dark pixels in `note`'s rectangle; Latin boxes still have pdf.js's own appearances (their `/AP` streams contain `/Helv`).
- [ ] **Step 3: Run** both → FAIL.
- [ ] **Step 4: Implement** form-look.js, textbox.html, the IPC, `formsIn` → `fix(bytes, desk?.textPdf)` (no `desk` = plain browser: `fix` is skipped).
- [ ] **Step 5: Run** `node --test t\unit\form-look.test.js` and `TASKS=2,3,4,5,6,7,8` → all ok.
- [ ] **Step 6: Commit** `feat: Khmer in form boxes saves and prints — Sastra draws the text when the form's font can't`.

---

### Task 9: Real-world check, docs, credits

**Files:**
- Modify: `CLAUDE.md` (layout lines for forms.js / form-script.js / form-look.js / textbox.html; "How app/index.html
  works" bullet "Forms"; the `marksIn` rule now covers form values; Status line with the test counts), `app/index.html`
  `CREDITS` (QuickJS — MIT, bundled in pdf.js, in the "bundled inside" note), `scripts/check-credits.js` only if it
  needs to know about the note.
- Test: the user's form, by hand, plus Acrobat.

- [ ] **Step 1: The user's form** — open `docs/Form P101 V2_20240716 (1).pdf` in the app (from source): fill MM/YYYY, the
  tax number comb box, Tax branch in Khmer, three amounts in one row → the total adds up with " R"; tick a box;
  Reset asks; Save As to the scratchpad; Print → `printToPDF` swap → look at the PDF (screenshot) — values, Khmer and
  totals all there.
- [ ] **Step 2: Acrobat** — open the saved copy with Acrobat through COM (`AcroExch.PDDoc` / `AFormAut.App`, as for
  marks) and read the field values back; take a screenshot of it open in Acrobat: values and Khmer look the same as in
  Sastra.
- [ ] **Step 3: Older suites** that touch drawing/saving still pass where they exist; at least re-run groups 1–8.
- [ ] **Step 4: Docs + credits** as listed; `git status` shows the user's form still untracked.
- [ ] **Step 5: Commit** `docs: filling in forms — project notes, credits (QuickJS)`.
