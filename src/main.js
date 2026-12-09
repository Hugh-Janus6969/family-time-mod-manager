'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { Manager } = require('./core/manager');
const online = require('./core/online');
const game = require('./core/game');
const corlibs = require('./core/corlibs');

let win;
let mgr;

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#14111a',
    title: 'Family Time Mod Manager',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Links from mod pages open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());

  // Dev-only: FMM_SHOT=out.png [FMM_SHOT_JS="..."] captures the window and quits (used for UI checks).
  if (process.env.FMM_SHOT) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise(r => setTimeout(r, 1200));
      if (process.env.FMM_SHOT_JS) { await win.webContents.executeJavaScript(process.env.FMM_SHOT_JS); await new Promise(r => setTimeout(r, 1500)); }
      fs.writeFileSync(process.env.FMM_SHOT, (await win.webContents.capturePage()).toPNG());
      app.quit();
    });
  }
}

/** Wrap every handler so the UI always gets { ok, data } or { ok:false, error }. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (err) { console.error(channel, err); return { ok: false, error: err && err.message ? err.message : String(err) }; }
  });
}

function previewData(file) {
  try {
    if (!file || fs.statSync(file).size > 1024 * 1024) return null;
    const ext = path.extname(file).slice(1).replace('jpg', 'jpeg');
    return `data:image/${ext};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return null; }
}

function progress(kind) {
  return p => { if (win && !win.isDestroyed()) win.webContents.send('progress', { kind, p }); };
}

function registerIpc() {
  handle('state', () => {
    const mods = mgr.mods().map(m => Object.assign({}, m, { preview: previewData(m.preview) }));
    return {
      game: mgr.gameInfo(),
      mods,
      conflicts: mgr.conflicts(),
      profiles: mgr.profiles(),
      settings: { libraryPath: mgr.config.libraryPath, autoDeploy: mgr.config.autoDeploy, launchArgs: mgr.config.launchArgs, repositories: mgr.config.repositories, dataDir: mgr.dataDir },
      version: app.getVersion(),
    };
  });

  handle('game:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Select the Family Time folder (the one with FamilyTime.exe)', properties: ['openDirectory'] });
    if (r.canceled) return null;
    return mgr.setGamePath(r.filePaths[0]);
  });
  handle('game:autodetect', () => mgr.autodetectGame());
  handle('game:set', p => mgr.setGamePath(p));
  handle('game:launch', async () => {
    let report = null;
    if (mgr.config.autoDeploy) report = mgr.deploy();
    const exe = path.join(mgr.config.gamePath, game.EXE);
    const args = (mgr.config.launchArgs || '').split(/\s+/).filter(Boolean);
    const child = spawn(exe, args, { cwd: mgr.config.gamePath, detached: true, stdio: 'ignore' });
    child.on('error', err => { if (win && !win.isDestroyed()) win.webContents.send('toast', { type: 'error', text: `Couldn't start the game: ${err.message}` }); });
    child.unref();
    return report;
  });

  handle('mod:toggle', (id, on) => mgr.setEnabled(id, on));
  handle('mod:order', order => mgr.setOrder(order));
  handle('mod:remove', id => mgr.removeMod(id));
  handle('mod:importDialog', async kind => {
    const r = await dialog.showOpenDialog(win, kind === 'folder'
      ? { title: 'Pick a mod folder', properties: ['openDirectory', 'multiSelections'] }
      : { title: 'Pick mod .zip files', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Mod archives', extensions: ['zip'] }] });
    if (r.canceled) return [];
    return r.filePaths.map(p => importOne(p));
  });
  handle('mod:importPaths', paths => paths.map(p => importOne(p)));
  handle('mod:create', opts => mgr.library.create(opts, mgr.config.gamePath));
  handle('mod:saveManifest', (id, manifest) => mgr.library.saveManifest(id, manifest));
  handle('mod:openFolder', id => shell.openPath(mgr.library.modDir(id)));
  handle('mod:export', async id => {
    const m = mgr.library.get(id);
    const r = await dialog.showSaveDialog(win, { title: 'Export mod', defaultPath: `${m.id}-${m.version}.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (r.canceled) return null;
    mgr.library.exportZip(id, r.filePath);
    shell.showItemInFolder(r.filePath);
    return r.filePath;
  });

  handle('deploy', () => mgr.deploy());
  handle('purge', () => mgr.purge());

  handle('profile:create', (name, copy) => mgr.createProfile(name, copy));
  handle('profile:switch', name => mgr.switchProfile(name));
  handle('profile:rename', (a, b) => mgr.renameProfile(a, b));
  handle('profile:delete', name => mgr.deleteProfile(name));

  handle('settings:update', patch => mgr.updateSettings(patch));
  handle('settings:pickLibrary', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Where should mods be stored?', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    return mgr.updateSettings({ libraryPath: r.filePaths[0] });
  });

  handle('bepinex:install', () => online.installBepInEx(mgr, progress('bepinex')));
  handle('bepinex:installZip', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Pick a BepInEx 5 x64 zip', properties: ['openFile'], filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (r.canceled) return null;
    const res = online.installBepInExFromZip(mgr, r.filePaths[0]);
    res.corlibs = await online.ensureCorlibs(mgr);
    return res;
  });
  handle('corlibs:auto', () => online.ensureCorlibs(mgr));
  handle('corlibs:openHub', () => shell.openExternal(corlibs.hubLink(mgr.config.gamePath)));
  handle('corlibs:pick', async kind => {
    const r = await dialog.showOpenDialog(win, kind === 'zip'
      ? { title: 'Pick a zip of full Unity .NET libraries', properties: ['openFile'], filters: [{ name: 'Zip', extensions: ['zip'] }] }
      : { title: 'Pick the folder with full Unity .NET libraries (contains mscorlib.dll)', properties: ['openDirectory'] });
    if (r.canceled) return null;
    return corlibs.addCorlibs(mgr, r.filePaths[0], path.basename(r.filePaths[0]));
  });
  handle('browse', () => online.browse(mgr));
  handle('browse:install', entry => online.installFromCatalog(mgr, entry, progress('download')));

  handle('open:game', () => shell.openPath(mgr.config.gamePath));
  handle('open:library', () => shell.openPath(mgr.config.libraryPath));
  handle('open:logs', () => {
    const log = path.join(mgr.config.gamePath, 'BepInEx', 'LogOutput.log');
    if (fs.existsSync(log)) return shell.openPath(log);
    // Unity's own player log
    const unityLog = path.join(app.getPath('home'), 'AppData', 'LocalLow', 'sgthale', 'Family Time', 'Player.log');
    if (fs.existsSync(unityLog)) return shell.openPath(unityLog);
    throw new Error('No log file yet. Run the game once first.');
  });
  handle('open:url', url => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
}

function importOne(p) {
  try {
    const r = mgr.importMod(p);
    return { ok: true, path: p, name: r.mod.name, updated: r.updated, previousVersion: r.previousVersion, version: r.mod.version };
  } catch (e) {
    return { ok: false, path: p, error: e.message };
  }
}

// Single instance: a second launch (e.g. double-clicking a .zip) focuses the running window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    const zips = argv.filter(a => /\.zip$/i.test(a) && fs.existsSync(a));
    if (zips.length && win) win.webContents.send('imported', zips.map(importOne));
  });

  app.whenReady().then(() => {
    mgr = new Manager(app.getPath('userData'));
    if (!mgr.config.gamePath) mgr.autodetectGame();
    registerIpc();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
