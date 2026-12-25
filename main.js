// Sastra PDF — Electron main process
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeTheme, screen } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs/promises');
const fsSync = require('fs');
const { execFile } = require('child_process');
const menu = require('./explorer-menu');
const updates = require('./updater');
const store = require('./store');
const storeUpdates = require('./store-update');
const { createWindows, placeWindow } = require('./windows');

const APP_NAME = 'Sastra PDF';
// Window title: "Sastra PDF v1.0.0", plus " (dev)" when run from source (pnpm start / run.bat).
const APP_TITLE = `${APP_NAME} v${app.getVersion()}${app.isPackaged ? '' : ' (dev)'}`;
// The main windows, used last first: usually one, more when a tab was given its own (windows.js). Each page's request is
// answered for the window that asked; files from Explorer and menu commands without a window go to the front one.
const W = createWindows({ send: (w, channel, data) => { if (!w.isDestroyed()) w.webContents.send(channel, data); } });
const windowOf = e => W.of(BrowserWindow.fromWebContents(e.sender));   // the main window's entry; null for the task window
const frontWin = () => W.front()?.win || null;
let allowClose = false;     // an update is being installed: every window closes without asking
let up = null;              // automatic updates (updater.js), only in the installed app
let storeUp = null;         // the Store copy's update state (store-update.js), started when its window first asks

// The Microsoft Store copy (store.js): Windows says so (process.windowsStore). Tests only (never in the installed app):
// SASTRA_STORE_TEST=1 makes `electron .` act as one.
const STORE = store.isStoreCopy({ windowsStore: process.windowsStore, test: !app.isPackaged && process.env.SASTRA_STORE_TEST === '1' });
const STORE_INFO = STORE ? store.readStoreInfo(path.join(__dirname, 'store.json')) : null;   // its Store ID, for Check for Updates
// Its own settings folder name: the single-instance lock is named from that path, and an installer copy on the same PC
// uses "Sastra PDF". Windows keeps the Store copy's files apart already, but not the lock's name.
if (process.windowsStore) app.setPath('userData', path.join(app.getPath('appData'), 'Sastra PDF Store'));

// Installer hooks (build/installer.nsh): "Sastra PDF.exe --explorer-menu=install|uninstall|release|add-package"
// sets up the File Explorer right-click menu and exits — before the single-instance lock, with no window.
const menuCmd = (process.argv.find(a => a.startsWith('--explorer-menu=')) || '').slice('--explorer-menu='.length);
if (menuCmd) {
  const res = path.join(process.resourcesPath, 'explorer-menu');
  // the Store copy's menu comes with its package (build/store-manifest.xml): nothing to set up or remove
  process.exit(STORE ? 0 : app.isPackaged ? menu.runCommand(menuCmd, {
    installDir: path.dirname(process.execPath), exe: process.execPath,
    dll: path.join(res, 'SastraMenu.dll'), msix: path.join(res, menu.PKG + '.msix'),
    silent: process.argv.includes('--silent')
  }) : 2);   // 2: only the installed app can register the menu
}

// Only one Sastra PDF runs; a second launch ("Open with") hands its files to it.
if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', (_e, argv) => {
    if (handleTask(argv)) return;
    const files = pdfArgs(argv);
    if (files.length) remember('open', path.dirname(files[0]));   // opened from Explorer: the next Open starts there
    if (!W.front()) { createWindow({ paths: files }); return; }   // only the task window was open
    const entry = W.holder(files) || W.front();   // already open in one of the windows: that one
    bringUp(entry.win);
    if (files.length) sendTo(entry, 'open-paths', files);
  });
}

function pdfArgs(argv) {
  return argv.slice(1).filter(a => /\.pdf$/i.test(a) && !a.startsWith('--')).map(a => path.resolve(a));
}

// Windows won't let a program in the background take the front (its taskbar button only flashes) — e.g. when
// Sastra was already running behind another program, or you clicked elsewhere while it started. A moment
// "always on top" still puts the window above the other programs.
function bringUp(w) {
  if (w.isMinimized()) w.restore();
  w.setAlwaysOnTop(true); w.show(); w.focus(); w.setAlwaysOnTop(false);
}

// The logo row is the title bar: Windows' own bar is 8 px shorter when maximized (its edge goes off-screen), so
// the app would jump. Windows still draws minimize / maximize / close over the row's right end, in the
// page's colours (--chrome / --fg in app/index.html); the File / Edit / View / Help menu opens from ☰.
const BAR_H = 44;   // the logo row without its 1 px bottom line (app/index.html .menubar)
const BAR_COLORS = { light: { color: '#efece8', symbolColor: '#23201c' }, dark: { color: '#1f1d1b', symbolColor: '#ece8e2' } };
const barColors = () => BAR_COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
function paintBar() { for (const { win } of W.all()) win.setTitleBarOverlay(barColors()); }

