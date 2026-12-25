# Tabs in their own windows — Implementation Plan

> **For agentic workers:** implemented in one session on `main` (the user's rule: no feature branches), task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a tab can become its own window and go back, pages can be dragged and files combined across windows, and no unsaved work is ever lost on the way.

**Architecture:** every window loads the same `app/index.html`. `windows.js` (main process, no Electron inside) keeps the windows and carries requests between pages; `app/windows.js` drags tabs, packs an open file and opens it at the other end.

**Tech Stack:** Electron 44.7.2, plain JS, HTML drag and drop. Tests: `node --test`, playwright-core in the session's scratchpad (not in the repo).

**Spec:** docs/superpowers/specs/2026-12-25-tab-windows-design.md

## Global Constraints
- No new library, no build step; the plain-browser fallback (`window.sastra` missing) keeps working.
- Questions only in the app's own boxes. Plain, short English in the UI; Khmer-safe fonts (nothing new to do).
- The source tab closes only after the other window has the file open.
- Drag types: `application/x-sastra-tab-w<N>`, `application/x-sastra-pages-w<N>` (N = the window's number).
- Pages between windows are always copied. Files of other windows start unticked in Combine.
- Commit on `main`; no push. No private file names in anything committed.

## Review Focus
1. The other window closes, or can't open the file, half-way: the tab must stay, with its changes, and nothing hangs. (Task 1, 3)
2. Undo after a move where many steps share one copy of the bytes: undo must still work step by step. (Task 3)
3. Esc while dragging a tab outside the app: no new window. (Task 3)
4. A form with a value just typed (cursor still in the box) and a protected file: both must move whole. (Task 3)
5. Installing an update / Exit with unsaved files in a second window: that window's files must be named first. (Task 6)

---

### Task 1: windows.js — the windows and the requests between them
**Files:** Create `windows.js`; Modify `package.json` (`build.files`); Test `<scratch>/t/unit/windows.test.js`

**Interfaces — Produces:**
- `createWindows({ send(win, channel, data), later? }) → W`
- `W.add(win, { paths = [], extra = false }) → entry { id, win, docs: [], paths, extra, allowClose: false, asking: null }`
- `W.touched(entry)` (used last), `W.gone(entry)`, `W.front()`, `W.all()` (last used first), `W.byId(id)`, `W.of(win)`
- `W.setDocs(entry, list)` cleans `[{ id, name, n, path, dirty }]` and tells every window `other-docs { windows, docs: [{ win, ...doc }] }`
- `W.holder(paths) → entry|null` the one window that has all of these files open; `W.docAt(path, except) → { entry, id }|null`
- `W.ask(entry, channel, data) → Promise` sends `{ token, ...data }`; `W.answer(entry, token, value)` (only from the window asked)
- `placeWindow({ point, from, area, cascade }) → { x, y, width, height }`

- [ ] Write unit tests: order after `touched`; `other-docs` leaves out a window's own files; `holder` ignores case and answers null when files are in different windows; `ask` resolves with the answer, with `{ error:'gone' }` when the window closes, and ignores an answer from another window; `placeWindow` keeps the window inside `area`, ≤ 75 % × 90 % of it, ≥ 720 × 480, the point over its tab row; `cascade` 40 px from `from`.
- [ ] Run `node --test` → fails (no module). Implement. Run → passes. Commit.

### Task 2: main.js / preload.js — more than one main window
**Files:** Modify `main.js`, `preload.js`; Test `<scratch>/t/windows-test.js` (group 1)

**Interfaces — Produces (preload):** `winId`, `extra`, `docsChanged(list)`, `onOtherDocs(fn)`, `showIfOpen(path) → bool`, `cursorPoint() → {x,y}`, `comeForward()`, `moveBegin(to) → { token } | { error }` (`to` = `{ win }` | `{ point }` | null = beside), `movePart(token, buffer)`, `moveEnd(token, meta) → { ok }`, `onTakePart(fn)`, `onTakeDoc(fn)`, `pullTab({ win, id, at, out })`, `onPushTab(fn)`, `askDoc(win, id, pages|null) → { data, name, n } | { error, name }`, `onLendDoc(fn)`, `answer(token, value)`, `closeAnswer(ok)`; `onCloseRequest(fn({ all }))`.

- [ ] Every `win` use goes to the sender's window, the menu's window, all windows, or the front one (see the spec's list).
- [ ] Menu: File › Move Tab to New Window (`moveTab`), Close Window (Alt+F4), Exit (all).
- [ ] Test: start-up file, second launch, About, dialogs' parent and title still as before with one window. Commit.

### Task 3: app/windows.js — tabs move
**Files:** Create `app/windows.js`; Modify `app/index.html` (tabs, openDoc, runOpen, menus, boot); Test group 2

**Interfaces — Produces:** `SastraWindows.init(api)`, `.tab(el, d)` (drag + right-click), `.move(d, to)`, `.report()`, `.others()`, `.pack(d)`, `.unpack(meta, blobs)`; `openDoc(bytes, name, opts)` accepts `opts.carry`, `opts.at`.

- [ ] Tests: reorder; tear off onto the page area and outside; Esc; dock back at the line; move from the right-click menu; the only tab can't be torn off; unsaved dot, marks, undo/redo, form values (typed a moment ago), page, zoom, selection survive; a protected file moves; a file that won't open at the other end stays; the emptied window closes; a file already open elsewhere comes to the front.
- [ ] Implement, run, commit.

### Task 4: pages between windows
**Files:** Modify `app/index.html` (thumbnail drag, `copyPagesTo`), `app/windows.js` (lend); Test group 3
- [ ] Tests: red line in the other window's panel; drop copies there as one undo step, the source unchanged; drop on a tab = at the end; protected source says so; the source's unsaved marks are in the copy. Implement, commit.

### Task 5: combine across windows
**Files:** Modify `app/index.html` (`renderCombine`, `combine`); Test group 4
- [ ] Tests: other window's file listed, marked, unticked; ticked + own file → one tab with both, in list order; the list follows a rename / close there; protected refused. Implement, commit.

### Task 6: closing, Exit, updates, theme
**Files:** Modify `app/index.html`, `main.js`; Test group 5
- [ ] Tests: X asks only about its own files and says "this window"; Exit asks per window, Cancel closes nothing; the update question names the other window's files; a theme change reaches the other window. Implement, commit.

### Task 7: real mouse, regressions, notes
- [ ] A real drag (Windows mouse events) between two windows, out of the app, and Esc.
- [ ] CLAUDE.md: layout, "Tabs in windows", status, what the release notes need. Commit.
