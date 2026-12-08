/* Filling in PDF forms, as in Acrobat (spec docs/superpowers/specs/2026-12-08-fill-forms-design.md).
   pdf.js's own form layer puts real HTML boxes over each page canvas; the typed values live in the document's
   annotationStorage, so a page whose layer is let go and drawn again shows them. Files with no form fields are
   untouched: no layer, the same rendering as before. index.html hands in what it owns through init(api). */
(function (root) {
  'use strict';
  const WIDGET = 20;   // pdf.js AnnotationType.WIDGET
  const FILLABLE = new Set(['text', 'checkbox', 'radiobutton', 'combobox', 'listbox', 'button']);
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
    if (!objects || !objects.size) return form;
    let any = false;
    for (const list of objects.values()) for (const f of list) if (FILLABLE.has(f.type)) any = true;
    if (!any) return form;
    form.has = true; form.objects = objects;
    form.ids = new Set([...objects.values()].flat().map(f => f.id));
    let meta = null;
    try { meta = await d.pdf.getMetadata(); form.xfa = !!meta.info?.IsXFAPresent; } catch {}
    // A protected file: filling in only when its owner allows it (Acrobat's rule). No limits = null.
    try {
      const perms = await d.pdf.getPermissions(), F = lib().PermissionFlag;
      form.canFill = !perms || perms.includes(F.FILL_INTERACTIVE_FORMS) || perms.includes(F.MODIFY_ANNOTATIONS);
    } catch {}
    if (live(d)) await startScripts(d, meta);
    return form;
  }

  // The form's scripts: only for files that have some (a field action or a document script).
  async function startScripts(d, meta) {
    const form = d.form;
    let docActions = null, calcOrder = null;
    try { [docActions, calcOrder] = await Promise.all([d.pdf.getJSActions(), d.pdf.getCalculationOrderIds()]); } catch (e) { console.warn(e); }
    const fieldActions = [...form.objects.values()].flat().some(f => f.actions && (f.actions.size ?? Object.keys(f.actions).length));   // a Map from pdf.js
    if (!fieldActions && !docActions) return;
    const pdf = d.pdf;
    const docInfo = { ...(meta?.info || {}), baseURL: '', filesize: d.bytes.length, filename: d.name, metadata: meta?.metadata?.getRaw?.(),
      authors: meta?.metadata?.get?.('dc:creator'), numPages: d.n, URL: '', actions: docActions };
    const script = await root.SastraFormScript.create({
      objects: form.objects, calcOrder, docInfo,
      ui: { alert: msg => api.askChoice(msg, [['OK', 'primary']]), send: detail => { if (d.pdf === pdf) fromSandbox(d, detail); } }
    });
    if (!script) return;
    if (d.pdf !== pdf || d.form !== form) { script.destroy(); return; }   // reloaded meanwhile
    form.script = script;
    form.eventBus = { dispatch(name, e) { if (name === 'dispatcheventinsandbox') form.script?.dispatch(e?.detail); }, on() {}, off() {}, _on() {}, _off() {} };
    script.dispatch({ id: 'doc', name: 'Open' });
    try { const page = await pdf.getPage(d.current + 1); script.dispatch({ id: 'page', name: 'PageOpen', pageNumber: d.current + 1, actions: await page.getJSActions() }); } catch {}
  }

  // What a document's sandbox says: new values for its boxes (and the totals they drive), or a request to the app.
  let lastUpdate = 0;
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
  // Boxes that take typing: a form that isn't XFA-only and that its owner lets people fill in.
  const live = d => has(d) && !d.form.xfa && d.form.canFill;

  // page.render options: forms draw their boxes in the layer (the canvas leaves them out); thumbnails and other
  // pictures draw the boxes with the typed values in.
  function renderOpts(d, kind) {
    if (!live(d)) return {};
    const { AnnotationMode } = lib();
    return { annotationMode: kind === 'thumb' ? AnnotationMode.ENABLE_STORAGE : AnnotationMode.ENABLE_FORMS };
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

  // One layer per page element, built once per pdf.js copy: zoom only changes CSS (--scale-factor on #pages).
  async function layer(d, i, el, page, vp) {
    if (!live(d)) return;
    const old = el.querySelector(':scope > .annotationLayer');
    if (old && old._pdf === d.pdf) return;
    old?.remove();
    const div = document.createElement('div');
    div.className = 'annotationLayer'; div._pdf = d.pdf;
    const c = el.querySelector(':scope > canvas');
    if (c) c.after(div); else el.prepend(div);
    watch(d, div);
    try {
      const annotations = (await page.getAnnotations({ intent: 'display' })).filter(a => a.annotationType === WIDGET);
      if (!div.isConnected || d.pdf !== div._pdf) return;
      holdReset(d, div, new Set(annotations.filter(a => a.resetForm).map(a => a.id)));
      const viewport = vp || page.getViewport({ scale: 1 });
      const L = new (lib().AnnotationLayer)({ div, page, viewport, accessibilityManager: null, annotationCanvasMap: null, annotationEditorUIManager: null, structTreeLayer: null, linkService: linkService(d), annotationStorage: d.pdf.annotationStorage });
      await L.render({
        annotations, viewport, linkService: linkService(d), renderForms: true, annotationStorage: d.pdf.annotationStorage,
        enableScripting: !!d.form.script, hasJSActions: !!d.form.script, fieldObjects: d.form.objects, imageResourcesPath: ''
      });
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
    const before = root.SastraForms.values?.(d) ?? null;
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
      const before = root.SastraForms.values?.(d) ?? null;
      a._pass = true; try { a.click(); } finally { a._pass = false; }
      api.onEdited(d); api.onStep(d, before);
    }, true);
  }

  // Typing, ticking, choosing: the file has changes. Keys after pdf.js's own: Enter finishes a one-line box, Tab
  // and Shift+Tab go on to the next page's boxes, as in Acrobat.
  function watch(d, div) {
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
    const el = document.activeElement;
    if (!inBox(el)) return;
    leave();
    const t0 = performance.now();
    await new Promise(res => (function tick() {
      const now = performance.now();
      if (now - t0 > 300 || now - Math.max(t0, lastUpdate) > 30) res(); else setTimeout(tick, 10);
    })());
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

  root.SastraForms = { init, prepare, has, live, renderOpts, layer, drop, toolChanged, inBox, finish, close, sync, setHighlight, clear };
})(typeof window !== 'undefined' ? window : globalThis);
