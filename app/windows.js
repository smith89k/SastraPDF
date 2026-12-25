// Sastra PDF — tabs in their own windows, as in Acrobat (spec docs/superpowers/specs/2026-12-25-tab-windows-design.md).
// Every window is a full Sastra window with its own page; an open file is handed from one page to another through main.js
// (windows.js), and the tab here closes only when the other window has the file open. Here: dragging tabs (along the row,
// out to a new window, onto another window), the tab's right-click menu, packing and unpacking a file, lending pages to
// other windows (pages dragged across, Combine) and the list of their files. index.html hands in what it owns: init(api).
(() => {
'use strict';

// The number of the window a drag comes from is part of its type name: before the drop only the names can be read.
const TAB = 'application/x-sastra-tab-w', PAGES = 'application/x-sastra-pages-w';
const ESC_MS = 300;        // outside every Sastra window Windows says the same for "let go" and for Esc: see dropped()
const ROW_SLACK = 16;      // px under the tab row that still count as the row
const EDGE = 32;           // px at the row's ends that scroll it during a drag
const LEND_WAIT_MS = 60000;

let api = null, desk = null, me = 0;
let app, tabsEl, strip;
let others = { windows: 1, docs: [] };   // the other windows' open files: { win, id, name, n, path, dirty }
let told = '';                            // what main was last told about this window's files
let overMe = false;                       // a tab of this window is over this window
let taken = false;                        // a Sastra window took the tab being dragged
const parts = new Map();                  // move → the bytes that arrived so far

const sleep = ms => new Promise(r => setTimeout(r, ms));
const typeIn = (e, prefix) => [...(e.dataTransfer?.types || [])].find(t => t.startsWith(prefix)) || null;
const winIn = (e, prefix) => { const t = typeIn(e, prefix); return t === null ? null : +t.slice(prefix.length); };
const read = (e, prefix) => { try { return JSON.parse(e.dataTransfer.getData(typeIn(e, prefix))); } catch { return null; } };
const whole = b => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer);   // exactly these bytes

/* ---------- a file, packed to travel ---------- */
// → { meta, blobs }: everything the tab holds. Undo steps that share the same bytes share one blob, and share it again at
// the other end: undo compares them by identity (index.html stepHistory).
function pack(d) {
  const blobs = [], at = new Map();
  const ref = b => { if (!at.has(b)) { at.set(b, blobs.length); blobs.push(b); } return at.get(b); };
  const step = s => ({ bytes: ref(s.bytes), marks: s.marks, values: s.values });
  const view = d.preFocus || d;   // maximized: the zoom from before
  const meta = {
    name: d.name, path: d.path || null, saveDir: d.saveDir || null, dirty: d.dirty, sample: d.sample,
    bytes: ref(d.bytes), marks: d.marks, values: SastraForms.values(d), history: d.history.map(step), future: d.future.map(step),
    current: d.current, sel: [...d.sel], anchor: d.anchor, zoom: view.zoom, fit: view.fit, down: api.active() === d ? downPage(d) : null,
    signWarned: !!d.signWarned, form: { signedWarned: !!d.form?.signedWarned, barClosed: !!d.form?.barClosed }
  };
  return { meta, blobs };
}
// How far down the current page the view starts (in page heights): the other window may have another size.
function downPage(d) {
  const el = api.pages.children[d.current];
  return el && !app.classList.contains('focus') ? (api.viewer.scrollTop - el.offsetTop) / Math.max(1, el.offsetHeight) : null;
}
function unpack(meta, blobs) {
  const bytes = blobs.map(b => new Uint8Array(b)), step = s => ({ bytes: bytes[s.bytes], marks: s.marks, values: s.values });
  return {
    bytes: bytes[meta.bytes],
    opts: {
      path: meta.path, dirty: meta.dirty, sample: meta.sample, at: meta.at, values: meta.values,
      carry: {
        marks: meta.marks, history: meta.history.map(step), future: meta.future.map(step), current: meta.current, sel: new Set(meta.sel), anchor: meta.anchor,
        zoom: meta.zoom, fit: meta.fit, signWarned: meta.signWarned, form: meta.form, ...(meta.saveDir ? { saveDir: meta.saveDir } : {})
      }
    }
  };
}

/* ---------- moving a tab ---------- */
// to = { win, at } (that window, that place), { point } (a new window there) or null (a new window next to this one)
async function move(d, to = null) {
  if (!desk || !d) return false;
  if (!Number.isInteger(to?.win) && api.state.docs.length < 2) return false;   // the only file: this window is already its own
  if (api.state.busy) { api.toast('Please wait for the current task to finish'); return false; }
  await SastraForms.finish();   // a form box being typed in goes along
  let r = null;
  app.inert = true;   // nothing may be changed here while the file is on its way
  try {
    await api.busy(`Moving ${d.name}…`, async () => {
      const { meta, blobs } = pack(d), m = await desk.moveBegin(to);
      if (m.error) { r = m; return; }
      for (const b of blobs) if (!(await desk.movePart(m.token, whole(b)))) { r = { error: 'gone' }; return; }
      r = await desk.moveEnd(m.token, { ...meta, at: Number.isInteger(to?.at) ? to.at : null });
    });
  } finally { app.inert = false; }
  if (!r?.ok) {
    if (!r?.cancelled) api.toast(`Couldn't move ${d.name} to the other window. It's still open here.`, true);
    return false;
  }
  await api.closeDoc(d.id, true);
  if (!api.state.docs.length) desk.closeNow();   // its last tab: the window goes too
  return true;
}
// The other end: open the file as it was, then say so.
async function take({ token, move: id, meta }) {
  const blobs = parts.get(id) || []; parts.delete(id);
  let r = { error: 'failed' };
  const job = api.startProgress({ title: `Moving ${meta.name}`, failTitle: () => `Couldn't open ${meta.name}` });
  try {
    while (api.state.busy) await sleep(100);
    await api.busy('Opening…', async () => {
      let off = null;
      const { bytes, opts } = unpack(meta, blobs);
      try {
        const d = await api.openDoc(bytes, meta.name, opts, {
          onTask: t => { off = job.onCancel(() => t.destroy()); }, isCancelled: () => job.cancelled,
          onPage: (p, n) => { if (p % 25 === 0 || p === n) job.update({ step: `Reading page ${p} of ${n}`, frac: p / n }); }
        });
        api.goTo(d.current, true);
        const el = api.pages.children[d.current];
        if (el && meta.down !== null && !app.classList.contains('focus')) api.viewer.scrollTop = el.offsetTop + meta.down * el.offsetHeight;
        r = { ok: true };
      } catch (e) { r = e.cancelled ? { cancelled: true } : { error: 'failed' }; if (!e.cancelled) console.warn(e); }
      finally { off?.(); }
    });
  } finally { job.end(); app.classList.remove('arriving'); desk.answer(token, r); }
}

/* ---------- dragging tabs ---------- */
const inRow = e => !api.state.docs.length || e.clientY <= tabsEl.getBoundingClientRect().bottom + ROW_SLACK;
// The place in the row for a mouse position: before / after the tab under it (its middle decides), after the last one
function tabSpot(x) {
  const ts = [...strip.querySelectorAll('.tab')];
  for (const [i, t] of ts.entries()) {
    const r = t.getBoundingClientRect();
    if (x < r.right) return x < r.left + r.width / 2 ? { at: i, el: t, cls: 'tab-before' } : { at: i + 1, el: t, cls: 'tab-after' };
  }
  return { at: ts.length, el: ts.at(-1) || null, cls: 'tab-after' };
}
const clearLine = () => strip.querySelectorAll('.tab-before,.tab-after').forEach(t => t.classList.remove('tab-before', 'tab-after'));
function showLine(spot) {
  if (spot?.el?.classList.contains(spot.cls)) return;
  clearLine(); spot?.el?.classList.add(spot.cls);
}
// The app's own order: the tabs left to right
function reorder(id, at) {
  const docs = api.state.docs, from = docs.findIndex(d => d.id === id); if (from < 0) return;
  const to = at > from ? at - 1 : at; if (to === from) return;
  docs.splice(to, 0, ...docs.splice(from, 1));
  api.renderTabs();
}
const byId = id => api.state.docs.find(d => d.id === id);

// Called for each tab as it is made (index.html renderTabs)
function tab(el, d) {
  el.draggable = true;
  el.addEventListener('dragstart', e => {
    e.dataTransfer.effectAllowed = 'move'; overMe = true; taken = false;
    e.dataTransfer.setData(TAB + me, JSON.stringify({ win: me, id: d.id }));
    requestAnimationFrame(() => el.classList.add('dragging'));   // after Windows took its picture
  });
  el.addEventListener('dragend', e => { el.classList.remove('dragging'); clearLine(); dropped(d, e.dataTransfer.dropEffect); });
  el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); menu(d, el, e); });
}
// Let go where no Sastra window took it: on the desktop or another program = its own window there. Windows' own answer
// (effect) can't be trusted for that: many web pages say yes to any drop. A Sastra window that took it says so within the
// wait (push-tab). Esc ends a drag with the same answer as the desktop, "none", but then the key comes up in this window
// a moment later. Over this window it was Esc (or a box is open): this window takes tabs everywhere.
async function dropped(d, effect) {
  if (!desk || taken || overMe || api.state.docs.length < 2) return;
  const point = desk.cursorPoint();   // now: the mouse moves on
  if (await escapeKey() && effect === 'none') return;
  if (!taken && byId(d.id)) move(d, { point: await point });
}
const escapeKey = () => new Promise(res => {
  const done = v => { clearTimeout(t); for (const k of ['keyup', 'keydown']) window.removeEventListener(k, key, true); res(v); };
  const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(true); } };
  const t = setTimeout(() => done(false), ESC_MS);
  for (const k of ['keyup', 'keydown']) window.addEventListener(k, key, true);
});