// bounds: a tab's own window (placeWindow), else the usual maximized one → its entry (windows.js), plus
// loaded / closed (promises) and isLoaded: only a loaded page can be sent anything
function createWindow({ paths = [], bounds = null } = {}) {
  allowClose = false;   // a window opened again later must ask again
  const id = W.newId();
  const win = new BrowserWindow({
    width: 1400, height: 900, ...bounds, minWidth: 720, minHeight: 480,
    title: APP_TITLE,
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#efece8',
    titleBarStyle: 'hidden', titleBarOverlay: { ...barColors(), height: BAR_H },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      additionalArguments: ['--sastra-title=' + APP_TITLE, '--sastra-win=' + id, ...(bounds ? ['--sastra-extra'] : [])]   // read by preload.js
    }
  });
  const entry = W.add(win, { id, paths, extra: !!bounds });
  entry.loaded = new Promise(res => win.webContents.once('did-finish-load', () => { entry.isLoaded = true; res(); }));
  entry.closed = new Promise(res => win.once('closed', res));
  win.on('focus', () => W.touched(entry));
  win.once('ready-to-show', () => { if (!bounds) win.maximize(); bringUp(win); });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));

  // Links in documents open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  // full screen has no caption buttons: the page stops keeping room for them
  win.on('enter-full-screen', () => win.webContents.send('full-screen', true));
  win.on('leave-full-screen', () => win.webContents.send('full-screen', false));

  // Ask the page about unsaved changes before closing (not one that never loaded or crashed: it couldn't answer).
  win.on('close', e => {
    if (allowClose || entry.allowClose || !entry.isLoaded || win.webContents.isCrashed()) return;
    e.preventDefault();
    askClose(entry, false).then(ok => { if (ok) closeNow(entry); });
  });
  win.on('closed', () => {
    W.gone(entry); dropMoves(entry);
    if (!W.front()) closeTextWindow();   // the hidden text window must not keep the app running
  });
  return entry;
}
const closeNow = entry => { entry.allowClose = true; if (!entry.win.isDestroyed()) entry.win.close(); };
// → true: this window may close. The page asks in its own dialog (unsaved changes), so it must be visible — e.g. closed
// from the taskbar. X clicked again while the question is open: the same question.
function askClose(entry, all) {
  if (entry.win.isMinimized()) entry.win.restore();
  entry.win.focus();
  return entry.asking ??= W.ask(entry, 'close-request', { all }).then(r => { entry.asking = null; return r === true || r?.error === 'gone'; });
}
// File > Exit: every window with unsaved files asks first; Cancel in one of them closes none.
async function exitAll() {
  for (const entry of W.all()) if (entry.docs.some(d => d.dirty) && !(await askClose(entry, true))) return;
  for (const entry of W.all()) closeNow(entry);
}
const sendTo = (entry, channel, data) => entry.loaded.then(() => { if (!entry.win.isDestroyed()) entry.win.webContents.send(channel, data); });

// a menu command goes to the window whose menu it was
function send(cmd, w) { ((w && W.of(w)?.win) || frontWin())?.webContents.send('menu', cmd); }

/* ---------- File Explorer menu jobs (SastraMenu.dll → --sastra-task / --sastra-list) ---------- */
let taskWin = null, taskReady = false, taskQueue = [];
const TASK_W = 440;
// true when argv is a menu job (handled, or empty because its files are gone)
function handleTask(argv) {
  const t = menu.parseTaskArgs(argv); if (!t) return false;
  const paths = menu.readTaskList(t.list);
  if (!paths.length) return true;
  if (t.task === 'combine') { if (!W.front()) createWindow(); sendToFront('combine-paths', paths); }
  else { taskQueue.push({ task: t.task, paths }); openTaskWindow(); flushTasks(); }
  return true;
}
function sendToFront(channel, data) {
  const entry = W.front();
  sendTo(entry, channel, data);
  if (entry.win.isVisible()) bringUp(entry.win);
}
function openTaskWindow() {
  if (taskWin) { bringUp(taskWin); return; }
  taskReady = false;
  taskWin = new BrowserWindow({
    // no Windows title bar: it looks like the app's own boxes (drag it anywhere; Cancel/Close/Esc close it)
    frame: false, width: TASK_W, height: 140, useContentSize: true, resizable: false, maximizable: false, fullscreenable: false,
    title: APP_NAME, icon: path.join(__dirname, 'build', 'icon.png'), backgroundColor: '#efece8', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      additionalArguments: ['--sastra-title=' + APP_TITLE] }
  });
  taskWin.setMenu(null);
  taskWin.once('ready-to-show', () => bringUp(taskWin));
  taskWin.loadFile(path.join(__dirname, 'app', 'task.html'));
  taskWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  taskWin.webContents.on('will-navigate', e => e.preventDefault());
  taskWin.on('closed', () => { taskWin = null; taskReady = false; taskQueue = []; });
}
function flushTasks() { if (taskWin && taskReady) for (const b of taskQueue.splice(0)) taskWin.webContents.send('task-batch', b); }
ipcMain.on('task-ready', e => { if (taskWin && e.sender === taskWin.webContents) { taskReady = true; flushTasks(); } });
// a question in the task window ("already there"): bring it up so it's seen
ipcMain.on('task-focus', e => { if (taskWin && e.sender === taskWin.webContents) bringUp(taskWin); });
// The task window is as tall as its contents (task.js measures them): small while working, taller with problems.
ipcMain.on('task-size', (e, h) => {
  if (taskWin && e.sender === taskWin.webContents && Number.isFinite(h)) taskWin.setContentSize(TASK_W, Math.max(100, Math.min(420, Math.ceil(h))));
});

