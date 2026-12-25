// Sastra PDF — the open main windows (a tab can have its own window, as in Acrobat), with no Electron in here:
// main.js hands in how to send to a window. Spec: docs/superpowers/specs/2026-12-25-tab-windows-design.md
// - which window was used last (files from Explorer, menu commands and updates go there)
// - which files are open in each (its page says so): the others list them under Combine, and a file already open is
//   shown where it is instead of opening twice
// - questions from one page to another ("open this file", "lend me these pages"): a window that closes answers "gone",
//   so nobody waits for ever
'use strict';

const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const cleanDocs = list => (Array.isArray(list) ? list : []).filter(d => d && Number.isInteger(d.id) && typeof d.name === 'string')
  .map(d => ({ id: d.id, name: d.name, n: Number(d.n) || 0, path: typeof d.path === 'string' ? d.path : null, dirty: !!d.dirty }));

function createWindows({ send }) {
  let entries = [], lastId = 0, lastToken = 0;   // entries: used last first
  const waiting = new Map();   // token → { entry, done }

  const tellOthers = () => {
    for (const e of entries) send(e.win, 'other-docs', { windows: entries.length, docs: entries.filter(o => o !== e).flatMap(o => o.docs.map(d => ({ win: o.id, ...d }))) });
  };
  return {
    newId: () => ++lastId,   // the page is told its number before its window exists
    add(win, { id = ++lastId, paths = [], extra = false } = {}) {
      const entry = { id, win, docs: [], paths, extra, allowClose: false, asking: null };
      entries.unshift(entry);
      return entry;
    },
    touched(entry) { if (entries.includes(entry)) entries = [entry, ...entries.filter(e => e !== entry)]; },
    gone(entry) {
      entries = entries.filter(e => e !== entry);
      for (const [token, w] of [...waiting]) if (w.entry === entry) { waiting.delete(token); w.done({ error: 'gone' }); }
      tellOthers();
    },
    front: () => entries[0] || null,
    all: () => [...entries],
    byId: id => entries.find(e => e.id === id) || null,
    of: win => entries.find(e => e.win === win) || null,
    setDocs(entry, list) { entry.docs = cleanDocs(list); tellOthers(); },
    // the one window that has all of these files open
    holder: paths => paths.length ? entries.find(e => paths.every(p => e.docs.some(d => samePath(d.path, p)))) || null : null,
    docAt(path, except) {
      for (const entry of entries) { const d = entry !== except && entry.docs.find(x => samePath(x.path, path)); if (d) return { entry, id: d.id }; }
      return null;
    },
    ask(entry, channel, data) {
      if (!entries.includes(entry)) return Promise.resolve({ error: 'gone' });
      return new Promise(done => { const token = ++lastToken; waiting.set(token, { entry, done }); send(entry.win, channel, { token, ...data }); });
    },
    answer(entry, token, value) {
      const w = waiting.get(token);
      if (w && w.entry === entry) { waiting.delete(token); w.done(value); }
    }
  };
}

// A new window for a tab. point = where the tab was let go (the window's tab row lands under it), else a step down from
// the window it came from. Never bigger than 75 × 90 % of the screen: the window it came from stays reachable.
const MIN_W = 720, MIN_H = 480, STEP = 40, GRAB = { x: 120, y: 60 };
function placeWindow({ point = null, from, area }) {
  const width = Math.round(Math.max(MIN_W, Math.min(from.width, area.width * .75)));
  const height = Math.round(Math.max(MIN_H, Math.min(from.height, area.height * .9)));
  const inside = (v, lo, size, len) => Math.round(Math.max(lo, Math.min(v, lo + len - size)));
  return {
    x: inside(point ? point.x - GRAB.x : from.x + STEP, area.x, width, area.width),
    y: inside(point ? point.y - GRAB.y : from.y + STEP, area.y, height, area.height), width, height
  };
}

module.exports = { createWindows, placeWindow };