function over(e) {
  const from = winIn(e, TAB); if (from === null) return;
  if (from === me) overMe = true;
  if (api.blocked()) return;   // a box or a show is open: no place to put a tab
  const row = inRow(e);
  if (!row && (!desk || (from === me && api.state.docs.length < 2))) return clearLine();
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  showLine(row ? tabSpot(e.clientX) : null);
  const r = strip.getBoundingClientRect();
  if (row && strip.scrollWidth > strip.clientWidth) strip.scrollLeft += e.clientX < r.left + EDGE ? -14 : e.clientX > r.right - EDGE ? 14 : 0;
}
function drop(e) {
  const from = winIn(e, TAB); if (from === null) return;
  clearLine(); if (api.blocked()) return;
  e.preventDefault();
  const got = read(e, TAB), row = inRow(e), { at } = tabSpot(e.clientX); if (!got) return;
  if (from === me) taken = true;
  else return desk?.pullTab({ win: from, id: got.id, at, out: !row });   // the window it comes from does the moving
  if (row) return reorder(got.id, at);
  const d = byId(got.id); if (d && desk) desk.cursorPoint().then(point => move(d, { point }));
}

/* ---------- the tab's right-click menu ---------- */
const otherWindows = () => { const m = new Map(); for (const f of others.docs) m.set(f.win, [...(m.get(f.win) || []), f]); return m; };
function menu(d, el, e) {
  const items = [];
  if (desk) {
    items.push(['Move to new window', '', () => move(d), api.state.docs.length < 2]);
    for (const [win, files] of otherWindows()) items.push([`Move to the window with ${files[0].name}`, '', () => move(d, { win })]);
    items.push('-');
  }
  items.push(['Close', d.id === api.state.activeId ? 'Ctrl+W' : '', () => api.closeDoc(d.id)]);
  const r = el.getBoundingClientRect(), byKey = !e.clientX && !e.clientY;
  api.openList('tabmenu', items, byKey ? r.left + 12 : e.clientX, byKey ? r.bottom : e.clientY, byKey);
}