function buildMenu() {
  // registerAccelerator:false = shortcut is shown in the menu, but the page handles the key itself.
  const k = (label, accelerator, cmd) => ({ label, accelerator, registerAccelerator: false, click: (_i, w) => send(cmd, w) });
  const template = [
    { label: '&File', submenu: [
      k('&Open…', 'Ctrl+O', 'open'),
      { type: 'separator' },
      k('&Save', 'Ctrl+S', 'save'),
      k('Save &As…', 'Ctrl+Shift+S', 'saveAs'),
      k('Save as &Reduced Size PDF…', undefined, 'saveReduced'),
      { type: 'separator' },
      k('&Print…', 'Ctrl+P', 'print'),
      { type: 'separator' },
      k('&Close Tab', 'Ctrl+W', 'closeTab'),
      k('Next Ta&b', 'Ctrl+Tab', 'nextTab'),
      k('Pre&vious Tab', 'Ctrl+Shift+Tab', 'prevTab'),
      k('&Move Tab to New Window', undefined, 'moveTab'),
      { type: 'separator' },
      { label: 'Close Wi&ndow', accelerator: 'Alt+F4', click: (_i, w) => (w || frontWin())?.close() },
      { label: 'E&xit', click: exitAll }   // every window
    ]},
    { label: '&Edit', submenu: [
      k('&Undo', 'Ctrl+Z', 'undo'),
      k('&Redo', 'Ctrl+Y', 'redo'),
      { type: 'separator' },
      k('Select &All Pages', 'Ctrl+A', 'selectAll'),
      k('&Delete Pages', 'Delete', 'delete'),
      { type: 'separator' },
      k('Rotate &Left', 'Ctrl+Shift+L', 'rotL'),
      k('Rotate &Right', 'Ctrl+Shift+R', 'rotR'),
      { type: 'separator' },
      k('&Crop Pages', undefined, 'crop')
    ]},
    { label: '&View', submenu: [
      k('Zoom &In', 'Ctrl+=', 'zoomIn'),
      k('Zoom &Out', 'Ctrl+-', 'zoomOut'),
      k('&Actual Size', 'Ctrl+1', 'actual'),
      k('Fit &Page', 'Ctrl+0', 'fitPage'),
      k('Fit &Width', 'Ctrl+2', 'fitWidth'),
      { type: 'separator' },
      k('&Hand Tool', 'H', 'hand'),
      k('&Select Tool', 'V', 'select'),
      { type: 'separator' },
      { label: '&Two-Page View', click: (_i, w) => send('twoPage', w) },
      k('&Maximize Page Area', 'F', 'focus'),
      k('P&resent from This Page', 'Shift+F5', 'present'),
      k('Present from the &Beginning', 'F5', 'presentStart'),
      { label: '&Theme', submenu: [
        { id: 'theme-system', label: '&System', type: 'radio', click: (_i, w) => send('themeSystem', w) },
        { id: 'theme-light', label: '&Light', type: 'radio', click: (_i, w) => send('themeLight', w) },
        { id: 'theme-dark', label: '&Dark', type: 'radio', click: (_i, w) => send('themeDark', w) }
      ]},
      { label: '&Full Screen', accelerator: 'F11', click: (_i, w) => { w ||= frontWin(); w?.setFullScreen(!w.isFullScreen()); } },
      { type: 'separator' },
      { label: 'Developer Tools', accelerator: 'Ctrl+Shift+I', click: (_i, w) => (w || frontWin())?.webContents?.toggleDevTools() }
    ]},
    { label: '&Help', submenu: [
      { label: 'Check for &Updates…', click: (_i, w) => send('checkUpdates', w) },   // answers in the page's own boxes
      { label: "What's &New", click: (_i, w) => send('whatsNew', w) },   // the page's What's new window (notes.js)
      { label: '&About Sastra PDF', click: (_i, w) => send('about', w) }   // the page shows its own About screen
    ]}
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------- IPC ---------- */
const PDF_FILTER = [{ name: 'PDF documents', extensions: ['pdf'] }];

async function readPdf(p) {
  const buf = await fs.readFile(p);
  return { path: p, name: path.basename(p), data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
}

// The folders Open and Save used last, kept across restarts: since Electron 43 a dialog without defaultPath always starts
// in Downloads. <userData>\folders.json = { open, save }. A file opened from Explorer counts for Open; a folder that is
// gone (or nothing yet) → Documents.
const folders = { open: null, save: null };
let foldersRead = null;
const readFolders = () => foldersRead ??= fs.readFile(path.join(app.getPath('userData'), 'folders.json'), 'utf8').then(t => {
  const o = JSON.parse(t); for (const k of ['open', 'save']) if (typeof o[k] === 'string' && path.isAbsolute(o[k])) folders[k] = o[k];
}, () => {}).catch(() => {});
async function remember(kind, dir){
  await readFolders();
  if (!dir || folders[kind] === dir) return;
  folders[kind] = dir;
  await fs.writeFile(path.join(app.getPath('userData'), 'folders.json'), JSON.stringify(folders)).catch(() => {});
}
async function startIn(kind){ await readFolders(); const d = folders[kind]; return d && await isDir(d) ? d : app.getPath('documents'); }

const askerWin = e => BrowserWindow.fromWebContents(e.sender);   // a file dialog belongs to the window that asked
ipcMain.handle('open-dialog', async e => {
  const r = await dialog.showOpenDialog(askerWin(e), { title: 'Open PDF', defaultPath: await startIn('open'), properties: ['openFile', 'multiSelections'], filters: PDF_FILTER });
  if (r.canceled) return [];
  if (r.filePaths.length) remember('open', path.dirname(r.filePaths[0]));
  // only the names: the page reads each file itself (read-file), so its progress box can say which one
  return r.filePaths.map(p => ({ path: p, name: path.basename(p) }));
});

ipcMain.handle('read-file', async (_e, p) => {
  try { return await readPdf(p); } catch (e) { return { path: p, name: path.basename(p), error: e.message }; }
});

ipcMain.handle('write-file', async (_e, { filePath, data }) => {
  await fs.writeFile(filePath, Buffer.from(data));
  return filePath;
});

// Right-click Reduce file size: the smaller file replaces the original, or the original is kept as backupName (task window only)
ipcMain.handle('swap-in', async (e, { filePath, data, backupName }) => {
  if (!taskWin || e.sender !== taskWin.webContents) throw new Error('not allowed');
  await menu.swapIn(filePath, Buffer.from(data), backupName || undefined);
  return filePath;
});

// A folder from the page: a bare drive ("E:", the folder of E:\Report.pdf) becomes "E:\" (path.isAbsolute says no to "E:")
const folderFrom = d => typeof d === 'string' && /^[a-z]:$/i.test(d) ? d + '\\' : d;
ipcMain.handle('save-dialog', async (e, { defaultName, data, kind, dir: pageDir }) => {
  const dir = folderFrom(pageDir), ext = (path.extname(defaultName).slice(1) || 'pdf').toLowerCase();
  const names = { pdf: 'PDF document', png: 'PNG image', jpg: 'JPEG image' };
  // dir: where the doc came from (Combine from the Explorer menu), else the last folder used
  const start = typeof dir === 'string' && path.isAbsolute(dir) && await isDir(dir) ? dir : await startIn('save');
  const r = await dialog.showSaveDialog(askerWin(e), {
    title: kind === 'export' ? 'Export' : kind === 'pdf' ? 'Save as PDF' : kind === 'reduced' ? 'Save as Reduced Size PDF' : 'Save As',
    defaultPath: path.join(start, defaultName),
    filters: [{ name: names[ext] || ext.toUpperCase(), extensions: [ext] }]
  });
  if (r.canceled || !r.filePath) return null;
  remember('save', path.dirname(r.filePath));
  await fs.writeFile(r.filePath, Buffer.from(data));
  return r.filePath;
});

// Saving several files (Split / Export "Save to folder", Explorer-menu jobs): the page picks the folder(s),
// asks `name-clashes`, shows the Replace / Keep both / Cancel question in its OWN box (never a Windows box,
// so it looks like the rest of the app), then gets the final names from `resolve-names`.
const exists = p => fs.access(p).then(() => true, () => false);
const numbered = (name, k) => { const ext = path.extname(name); return `${name.slice(0, name.length - ext.length)} (${k})${ext}`; };
// groups = [{ dir, names }] → file names only (never a path); the same name twice in one group gets " (2)", like Explorer
function nameGroups(groups) {
  return (Array.isArray(groups) ? groups : []).map(g => {
    const seen = new Set(), names = (Array.isArray(g.names) ? g.names : []).map(n => {
      const base = path.basename(String(n)); let name = base, k = 1;
      while (seen.has(name.toLowerCase())) name = numbered(base, ++k);
      seen.add(name.toLowerCase()); return name;
    });
    return { dir: String(folderFrom(g.dir)), names, seen };
  });
}
async function clashesOf(gs) {
  const clash = [];
  for (const g of gs) for (const n of g.names) if (await exists(path.join(g.dir, n))) clash.push({ g, n });
  return clash;
}
// → { count: 0 } or { count, message, detail } for the page's question
ipcMain.handle('name-clashes', async (_e, groups) => {
  const gs = nameGroups(groups), clash = await clashesOf(gs);
  if (!clash.length) return { count: 0 };
  return {
    count: clash.length,
    message: clash.length === 1 ? `"${clash[0].n}" is already in ${gs.length > 1 ? 'its folder' : 'this folder'}.` : `${clash.length} of these files are already in ${gs.length > 1 ? 'their folders' : 'this folder'}.`,
    detail: 'Replace them, or keep both? With Keep both the new files get a number added to their name.'
  };
});
// choice 'keep': a clashing name gets the first free " (n)"; otherwise (replace / no clash) names stay → final names per group
ipcMain.handle('resolve-names', async (_e, groups, choice) => {
  const gs = nameGroups(groups);
  const clash = choice === 'keep' ? await clashesOf(gs) : [];
  const out = [];
  for (const g of gs) {
    const list = [];
    for (const n of g.names) {
      let name = n;
      if (clash.some(c => c.g === g && c.n === n)) {
        let k = 1;
        do name = numbered(n, ++k); while (g.seen.has(name.toLowerCase()) || await exists(path.join(g.dir, name)));
        g.seen.add(name.toLowerCase());
      }
      list.push(name);
    }
    out.push(list);
  }
  return out;
});
// Split / Export with several files: pick the folder first, before anything is made → { dir } or null
ipcMain.handle('pick-folder', async (e, { title } = {}) => {
  const r = await dialog.showOpenDialog(askerWin(e), {
    title: String(title || 'Choose a folder'), buttonLabel: 'Save here',
    defaultPath: await startIn('save'), properties: ['openDirectory', 'createDirectory']
  });
  if (r.canceled || !r.filePaths.length) return null;
  remember('save', r.filePaths[0]);
  return { dir: r.filePaths[0] };
});
const isDir = p => fs.stat(p).then(s => s.isDirectory(), () => false);
// Explorer-menu "… to folder": only "<existing folder>\<one name>" is ever made.
ipcMain.handle('make-dir', async (_e, dir) => {
  const d = path.resolve(String(dir));
  if (!(await isDir(path.dirname(d)))) return { error: 'its folder is gone' };
  try { await fs.mkdir(d); } catch (e) { if (e.code !== 'EEXIST') return { error: e.code === 'EPERM' || e.code === 'EACCES' ? 'no permission' : e.message }; }
  return (await isDir(d)) ? { dir: d } : { error: 'a file already has that name' };
});

ipcMain.on('close-now', e => { const entry = windowOf(e); if (entry) closeNow(entry); });   // its last tab was moved away
ipcMain.on('set-title', (e, t) => { windowOf(e)?.win.setTitle(String(t)); });

/* ---------- several windows: a tab can have its own (windows.js, app/windows.js) ---------- */
ipcMain.on('docs-changed', (e, list) => { const entry = windowOf(e); if (entry) W.setDocs(entry, list); });
ipcMain.on('answer', (e, token, value) => { const entry = windowOf(e); if (entry) W.answer(entry, token, value); });
ipcMain.on('come-forward', e => { const entry = windowOf(e); if (entry) bringUp(entry.win); });
ipcMain.handle('cursor-point', () => screen.getCursorScreenPoint());
// A file already open in another window is shown there instead of opening twice
ipcMain.handle('show-if-open', (e, p) => {
  const at = W.docAt(p, windowOf(e)); if (!at) return false;
  at.entry.win.webContents.send('show-doc', at.id); bringUp(at.entry.win);
  return true;
});
// Moving a tab: the page that has it sends the file's bytes one version at a time (undo steps can hold many versions of a
// big file), then the rest; the page at the other end opens it and says so. Only then does the first page close its tab.
const moves = new Map();   // token → { from, target, fresh }
let lastMove = 0;
ipcMain.handle('move-begin', async (e, to) => {
  const from = windowOf(e); if (!from) return { error: 'gone' };
  const fresh = !Number.isInteger(to?.win);
  let target;
  if (fresh) {
    const point = Number.isFinite(to?.point?.x) && Number.isFinite(to?.point?.y) ? { x: Math.round(to.point.x), y: Math.round(to.point.y) } : null;
    const area = (point ? screen.getDisplayNearestPoint(point) : screen.getDisplayMatching(from.win.getBounds())).workArea;
    target = createWindow({ bounds: placeWindow({ point, from: from.win.getNormalBounds(), area }) });
  } else target = W.byId(to.win);
  if (!target || target === from) return { error: 'gone' };
  const token = ++lastMove; moves.set(token, { from, target, fresh });
  await Promise.race([target.loaded, target.closed]);
  if (target.win.isDestroyed() || !moves.has(token)) { moves.delete(token); return { error: 'gone' }; }
  return { token };
});
const moveOf = (e, token) => { const m = moves.get(token); return m && m.from === windowOf(e) && !m.target.win.isDestroyed() ? m : null; };
ipcMain.handle('move-part', (e, token, data) => {
  const m = moveOf(e, token); if (!m) return false;
  m.target.win.webContents.send('take-part', { move: token, data });
  return true;
});
ipcMain.handle('move-end', async (e, token, meta) => {
  const m = moveOf(e, token); moves.delete(token);
  if (!m) return { error: 'gone' };
  const r = await W.ask(m.target, 'take-doc', { move: token, meta });
  if (r?.ok) bringUp(m.target.win); else closeFresh(m);
  return r;
});
// A window made for a tab that never arrived closes again.
function closeFresh(m) { if (m.fresh && !m.target.win.isDestroyed() && !m.target.docs.length) closeNow(m.target); }
// The window a tab was coming from is gone half-way
function dropMoves(entry) {
  for (const [token, m] of [...moves]) if (m.from === entry) {
    moves.delete(token);
    if (!m.target.win.isDestroyed()) m.target.win.webContents.send('take-part', { move: token, drop: true });
    closeFresh(m);
  }
}
// A tab of window `win` let go over the window that asks: dock it there (at = its place), or give it its own window (out)
ipcMain.on('pull-tab', (e, o) => {
  const me = windowOf(e), from = W.byId(o?.win);
  if (!me || !from || !Number.isInteger(o.id)) return;
  from.win.webContents.send('push-tab', { id: o.id, to: o.out ? { point: screen.getCursorScreenPoint() } : { win: me.id, at: o.at } });
});
// Pages (null = all) of a file open in another window, for Combine and pages dragged across → { data, name, n } | { error, name }
ipcMain.handle('ask-doc', (_e, o) => {
  const entry = W.byId(o?.win);
  return entry ? W.ask(entry, 'lend-doc', { id: o.id, pages: o.pages ?? null }) : { error: 'gone' };
});
// The page owns the theme choice; the title bar and the View > Theme radio follow it.
ipcMain.on('set-theme', (_e, t) => {
  if (!['system', 'light', 'dark'].includes(t)) return;
  nativeTheme.themeSource = t;
  const item = Menu.getApplicationMenu()?.getMenuItemById('theme-' + t);
  if (item) item.checked = true;
  paintBar();
});
// ☰ in the logo row (or Alt / F10): the app menu drops down under it — x, y in the page's pixels
ipcMain.on('show-menu', (e, x, y) => {
  const win = windowOf(e)?.win; if (!win) return;
  Menu.getApplicationMenu()?.popup({ window: win, x: Math.max(0, Math.round(+x) || 0), y: Math.max(0, Math.round(+y) || 0) });
});
ipcMain.on('show-folder', (_e, p) => { if (p) shell.showItemInFolder(p); });

/* Printing: the page draws every sheet itself (app/print.js) and fills #printArea; this sends it,
   with no system dialog, to the printer chosen in the page's Print window. */
const PAPERS = ['A3', 'A4', 'A5', 'Letter', 'Legal'];
const DUPLEX = ['simplex', 'shortEdge', 'longEdge'];
// Electron's printer list no longer says which one is the default; Windows keeps it as
// "Name,winspool,Ne01:" (printer names can't contain a comma).
const defaultPrinter = () => new Promise(res => execFile('reg.exe',
  ['query', 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows', '/v', 'Device'], { windowsHide: true },
  (err, out) => { const m = !err && /Device\s+REG_SZ\s+([^,\r\n]+)/.exec(out); res(m ? m[1].trim() : ''); }));
async function printerList(wc) {
  const [list, def] = await Promise.all([wc.getPrintersAsync(), defaultPrinter()]);
  return list.map(p => ({ name: p.name, displayName: p.displayName || p.name, isDefault: p.name === def }));
}
ipcMain.handle('printers', e => printerList(e.sender));

// Form boxes whose font can't show what was typed (Khmer): the text set by Chromium in a hidden window (app/textbox.html,
// the app's own Noto Sans Khmer, shaped correctly) and printed to a one-page PDF the size of the box. app/form-look.js
// makes that page the box's look in the saved file. One window, reused; one job at a time.
let textWin = null, textReady = null, textQueue = Promise.resolve();
function closeTextWindow() { if (textWin && !textWin.isDestroyed()) textWin.destroy(); textWin = textReady = null; }
function textWindow() {
  if (textWin && !textWin.isDestroyed() && textReady) return textReady;
  textWin = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  textWin.webContents.on('will-navigate', e => e.preventDefault());
  textWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  textReady = textWin.loadFile(path.join(__dirname, 'app', 'textbox.html')).then(() => textWin);
  textReady.catch(() => closeTextWindow());
  return textReady;
}
const MIN_PAGE = 72;   // pt: Chromium refuses a page under about an inch ("content area is empty"); form-look.js keeps only the box's part
const num = (v, lo, hi, d) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
async function makeTextPdf(o) {
  const style = {
    text: String(o?.text ?? '').slice(0, 20000),
    width: num(o?.width, 1, 14400, 100), height: num(o?.height, 1, 14400, 20),
    fontSize: num(o?.fontSize, 0, 300, 0), padding: num(o?.padding, 0, 50, 2),
    color: (Array.isArray(o?.color) ? o.color : [0, 0, 0]).slice(0, 3).map(c => num(c, 0, 1, 0)),
    align: [0, 1, 2].includes(o?.align) ? o.align : 0, multiline: !!o?.multiline, comb: Math.floor(num(o?.comb, 0, 1000, 0)),
    // the form's own font names (installed fonts, tried first): plain names only, never CSS
    families: (Array.isArray(o?.families) ? o.families : []).slice(0, 4).map(f => String(f).replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 64)).filter(Boolean)
  };
  const w = await textWindow();
  // the values go in as JSON, never as HTML
  const ok = await w.webContents.executeJavaScript(`window.layout(${JSON.stringify(style)})`);
  if (!ok) return null;
  const data = await w.webContents.printToPDF({
    pageSize: { width: Math.max(style.width, MIN_PAGE) / 72, height: Math.max(style.height, MIN_PAGE) / 72 }, margins: { marginType: 'none' },
    printBackground: false, preferCSSPageSize: false, generateTaggedPDF: false
  });
  return new Uint8Array(data);
}
ipcMain.handle('text-pdf', (e, o) => {
  if (!windowOf(e)) return null;
  const job = textQueue.then(() => makeTextPdf(o)).catch(err => { console.warn('text-pdf: ' + (err?.message || err)); return null; });
  textQueue = job;
  return job;
});
ipcMain.handle('print', (e, o = {}) => new Promise(res => {
  e.sender.print({
    silent: true, printBackground: true, landscape: false, collate: true,
    deviceName: String(o.deviceName || ''),
    copies: Math.max(1, Math.min(999, Math.floor(+o.copies) || 1)),
    color: o.color !== false,
    duplexMode: DUPLEX.includes(o.duplexMode) ? o.duplexMode : 'simplex',
    pageSize: PAPERS.includes(o.pageSize) ? o.pageSize : 'A4',
    margins: { marginType: 'none' }   // each sheet image is exactly one sheet of paper
  }, (ok, reason) => res({ ok, reason: ok ? '' : String(reason || '') }));
}));
// "Properties": Windows' own Printing preferences for that printer (tray, quality…). Unlike Acrobat's
// per-job Properties, what is changed there stays as the printer's default for this user.
ipcMain.handle('printer-prefs', async (e, name) => {
  if (!(await printerList(e.sender)).some(p => p.name === name)) return false;
  execFile('rundll32.exe', ['printui.dll,PrintUIEntry', '/e', '/n', name], () => {});
  return true;
});
ipcMain.handle('app-version', () => app.getVersion());

/* Automatic updates (updater.js). The page asks about unsaved changes BEFORE install-update: quitAndInstall starts the
   installer at once and it closes the app by force, so nothing may be left to ask by then. */
ipcMain.handle('check-updates', () => up ? up.checkNow() : { kind: 'dev' });
ipcMain.handle('install-update', () => {
  const block = updates.installBlock({ downloaded: up && up.downloaded(), taskOpen: !!taskWin });
  if (block) return { ok: false, reason: block };
  allowClose = true;   // before: the app quits a moment after the installer starts
  if (up.install()) return { ok: true };
  allowClose = false;  // it didn't start: closing must ask about unsaved changes again
  return { ok: false, reason: 'failed' };
});
/* The Store copy's update badge and panel (store-update.js, app/update-panel.js). Starting here, at the main window's
   first question, means a right-click job alone never checks. The helper program does the talking to the Store. */
function startStoreUpdates() {
  const log = updates.logTo(path.join(os.tmpdir(), 'Sastra PDF', 'update.log'));
  const fake = !app.isPackaged && process.env.SASTRA_STORE_HELPER;   // tests only, never in the installed app
  const run = storeUpdates.makeRun(fake
    ? { command: process.execPath, prefix: [fake], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, log }
    : { command: path.join(process.resourcesPath, 'store-update', 'SastraStoreUpdate.exe'), log });
  storeUp = storeUpdates.createStoreUpdater({
    run, log, current: app.getVersion(),
    send: s => { for (const { win } of W.all()) win.webContents.send('store-update', s); },   // the badge is in every window
    hwnd: () => frontWin()?.getNativeWindowHandle().readBigUInt64LE(0).toString() ?? null,
    taskOpen: () => !!taskWin,
    // Loading it is what asks Windows to open the app again after the update closes it (store-update/restart.cpp)
    registerRestart: () => { if (app.isPackaged) process.dlopen({ exports: {} }, path.join(process.resourcesPath, 'store-update', 'SastraRestart.node')); }
  });
  storeUp.start();
}
ipcMain.handle('store-update', async (_e, action) => {
  if (!STORE) return null;
  if (!storeUp) startStoreUpdates();
  if (action === 'state') return storeUp.state();
  if (action === 'check') return storeUp.checkNow();
  if (action === 'download') return storeUp.download();
  if (action === 'open-store') { shell.openExternal(store.storePageUrl(STORE_INFO)).catch(() => {}); return {}; }
  if (action === 'install') {
    allowClose = true;   // before: Windows closes the app to install, and the page has already asked about unsaved changes
    const r = await storeUp.install();
    if (!r.ok) allowClose = false;   // it didn't happen: closing must ask again
    return r;
  }
  return null;
});
// After a silent update the right-click menu may have fallen back to "Show more options" (explorer-menu.js
// repairNeeded): 'check' → { needed }, 'later' → not again for this version, 'fix' → the installer's own setup step,
// run as a separate process so the window doesn't freeze while Windows asks for permission.
ipcMain.handle('menu-repair', async (_e, action) => {
  if (action === 'check') {
    return { needed: app.isPackaged && !STORE && menu.repairNeeded({
      build: menu.windowsBuild(), msixExists: fsSync.existsSync(path.join(process.resourcesPath, 'explorer-menu', menu.PKG + '.msix')),
      state: menu.readState(), version: app.getVersion()
    }) };
  }
  if (action === 'later') { menu.writeState({ asked: app.getVersion() }); return {}; }
  if (action === 'fix') {
    await new Promise(res => execFile(process.execPath, ['--explorer-menu=install'], { windowsHide: true }, () => res()));
    const st = menu.readState();
    return { result: st.mode === 'package' ? 'ok' : st.declined === '1' ? 'declined' : 'failed' };
  }
  return {};
});
ipcMain.handle('initial-paths', e => windowOf(e)?.paths.splice(0) || []);

app.whenReady().then(() => {
  app.setAppUserModelId('kh.sastra.pdf');
  // Once, before any window: on Windows setApplicationMenu puts the menu on EVERY open window, so setting it
  // when the main window opens would give the Explorer-menu task window a File/Edit/View bar too.
  buildMenu();
  nativeTheme.on('updated', paintBar);   // theme "System" and Windows switched light ↔ dark
  if (app.isPackaged && !STORE) menu.cleanOld(path.dirname(process.execPath));   // the Store copy has no DLL moved aside
  if (handleTask(process.argv)) { if (!W.front() && !taskWin) app.quit(); return; }
  const paths = pdfArgs(process.argv);
  if (paths.length) remember('open', path.dirname(paths[0]));
  createWindow({ paths });
  // a right-click job alone (above) never checks; electron-updater is loaded only here. The update address is locked:
  // only a copy built by the release job carries the key (update-config.json), so a copy without it doesn't check.
  if (updates.updatesRunHere({ packaged: app.isPackaged, platform: process.platform, portable: !!process.env.PORTABLE_EXECUTABLE_DIR, store: STORE })) {
    const log = updates.logTo(path.join(os.tmpdir(), 'Sastra PDF', 'update.log'));
    const key = updates.readUpdateConfig(path.join(__dirname, 'update-config.json'));
    if (!key) log('no update key (update-config.json): this copy does not check for updates');
    else up = updates.createUpdater({
      updater: require('electron-updater').autoUpdater, current: app.getVersion(), key, log,
      send: (channel, v) => { frontWin()?.webContents.send(channel, v); }   // asked in one window only
    });
  }
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (storeUp) storeUp.stop(); });
