/* Filling in PDF forms, as in Acrobat (spec docs/superpowers/specs/2026-12-08-fill-forms-design.md).
   pdf.js's own form layer puts real HTML boxes over each page canvas; the typed values live in the document's
   annotationStorage, so a page whose layer is let go and drawn again shows them. Files with no form fields are
   untouched: no layer, the same rendering as before. index.html hands in what it owns through init(api). */
(function (root) {
  'use strict';
  const WIDGET = 20;   // pdf.js AnnotationType.WIDGET
  const FILLABLE = new Set(['text', 'checkbox', 'radiobutton', 'combobox', 'listbox', 'button']);
  let api = null;
  const lib = () => api.pdfjs();
  const pagesEl = () => document.getElementById('pages');

  function init(a) { api = a; }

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
    try { form.xfa = !!(await d.pdf.getMetadata()).info?.IsXFAPresent; } catch {}
    return form;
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
      const viewport = vp || page.getViewport({ scale: 1 });
      const L = new (lib().AnnotationLayer)({ div, page, viewport, accessibilityManager: null, annotationCanvasMap: null, annotationEditorUIManager: null, structTreeLayer: null, linkService: linkService(d), annotationStorage: d.pdf.annotationStorage });
      await L.render({
        annotations, viewport, linkService: linkService(d), renderForms: true, annotationStorage: d.pdf.annotationStorage,
        enableScripting: !!d.form.script, hasJSActions: !!d.form.script, fieldObjects: d.form.objects, imageResourcesPath: ''
      });
    } catch (e) { console.warn(e); }
  }
  // Typing, ticking, choosing: the file has changes. Keys after pdf.js's own: Enter finishes a one-line box, Tab
  // and Shift+Tab go on to the next page's boxes, as in Acrobat.
  function watch(d, div) {
    const edited = () => api.onEdited(d);
    div.addEventListener('input', edited);
    div.addEventListener('change', edited);
    div.addEventListener('keydown', e => {
      const t = e.target;
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && t.tagName === 'INPUT' && !/^(checkbox|radio)$/.test(t.type)) { t.blur(); return; }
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
  let lastUpdate = 0;
  if (typeof window !== 'undefined') window.addEventListener('updatefromsandbox', () => { lastUpdate = performance.now(); }, true);
  async function finish() {
    const el = document.activeElement;
    if (!inBox(el)) return;
    el.blur();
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

  root.SastraForms = { init, prepare, has, live, renderOpts, layer, drop, toolChanged, inBox, finish, close };
})(typeof window !== 'undefined' ? window : globalThis);