/* ---------- lending: pages of a file here, for another window ---------- */
async function lend({ token, id, pages }) {
  const d = byId(id); let r = { error: 'gone' };
  try {
    if (d) {
      r = { error: 'failed', name: d.name };
      for (const end = Date.now() + LEND_WAIT_MS; api.state.busy && Date.now() < end;) await sleep(100);
      if (api.state.busy) r = { error: 'busy', name: d.name };
      else if (await SastraOps.isProtected(d.bytes)) r = { error: 'protected', name: d.name };
      else await api.busy('Copying pages…', async () => {
        const all = await api.marksIn(d);   // with its marks and form values, as Save would write it
        if (!pages) { r = { data: whole(all), name: d.name, n: d.n }; return; }
        const { PDFDocument } = PDFLib, src = await PDFDocument.load(all, { ignoreEncryption: true }), out = await PDFDocument.create();
        const list = pages.filter(i => Number.isInteger(i) && i >= 0 && i < d.n);
        (await out.copyPages(src, list)).forEach(p => out.addPage(p));
        r = { data: whole(await out.save()), name: d.name, n: list.length };
      });
    }
  } finally { desk.answer(token, r); }
}
// Pages (null = all) of another window's file → { data, name, n }, or null after a toast that says why not
async function borrow(win, id, pages) {
  const r = await desk.askDoc(win, id, pages);
  if (!r.error) return r;
  api.toast(r.error === 'protected' ? `${r.name} is protected, so its pages can't be changed or copied. You can still read and print it.`
    : r.error === 'busy' ? `${r.name} is busy in its window. Try again when that has finished.` : `Couldn't get the pages of ${r.name || 'the other file'}.`, true);
  return null;
}
// Thumbnails: this window's drag says where it comes from; pagesFrom = the other window a page drag comes from, or null
const markPages = (e, id, pages) => { if (desk) e.dataTransfer.setData(PAGES + me, JSON.stringify({ win: me, docId: id, pages })); };
const pagesFrom = e => { const w = winIn(e, PAGES); return desk && w !== null && w !== me ? w : null; };
const readPages = e => { const p = read(e, PAGES); return p && Number.isInteger(p.docId) && Array.isArray(p.pages) ? { ...p, win: pagesFrom(e) } : null; };

