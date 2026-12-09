/* Filling in PDF forms, as in Acrobat (spec docs/superpowers/specs/2026-12-08-fill-forms-design.md).
   pdf.js's own form layer puts real HTML boxes over each page canvas; the typed values live in the document's
   annotationStorage, so a page whose layer is let go and drawn again shows them. Files with no form fields are
   untouched: no layer, the same rendering as before. index.html hands in what it owns through init(api). */
(function (root) {
  'use strict';
  const WIDGET = 20;   // pdf.js AnnotationType.WIDGET
  const FILLABLE = new Set(['text', 'checkbox', 'radiobutton', 'combobox', 'listbox', 'button']);
  let lastUpdate = 0;
  const TEXT = 'This file has form fields you can fill in.';
  const XFA = "This form needs Adobe's dynamic forms (XFA), which Sastra PDF can't fill.";
  const NOFILL = "This file is protected: its form can't be filled in.";
  const SIGNED = "This file is signed. Filling it in keeps the signature, but the new values aren't part of what was signed.";
  const CLEAR_Q = 'Clear every field in this form?';
  const HIGHLIGHT = 'sastra-form-highlight';
  let api = null;
  const lib = () => api.pdfjs();
  const pagesEl = () => document.getElementById('pages');

  function init(a) {
    api = a;
    const $ = id => document.getElementById(id);
    $('fbHighlight').onclick = () => setHighlight(document.documentElement.classList.contains('forms-plain'));
    $('fbClear').onclick = () => { const d = api.active(); if (d) clear(d); };
    $('fbClose').onclick = () => { const d = api.active(); if (d?.form) { d.form.barClosed = true; sync(d); } };
  }

  // After every load (a new pdf.js copy): what kind of form this is. getFieldObjects() answers null at once for a file
  // with no fields, so plain files pay nothing.
  async function prepare(d) {
    const form = { has: false, xfa: false, canFill: true, objects: null, calcOrder: null, docActions: null, signedWarned: d.form?.signedWarned || false, barClosed: d.form?.barClosed || false };
    d.form = form;
    let objects = null;
    try { objects = await d.pdf.getFieldObjects(); } catch (e) { console.warn(e); }
    let any = false;
    if (objects) for (const list of objects.values()) for (const f of list) if (FILLABLE.has(f.type)) any = true;
    if (!any) {
      // No boxes, but an XFA form ("dynamic", made in Adobe LiveCycle): the bar says why nothing can be typed.
      // Hybrid forms (XFA and ordinary boxes) fill like any other, as in Acrobat, Edge and Firefox.
      try { if ((await d.pdf.getMetadata()).info?.IsXFAPresent) form.has = form.xfa = true; } catch {}
      return form;
    }
    form.has = true; form.objects = objects;
    // the form's font names (form-look.js), read once per load; past 40 MB only the boxes' own font names are used
    form.fonts = root.SastraFormLook && d.bytes?.length < 40 * 1024 * 1024 ? root.SastraFormLook.formFonts(d.bytes) : null;
    form.ids = new Set([...objects.values()].flat().map(f => f.id));
    let meta = null;
    try { meta = await d.pdf.getMetadata(); } catch {}
    // A protected file: filling in only when its owner allows it (Acrobat's rule). No limits = null.
    try {
      const got = await d.pdf.getPermissions(), F = lib().PermissionFlag;
      const perms = got ? [...got] : null;   // an array or a Set, depending on the pdf.js version
      form.canFill = !perms || perms.includes(F.FILL_INTERACTIVE_FORMS) || perms.includes(F.MODIFY_ANNOTATIONS);
    } catch {}
    form.meta = meta;
    if (live(d)) await startScripts(d);
    return form;
  }

  // The form's scripts: only for files that have some (a field action or a document script).
  async function startScripts(d) {
    const form = d.form, meta = form.meta;
    let docActions = null, calcOrder = null;
    try { [docActions, calcOrder] = await Promise.all([d.pdf.getJSActions(), d.pdf.getCalculationOrderIds()]); } catch (e) { console.warn(e); }
    const fieldActions = [...form.objects.values()].flat().some(f => f.actions && (f.actions.size ?? Object.keys(f.actions).length));   // a Map from pdf.js
    if (!fieldActions && !docActions) return;
    const pdf = d.pdf;
    const docInfo = { ...(meta?.info || {}), baseURL: '', filesize: d.bytes.length, filename: d.name, metadata: meta?.metadata?.getRaw?.(),
      authors: meta?.metadata?.get?.('dc:creator'), numPages: d.n, URL: '', actions: docActions };
    const script = await root.SastraFormScript.create({
      objects: objectsNow(d), calcOrder, docInfo,
      ui: { alert: msg => api.askChoice(msg, [['OK', 'primary']]), send: detail => { if (d.pdf === pdf) fromSandbox(d, detail); } }
    });
    if (!script) return;
    if (d.pdf !== pdf || d.form !== form) { script.destroy(); return; }   // reloaded meanwhile
    form.script = script;
    form.eventBus = { dispatch(name, e) { if (name === 'dispatcheventinsandbox') form.script?.dispatch(e?.detail); }, on() {}, off() {}, _on() {}, _off() {} };
    script.dispatch({ id: 'doc', name: 'Open' });
    try { const page = await pdf.getPage(d.current + 1); script.dispatch({ id: 'page', name: 'PageOpen', pageNumber: d.current + 1, actions: await page.getJSActions() }); } catch {}
  }

  // The field list for a sandbox, with the values as they are now (after an undo the storage differs from the file).
  function objectsNow(d) {
    const st = d.pdf.annotationStorage, out = new Map();
    for (const [name, list] of d.form.objects) {
      const copy = list.map(f => ({ ...f }));
      let on;
      for (const f of copy) {
        const v = st.getRawValue(f.id);
        if (!v || !('value' in v)) continue;
        if (f.type === 'checkbox') f.value = v.value === true ? f.exportValues : v.value === false ? 'Off' : v.value;
        else if (f.type === 'radiobutton') { if (v.value === true) on = f.exportValues; }
        else f.value = v.value;
      }
      if (on !== undefined) for (const f of copy) if (f.type === 'radiobutton') f.value = on;
      out.set(name, copy);
    }
    return out;
  }

  // Undo: the values typed on top of the file's bytes. null = none (the file as it is).
  function values(d) {
    if (!has(d) || !d.pdf) return null;
    const { map, hash } = d.pdf.annotationStorage.serializable;
    if (!map || !map.size) return null;
    return { key: hash, map: structuredClone(Object.fromEntries(map)) };
  }
  const changed = d => live(d) && values(d) !== null;
  // The pages whose boxes differ between two snapshots (their thumbnails are drawn again).
  function pagesBetween(d, a, b) {
    if (!has(d)) return [];
    const ids = new Set(), A = a?.map || {}, B = b?.map || {};
    for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) if (JSON.stringify(A[k]) !== JSON.stringify(B[k])) ids.add(k);
    const pages = new Set();
    for (const list of d.form.objects.values()) for (const f of list) if (ids.has(f.id) && f.page >= 0) pages.add(f.page);
    return [...pages];
  }

  // The file's bytes with the typed values in (pdf.js writes them and draws each box's look, as an update appended to
  // the file); then Sastra draws what the file's fonts can't show (form-look.js). The same values give the same bytes.
  async function formsIn(d) {
    await finish();
    const v = changed(d) ? values(d) : null;
    if (!v) return d.bytes;
    const c = d.formSealed;
    if (c && c.bytes === d.bytes && c.key === v.key && c.pdf === d.pdf) return c.out;
    let out = await d.pdf.saveDocument();
    if (root.SastraFormLook && api.textPdf) out = await root.SastraFormLook.fix(out, api.textPdf);
    d.formSealed = { bytes: d.bytes, key: v.key, pdf: d.pdf, out };
    return out;
  }

  // Put a snapshot back: the storage, the scripts' own copy of the values, and the boxes on screen.
  async function setValues(d, snap) {
    if (!has(d) || !d.pdf) return;
    const st = d.pdf.annotationStorage, cur = values(d);
    if ((cur?.key ?? '') === (snap?.key ?? '')) return;
    for (const k of Object.keys(cur?.map || {})) st.remove(k);
    for (const [k, v] of Object.entries(snap?.map || {})) st.setValue(k, structuredClone(v));
    d.form.before = values(d);
    if (d.form.script) { d.form.script.destroy(); d.form.script = null; d.form.eventBus = null; await startScripts(d); }
    await relayer(d);
  }
  // The boxes drawn again from the storage (they keep their own copy of what they show).
  async function relayer(d) {
    if (api.active() !== d) return;   // other documents build fresh layers when shown
    for (const el of document.querySelectorAll('#pages > .page')) {
      if (!el.querySelector(':scope > .annotationLayer')) continue;
      keepCanvases(d, el);   // the page isn't drawn again, so the new layer takes the tick drawings the old one had
      drop(el);
      const i = +el.dataset.i, page = await d.pdf.getPage(i + 1);
      await layer(d, i, el, page, page.getViewport({ scale: d.zoom }));
    }
  }

  // What a document's sandbox says: new values for its boxes (and the totals they drive), or a request to the app.
  function fromSandbox(d, detail) {
    lastUpdate = performance.now();
    if (!detail) return;
    const { id, siblings, command, value } = detail;
    if (!id) {
      const here = api.active() === d;
      if (command === 'print') { if (here) api.printCmd(); }
      else if (command === 'page-num') { if (here) api.goTo(value); }
      else if (command === 'FirstPage' || command === 'LastPage' || command === 'NextPage' || command === 'PrevPage') {
        if (here) api.goTo(command === 'FirstPage' ? 0 : command === 'LastPage' ? d.n - 1 : d.current + (command === 'NextPage' ? 1 : -1));
      }
      else if (command === 'error') console.warn('Form script:', value);
      return;   // zoom, layout, SaveAs, clear, println: not for a form to decide
    }
    delete detail.id; delete detail.siblings;
    for (const eid of siblings ? [id, ...siblings] : [id]) {
      if (!d.form.ids?.has(eid)) continue;
      const el = api.active() === d ? document.querySelector(`#pages [data-element-id="${eid}"]`) : null;
      if (el) el.dispatchEvent(new CustomEvent('updatefromsandbox', { detail }));
      else d.pdf.annotationStorage.setValue(eid, detail);
    }
  }
  const has = d => !!d?.form?.has;
  // Boxes that take typing: a form with ordinary boxes (not XFA-only) that its owner lets people fill in.
  const live = d => has(d) && !d.form.xfa && d.form.canFill;

  // page.render options: forms draw their boxes in the layer (the canvas leaves them out); thumbnails and other
  // pictures draw the boxes with the typed values in.
  function renderOpts(d, kind, el) {
    if (!live(d)) return {};
    const { AnnotationMode } = lib();
    if (kind === 'thumb') return { annotationMode: AnnotationMode.ENABLE_STORAGE };
    // Tick boxes and radios (and some read-only boxes) get their looks drawn on small canvases of their own, which the
    // layer puts in the box and CSS shows or hides by the tick: one map per page element, shared with the layer.
    return { annotationMode: AnnotationMode.ENABLE_FORMS, ...(el ? { annotationCanvasMap: canvasMap(d, el) } : {}) };
  }
  function canvasMap(d, el) {
    if (!el._formCanvases || el._formCanvases.pdf !== d.pdf) el._formCanvases = { pdf: d.pdf, map: new Map() };
    return el._formCanvases.map;
  }
  // A layer rebuilt without drawing the page again: hand its box canvases back to the map (pdf.js uses them up).
  function keepCanvases(d, el) {
    const map = canvasMap(d, el);
    for (const s of el.querySelectorAll(':scope > .annotationLayer [data-annotation-id]')) {
      const cs = [...s.querySelectorAll(':scope > canvas.annotationContent')];
      if (cs.length && !map.has(s.dataset.annotationId)) map.set(s.dataset.annotationId, cs[0].hasAttribute('data-canvas-name') ? cs : cs[0]);
    }
  }

  // Links, buttons that go to pages and the like: the app has no link handling on pages, so they do nothing here.
  function linkService(d) {
    return {
      eventBus: d.form.eventBus || null, externalLinkTarget: null, externalLinkRel: null, isInPresentationMode: false,
      get pagesCount() { return d.n; }, page: 1, rotation: 0,
      addLinkAttributes() {}, getDestinationHash() { return ''; }, getAnchorUrl() { return ''; },
      goToDestination() {}, goToPage() {}, executeNamedAction() {}, executeSetOCGState() {}, navigateTo() {}, setHash() {}
    };
  }

  // pdf.js shows a text box's value as read back from the box's saved look (so "6000000" keeps the form's "6,000,000").
  // Read back from a drawn look, Khmer (and other scripts that stack letters) breaks: a space wherever a sign under a
  // letter was placed — "ខេត្ តព្ រះ" for "ខេត្តព្រះ" — and letters can come back out of order. Those boxes show the value.
  const STACKED = /[ऀ-෿฀-໿က-႟ក-៿᧠-᧿ꧠ-꧿ꩠ-ꩿ]/;
  function trueText(a) {
    if (!Array.isArray(a.textContent) || typeof a.fieldValue !== 'string' || !a.fieldValue) return a;
    const read = a.textContent.join('\n'), bare = s => s.replace(/\s+/g, '');
    if (STACKED.test(a.fieldValue) || bare(read) === bare(a.fieldValue)) a.textContent = null;
    return a;
  }

  // Each box in the form's own font, as Acrobat shows it: the installed font of that name (Khmer OS Content…), else Arial
  // for Latin and Noto Sans Khmer for Khmer (form-look.js). pdf.js gives every box plain sans-serif.
  async function boxFonts(d, div, annotations) {
    const look = root.SastraFormLook; if (!look) return;
    let map = null; try { map = await d.form.fonts; } catch {}
    for (const a of annotations) {
      const name = a.defaultAppearanceData?.fontName;
      if (!name || a.comb || (a.fieldType !== 'Tx' && a.fieldType !== 'Ch')) continue;
      const fams = map?.get(name) || look.familyNames(name);
      if (!fams.length) continue;
      const el = div.querySelector(`[data-annotation-id="${CSS.escape(a.id)}"] :is(input,textarea,select)`);
      if (el) el.style.fontFamily = look.cssStack(fams);
    }
  }

  // One layer per page element, built once per pdf.js copy: zoom only changes CSS (--scale-factor on #pages).
  async function layer(d, i, el, page, vp) {
    if (!live(d)) return;
    const old = el.querySelector(':scope > .annotationLayer');
    if (old && old._pdf === d.pdf) { try { old._layer?.update({ viewport: vp || page.getViewport({ scale: 1 }) }); } catch (e) { console.warn(e); } return; }   // the page was drawn again: its new box canvases go in
    old?.remove();
    const div = document.createElement('div');
    div.className = 'annotationLayer'; div._pdf = d.pdf;
    const c = el.querySelector(':scope > canvas');
    if (c) c.after(div); else el.prepend(div);
    watch(d, div);
    try {
      const annotations = (await page.getAnnotations({ intent: 'display' })).filter(a => a.annotationType === WIDGET).map(trueText);
      if (!div.isConnected || d.pdf !== div._pdf) return;
      holdReset(d, div, new Set(annotations.filter(a => a.resetForm).map(a => a.id)));
      const viewport = vp || page.getViewport({ scale: 1 });
      const L = new (lib().AnnotationLayer)({ div, page, viewport, accessibilityManager: null, annotationCanvasMap: canvasMap(d, el), annotationEditorUIManager: null, structTreeLayer: null, linkService: linkService(d), annotationStorage: d.pdf.annotationStorage });
      div._layer = L;
      await L.render({
        annotations, viewport, linkService: linkService(d), renderForms: true, annotationStorage: d.pdf.annotationStorage,
        enableScripting: !!d.form.script, hasJSActions: !!d.form.script, fieldObjects: d.form.objects, imageResourcesPath: ''
      });
      await boxFonts(d, div, annotations);
    } catch (e) { console.warn(e); }
  }
  // The bar over the page (per document): what kind of form it is, Highlight fields, Clear form, ×.
  function sync(d) {
    const bar = document.getElementById('formBar'); if (!bar) return;
    const show = has(d) && !d.form.barClosed;
    bar.hidden = !show;
    if (!show) return;
    const fill = live(d);
    bar.querySelector('.fb-text').textContent = d.form.xfa ? XFA : !d.form.canFill ? NOFILL : TEXT;
    document.getElementById('fbHighlight').hidden = document.getElementById('fbClear').hidden = !fill;
    document.getElementById('fbHighlight').setAttribute('aria-pressed', String(!document.documentElement.classList.contains('forms-plain')));
  }
  function setHighlight(on) {
    document.documentElement.classList.toggle('forms-plain', !on);
    try { on ? localStorage.removeItem(HIGHLIGHT) : localStorage.setItem(HIGHLIGHT, '0'); } catch {}
    sync(api.active());
  }

  // Clear form (and the form's own Reset button): asked first, as Acrobat does; one undo step.
  async function clear(d) {
    if (!live(d)) return false;
    await finish();
    if (!(await api.askConfirm(CLEAR_Q, 'Clear'))) return false;
    const before = values(d);
    resetAll(d);
    api.onEdited(d); api.onStep(d, before);
    return true;
  }
  // Every field back to the value the file gives it (pdf.js's own ResetForm, for all fields), and the scripts told.
  function resetAll(d) {
    const storage = d.pdf.annotationStorage, ids = [];
    for (const list of d.form.objects.values()) for (const f of list) {
      let value;
      if (f.type === 'text' || f.type === 'combobox' || f.type === 'listbox') value = f.defaultValue || '';
      else if (f.type === 'checkbox' || f.type === 'radiobutton') value = f.defaultValue === f.exportValues;
      else continue;
      storage.setValue(f.id, { value, formattedValue: null }); ids.push(f.id);
      const el = api.active() === d ? document.querySelector(`#pages [data-element-id="${f.id}"]`) : null;
      el?.dispatchEvent(new Event('resetform'));
    }
    d.form.script?.dispatch({ id: 'app', ids, name: 'ResetForm' });
  }
  // The form's own Reset button asks the same question first (the click is held, then let through).
  function holdReset(d, div, resetIds) {
    div.addEventListener('click', async e => {
      const a = e.target.closest?.('a'), sec = a?.closest('section');
      if (!a || a._pass || !sec || !resetIds.has(sec.dataset.annotationId)) return;
      e.preventDefault(); e.stopPropagation();
      await finish();
      if (!(await api.askConfirm(CLEAR_Q, 'Clear'))) return;
      const before = values(d);
      a._pass = true; try { a.click(); } finally { a._pass = false; }
      api.onEdited(d); api.onStep(d, before);
    }, true);
  }

  // Typing, ticking, choosing: the file has changes. Keys after pdf.js's own: Enter finishes a one-line box, Tab
  // and Shift+Tab go on to the next page's boxes, as in Acrobat.
  function watch(d, div) {
    // Each finished box (left, ticked, picked) is one undo step with the totals it changed.
    div.addEventListener('focusin', () => { d.form.before = values(d); });
    div.addEventListener('focusout', e => { if (inBox(e.target)) commitPoint(d); });
    div.addEventListener('change', e => { if (/^(checkbox|radio)$/.test(e.target.type) || e.target.tagName === 'SELECT') commitPoint(d); });
    const edited = () => {
      if (!d.form.signedWarned && root.SastraMarks?.isSigned(d.bytes)) { d.form.signedWarned = true; api.toast(SIGNED); }
      api.onEdited(d);
    };
    div.addEventListener('input', edited);
    div.addEventListener('change', edited);
    div.addEventListener('keydown', e => {
      const t = e.target;
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && t.tagName === 'INPUT' && !/^(checkbox|radio)$/.test(t.type)) { leave(); return; }
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) tabOn(d, e);
    });
  }
  const FOCUSABLE = 'input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), a[href]';
  const boxesOf = div => div ? [...div.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length) : [];
  // Tab from a page's last box (Shift+Tab: first box) goes to the next (previous) page that has boxes, drawing it first.
  function tabOn(d, e) {
    const div = e.target.closest('.annotationLayer'), list = boxesOf(div), back = e.shiftKey;
    if (!list.length || e.target !== (back ? list[0] : list.at(-1))) return;   // inside the page: the browser's own order
    const pages = [...new Set([...d.form.objects.values()].flat().map(f => f.page).filter(p => p >= 0))].sort((a, b) => a - b);
    if (!pages.length) return;
    const here = +e.target.closest('.page').dataset.i;
    const next = back ? ([...pages].reverse().find(p => p < here) ?? pages.at(-1)) : (pages.find(p => p > here) ?? pages[0]);
    e.preventDefault();
    api.goTo(next);
    const t0 = Date.now();
    (function wait() {
      const l = document.querySelector(`#pages .page[data-i="${next}"] > .annotationLayer`), to = boxesOf(l);
      if (to.length) { (back ? to.at(-1) : to[0]).focus(); return; }
      if (Date.now() - t0 < 2000) setTimeout(wait, 30);
    })();
  }

  // Before Save, Print, an export or a page edit: the box being typed in is finished as if left, and whatever it
  // drives (the form's totals) has landed in the values.
  // Leaving a box = the focus moves to the page area, as a click on the page does. pdf.js only finishes a box (its
  // number style, the totals it drives) when the focus goes somewhere: a bare blur() leaves it half done.
  const leave = () => document.getElementById('viewer').focus({ preventScroll: true });
  async function finish() {
    if (!inBox(document.activeElement)) return;
    leave();
    await settle();
  }
  // The scripts answer at once, but a timer of theirs may follow: wait until they've been quiet for 30 ms (300 at most).
  function settle() {
    const t0 = performance.now();
    return new Promise(res => (function tick() {
      const now = performance.now();
      if (now - t0 > 300 || now - Math.max(t0, lastUpdate) > 30) res(); else setTimeout(tick, 10);
    })());
  }
  // Called right after pdf.js has finished the box: its blur/change handlers and the scripts they start (number style,
  // totals) run synchronously, so the values are complete here. Recording now keeps steps in order however fast the
  // next key comes.
  function commitPoint(d) {
    const now = values(d), before = d.form.before ?? null;
    if ((now?.key ?? '') !== (before?.key ?? '')) api.onStep(d, before);
    d.form.before = now;
  }
  function drop(el) { el.querySelector(':scope > .annotationLayer')?.remove(); }

  // Boxes take the mouse under the Select and Hand tools (as Acrobat's hand fills forms), not under Draw or Crop.
  function toolChanged(tool) { pagesEl()?.classList.toggle('forms-live', tool === 'select' || tool === 'hand'); }

  // Inside a form box (typing there must not reach the app's keys or the hand tool).
  const inBox = el => !!(el && el.closest && el.closest('.annotationLayer section'));

  function close(d) {
    if (!d?.form) return;
    d.form.script?.destroy?.(); d.form.script = null;
  }

  root.SastraForms = { init, prepare, has, live, renderOpts, layer, drop, toolChanged, inBox, finish, close, sync, setHighlight, clear, values, setValues, changed, pagesBetween, formsIn };
})(typeof window !== 'undefined' ? window : globalThis);
