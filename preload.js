// Sastra PDF — safe bridge between the page and the main process
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sastra', {
  isDesktop: true,
  // window title tag from main.js: "Sastra PDF v1.0.0", or "Sastra PDF v1.0.0 (dev)" when run from source
  appTitle: (process.argv.find(a => a.startsWith('--sastra-title=')) || '--sastra-title=Sastra PDF').slice('--sastra-title='.length),
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  readFile: p => ipcRenderer.invoke('read-file', p),
  writeFile: (filePath, data) => ipcRenderer.invoke('write-file', { filePath, data }),
  saveDialog: (defaultName, data, kind, dir) => ipcRenderer.invoke('save-dialog', { defaultName, data, kind, dir }),
  pickFolder: title => ipcRenderer.invoke('pick-folder', { title }),
  makeDir: dir => ipcRenderer.invoke('make-dir', dir),
  nameClashes: groups => ipcRenderer.invoke('name-clashes', groups),
  resolveNames: (groups, choice) => ipcRenderer.invoke('resolve-names', groups, choice),
  swapIn: (filePath, data, backupName) => ipcRenderer.invoke('swap-in', { filePath, data, backupName }),
  taskReady: () => ipcRenderer.send('task-ready'),
  taskSize: height => ipcRenderer.send('task-size', height),
  taskFocus: () => ipcRenderer.send('task-focus'),
  onTaskBatch: fn => ipcRenderer.on('task-batch', (_e, b) => fn(b)),
  closeNow: () => ipcRenderer.send('close-now'),
  setTitle: t => ipcRenderer.send('set-title', t),
  setTheme: t => ipcRenderer.send('set-theme', t),
  showMenu: (x, y) => ipcRenderer.send('show-menu', x, y),
  showInFolder: p => ipcRenderer.send('show-folder', p),
  initialPaths: () => ipcRenderer.invoke('initial-paths'),
  appVersion: () => ipcRenderer.invoke('app-version'),
  printers: () => ipcRenderer.invoke('printers'),
  print: opts => ipcRenderer.invoke('print', opts),
  printerPrefs: name => ipcRenderer.invoke('printer-prefs', name),
  // a form box's text set in a one-page PDF (Khmer the form's font can't show; app/form-look.js)
  textPdf: style => ipcRenderer.invoke('text-pdf', style),
  pathForFile: f => { try { return webUtils.getPathForFile(f) || null; } catch { return null; } },
  // automatic updates (main.js / updater.js) and the right-click menu repair after one
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  menuRepair: action => ipcRenderer.invoke('menu-repair', action),
  onUpdateReady: fn => ipcRenderer.on('update-ready', (_e, v) => fn(String(v))),
  // the Store copy's update badge and panel (store-update.js): main answers null in any other copy
  storeUpdate: action => ipcRenderer.invoke('store-update', action),
  onStoreUpdate: fn => ipcRenderer.on('store-update', (_e, s) => fn(s)),
  onMenu: fn => ipcRenderer.on('menu', (_e, cmd) => fn(cmd)),
  onOpenPaths: fn => ipcRenderer.on('open-paths', (_e, paths) => fn(paths)),
  onCombinePaths: fn => ipcRenderer.on('combine-paths', (_e, paths) => fn(paths)),
  onCloseRequest: fn => ipcRenderer.on('close-request', () => fn()),
  onFullScreen: fn => ipcRenderer.on('full-screen', (_e, on) => fn(!!on))
});