/* ---------- which files are open where ---------- */
function report() {
  if (!desk) return;
  const list = api.state.docs.map(d => ({ id: d.id, name: d.name, n: d.n, path: d.path || null, dirty: !!d.dirty && !d.sample })), now = JSON.stringify(list);
  if (now !== told) { told = now; desk.docsChanged(list); }
}

function init(o) {
  api = o; desk = o.desk; me = desk?.winId || 0;
  app = document.getElementById('app'); tabsEl = document.getElementById('tabs'); strip = document.getElementById('tabstrip');
  window.addEventListener('dragover', over); window.addEventListener('drop', drop);
  window.addEventListener('dragleave', e => { if (!e.relatedTarget && winIn(e, TAB) !== null) { overMe = false; clearLine(); } });
  if (!desk) return;
  if (desk.extra) app.classList.add('arriving');   // made for a tab: no "Open a PDF" while the file is on its way
  desk.onOtherDocs(v => { others = v; api.othersChanged(); });
  desk.onShowDoc(id => { if (byId(id) && id !== api.state.activeId) api.activate(id); });
  desk.onTakePart(p => { if (p.drop) { parts.delete(p.move); return; } parts.set(p.move, [...(parts.get(p.move) || []), p.data]); });
  desk.onTakeDoc(q => take(q));
  desk.onPushTab(p => { taken = true; const d = byId(p.id); if (d) move(d, p.to); });
  desk.onLendDoc(q => lend(q));
}

window.SastraWindows = { init, tab, move, report, borrow, markPages, pagesFrom, readPages, others: () => others.docs, windows: () => others.windows, pack, unpack };
})();
