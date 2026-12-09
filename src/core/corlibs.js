'use strict';
/**
 * Unstripped .NET libraries ("corlibs") for BepInEx.
 *
 * Family Time is built with Unity's managed code stripping turned on, so its
 * mscorlib.dll / System.dll / System.Core.dll are missing types BepInEx needs
 * (System.IO.SearchOption, System.Diagnostics.Trace, ...). Mono crashes as soon
 * as BepInEx's preloader touches them, and the game never opens.
 *
 * The fix: put full copies of those libraries in BepInEx/unstripped_corlib and
 * point Doorstop's dll_search_path_override at that folder. Mono then loads the
 * full versions first, falling back to the game's Managed folder for everything
 * else. The game's own files are never touched.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const AdmZip = require('adm-zip');
const U = require('./util');
const game = require('./game');

const CORLIB_DIR = 'BepInEx/unstripped_corlib';
const DOORSTOP_VALUE = 'BepInEx\\unstripped_corlib';

// Type names that exist in a full library but were stripped from Family Time's copies.
// Type names live in the assembly's string table, so a byte search is enough.
const MARKERS = {
  'mscorlib.dll': ['SearchOption', 'InterfaceMapping', 'MethodBody'],
  'System.dll': ['FileVersionInfo', 'TraceEventCache'],
};

// Only .NET base libraries are ever overridden, never Unity's own modules or game code
// (overriding UnityEngine.* modules is a known way to break games).
const BCL_RE = /^(mscorlib|netstandard|System(\..+)?|Mono\..+|Microsoft\..+)\.dll$/i;

function managedDir(gameDir) { return path.join(gameDir, game.DATA, 'Managed'); }

/**
 * Unity ships different builds of these libraries per platform. The macOS/Linux build
 * calls System.Native (missing on Windows), which breaks Random, Guid, Dictionary and the game with it.
 */
function isWindowsBuild(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return false; }
  // Windows builds call BCrypt.dll (the game's own copy does too); the macOS build links CoreFoundation.
  return buf.includes(Buffer.from('BCrypt.dll')) && !buf.includes(Buffer.from('CoreFoundation.framework'));
}

const changesetCache = new Map();
/** Unity version + changeset from UnityPlayer.dll, e.g. { version: '6000.2.12f1', changeset: 'e89d5df0e333' }. */
function unityBuild(gameDir) {
  const file = path.join(gameDir, 'UnityPlayer.dll');
  if (changesetCache.has(file)) return changesetCache.get(file);
  let res = null;
  try {
    const m = fs.readFileSync(file).toString('latin1').match(/(\d{4}\.\d+\.\d+[abfp]\d+) \(([0-9a-f]{12})\)/);
    if (m) res = { version: m[1], changeset: m[2] };
  } catch {}
  changesetCache.set(file, res);
  return res;
}

/** unityhub:// link that opens Unity Hub's install page for this exact editor version. */
function hubLink(gameDir) {
  const b = unityBuild(gameDir);
  return b ? `unityhub://${b.version}/${b.changeset}` : 'https://unity.com/releases/editor/archive';
}

/** True if a library file is missing any marker type. Missing file counts as "can't tell" (false). */
function fileLooksStripped(file, markers) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return false; }
  return markers.some(m => !buf.includes(Buffer.from(m, 'latin1')));
}

const strippedCache = new Map();
/** Does this game ship stripped .NET libraries? Cached per file size/time. */
function isStripped(gameDir) {
  if (!game.isGameDir(gameDir)) return false;
  const dir = managedDir(gameDir);
  let key;
  try { key = Object.keys(MARKERS).map(f => { const s = fs.statSync(path.join(dir, f)); return `${s.size}:${s.mtimeMs}`; }).join('|') + dir; }
  catch { return false; }
  if (!strippedCache.has(key)) {
    strippedCache.set(key, Object.entries(MARKERS).some(([f, m]) => fileLooksStripped(path.join(dir, f), m)));
  }
  return strippedCache.get(key);
}

/** Names of the .NET base libraries the game ships (only these get overridden). */
function gameBclNames(gameDir) {
  try { return fs.readdirSync(managedDir(gameDir)).filter(f => BCL_RE.test(f)); } catch { return []; }
}

/** Does the BepInEx mod in the library already carry unstripped libraries? */
function hasCorlibs(library) {
  const m = library.get('bepinex');
  if (!m || !m.files.some(f => f.toLowerCase() === `${CORLIB_DIR}/mscorlib.dll`.toLowerCase())) return false;
  return isWindowsBuild(path.join(library.filesDir('bepinex'), ...CORLIB_DIR.split('/'), 'mscorlib.dll'));
}

/** Where a Unity Editor of exactly this version keeps its full (player) .NET libraries. */
function localEditorCandidates(unityVersion) {
  const hubDirs = [];
  // Unity Hub lets people pick their own install folder; it remembers it here.
  try {
    const p = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'UnityHub', 'secondaryInstallPath.json'), 'utf8'));
    if (typeof p === 'string' && p) hubDirs.push(path.join(p, unityVersion, 'Editor'));
  } catch {}
  const roots = [
    ...hubDirs,
    path.join(process.env.ProgramFiles || 'C:/Program Files', 'Unity', 'Hub', 'Editor', unityVersion, 'Editor'),
    path.join(process.env.ProgramFiles || 'C:/Program Files', `Unity ${unityVersion}`, 'Editor'),
    path.join(os.homedir(), 'Unity', 'Hub', 'Editor', unityVersion, 'Editor'),
  ];
  return roots.map(r => path.join(r, 'Data', 'MonoBleedingEdge', 'lib', 'mono', 'unityjit-win32'));
}

/**
 * Libraries bundled with the manager: vendor/corlibs/<unity version>/win.
 * In the packaged app, vendor/ is unpacked next to app.asar (see package.json "asarUnpack"),
 * so the files are real files that can be copied.
 */
function bundledDir(unityVersion, root = path.join(__dirname, '..', '..', 'vendor', 'corlibs')) {
  const unpacked = root.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  for (const base of [unpacked, root]) {
    const dir = path.join(base, unityVersion, 'win');
    if (fs.existsSync(path.join(dir, 'mscorlib.dll'))) return dir;
  }
  return null;
}

/** Unity versions the manager ships libraries for. */
function bundledVersions(root = path.join(__dirname, '..', '..', 'vendor', 'corlibs')) {
  const unpacked = root.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  for (const base of [unpacked, root]) {
    try { return fs.readdirSync(base).filter(v => fs.existsSync(path.join(base, v, 'win', 'mscorlib.dll'))); } catch {}
  }
  return [];
}

/** Map lower-case dll name -> path, taking the shallowest copy of each name. */
function indexDlls(dir) {
  const map = new Map();
  for (const rel of U.walk(dir).sort((a, b) => a.split('/').length - b.split('/').length)) {
    const name = path.posix.basename(rel).toLowerCase();
    if (name.endsWith('.dll') && !map.has(name)) map.set(name, path.join(dir, rel));
  }
  return map;
}

/**
 * Copy unstripped libraries from a folder or .zip into the BepInEx library mod
 * and point Doorstop at them. Returns { count, source }.
 */
function addCorlibs(manager, src, sourceLabel) {
  const gameDir = manager.config.gamePath;
  if (!game.isGameDir(gameDir)) throw new Error('Set the game folder first (Settings tab).');
  if (!manager.library.get('bepinex')) throw new Error('Install BepInEx first.');

  let dir = src;
  let tmp = null;
  if (fs.statSync(src).isFile()) {
    if (!/\.zip$/i.test(src)) throw new Error('Pick a folder or a .zip file.');
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fmm-corlib-'));
    const zip = new AdmZip(src);
    for (const e of zip.getEntries()) U.safeRel(e.entryName);
    zip.extractAllTo(tmp, true);
    dir = tmp;
  }
  try {
    const available = indexDlls(dir);
    const ms = available.get('mscorlib.dll');
    if (!ms) throw new Error("That doesn't contain mscorlib.dll. Pick the folder with Unity's full .NET libraries.");
    if (fileLooksStripped(ms, MARKERS['mscorlib.dll'])) throw new Error('Those libraries are stripped too, so they won\'t help. Use ones from a Unity Editor install.');
    if (!isWindowsBuild(ms)) throw new Error("Those are the macOS/Linux build of the libraries. Windows needs the unityjit-win32 folder from a Unity Editor (Editor\\Data\\MonoBleedingEdge\\lib\\mono\\unityjit-win32).");

    const target = path.join(manager.library.filesDir('bepinex'), ...CORLIB_DIR.split('/'));
    U.rmrf(target);
    let count = 0;
    for (const name of gameBclNames(gameDir)) {
      const from = available.get(name.toLowerCase());
      if (!from) continue;
      U.copyFile(from, path.join(target, name));
      count++;
    }
    if (!count) throw new Error('None of the libraries there match the ones the game uses.');

    setDoorstopOverride(manager.library.filesDir('bepinex'), DOORSTOP_VALUE);
    const m = manager.library.get('bepinex');
    manager.library.saveManifest('bepinex', Object.assign({}, m, { unstrippedCorlibs: sourceLabel || 'custom' }));
    return { count, source: sourceLabel || 'custom' };
  } finally {
    if (tmp) U.rmrf(tmp);
  }
}

/** Unity editor versions installed through Unity Hub's default folder (for the error message). */
function installedEditors() {
  try { return fs.readdirSync(path.join(process.env.ProgramFiles || 'C:/Program Files', 'Unity', 'Hub', 'Editor')); } catch { return []; }
}

/** Set a key in a section of doorstop_config.ini (adds it if missing). */
function setIniValue(filesDir, section, key, value) {
  const ini = path.join(filesDir, 'doorstop_config.ini');
  if (!fs.existsSync(ini)) return;
  let text = fs.readFileSync(ini, 'utf8');
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const re = new RegExp(`^(\\s*)${key}\\s*=.*$`, 'm');
  if (re.test(text)) text = text.replace(re, `$1${key} = ${value}`);
  else if (new RegExp(`^\\[${section}\\]\\s*$`, 'm').test(text)) text = text.replace(new RegExp(`^\\[${section}\\]\\s*$`, 'm'), `[${section}]${nl}${key} = ${value}`);
  else text += `${nl}[${section}]${nl}${key} = ${value}${nl}`;
  fs.writeFileSync(ini, text);
}

/**
 * Called before every deploy. On a stripped game, BepInEx can only run with valid
 * (Windows) unstripped libraries. Without them, switch BepInEx off inside the game
 * (Doorstop enabled = false) so the game still starts normally, and drop any
 * wrong-platform libraries left over from older versions of the manager.
 * Returns { bepinexActive, reason? }.
 */
function syncDoorstop(manager) {
  const lib = manager.library;
  if (!lib.get('bepinex') || !game.isGameDir(manager.config.gamePath)) return { bepinexActive: true };
  const filesDir = lib.filesDir('bepinex');
  const corDir = path.join(filesDir, ...CORLIB_DIR.split('/'));
  const ms = path.join(corDir, 'mscorlib.dll');
  if (fs.existsSync(ms) && !isWindowsBuild(ms)) {
    U.rmrf(corDir);
    const m = lib.get('bepinex');
    delete m.unstrippedCorlibs;
    lib.saveManifest('bepinex', m);
  }
  // Libraries missing but bundled for this Unity version: add them now (fixes setups from older versions).
  if (isStripped(manager.config.gamePath) && !hasCorlibs(lib)) {
    const unity = game.inspect(manager.config.gamePath).unity;
    const bundled = unity && bundledDir(unity);
    if (bundled) { try { addCorlibs(manager, bundled, `bundled for Unity ${unity}`); } catch {} }
  }
  const ok = !isStripped(manager.config.gamePath) || hasCorlibs(lib);
  setIniValue(filesDir, 'General', 'enabled', ok ? 'true' : 'false');
  return ok ? { bepinexActive: true } : { bepinexActive: false, reason: 'missing-corlibs' };
}

/** Set (or add) dll_search_path_override in the mod's doorstop_config.ini. */
function setDoorstopOverride(filesDir, value) {
  const ini = path.join(filesDir, 'doorstop_config.ini');
  let text = fs.existsSync(ini) ? fs.readFileSync(ini, 'utf8') : '[General]\nenabled = true\ntarget_assembly=BepInEx\\core\\BepInEx.Preloader.dll\n\n[UnityMono]\n';
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  if (/^\s*dll_search_path_override\s*=.*$/m.test(text)) {
    text = text.replace(/^(\s*)dll_search_path_override\s*=.*$/m, `$1dll_search_path_override = ${value}`);
  } else if (/^\[UnityMono\]\s*$/m.test(text)) {
    text = text.replace(/^\[UnityMono\]\s*$/m, `[UnityMono]${nl}dll_search_path_override = ${value}`);
  } else {
    text += `${nl}[UnityMono]${nl}dll_search_path_override = ${value}${nl}`;
  }
  fs.writeFileSync(ini, text);
}

/**
 * Make sure BepInEx can start on this game. If the game is stripped and the BepInEx
 * mod has no unstripped libraries yet, use the ones bundled with the manager for this
 * exact Unity version, or else a Unity Editor of that version on this PC. Returns { needed, ok, source?, error?, hubLink? }.
 */
async function ensureCorlibs(manager) {
  const gameDir = manager.config.gamePath;
  if (!game.isGameDir(gameDir) || !manager.library.get('bepinex')) return { needed: false, ok: true };
  if (!isStripped(gameDir)) return { needed: false, ok: true };
  if (hasCorlibs(manager.library)) return { needed: true, ok: true, source: 'already added' };

  const unity = game.inspect(gameDir).unity;
  if (!unity) return { needed: true, ok: false, error: "Couldn't read the game's Unity version." };

  // 1. Libraries bundled with the manager for this exact Unity version (no download, no Unity needed).
  const bundled = bundledDir(unity);
  if (bundled) {
    try { return Object.assign({ needed: true, ok: true }, addCorlibs(manager, bundled, `bundled for Unity ${unity}`)); }
    catch {}
  }

  // 2. A Unity Editor of the exact same version on this PC.
  for (const dir of localEditorCandidates(unity)) {
    if (fs.existsSync(path.join(dir, 'mscorlib.dll'))) {
      try { return Object.assign({ needed: true, ok: true }, addCorlibs(manager, dir, `Unity ${unity} editor`)); }
      catch {}
    }
  }

  // Downloads aren't used: the only public mirror serves the macOS build, which breaks the game on Windows.
  const installed = installedEditors();
  return {
    needed: true, ok: false, unity, hubLink: hubLink(gameDir),
    bundled: bundledVersions(),
    error: `This version of the manager includes libraries for Unity ${bundledVersions().join(', ') || '(none)'}, but the game now uses Unity ${unity}. Update the manager, or install Unity ${unity} once${installed.length ? ` (found ${installed.join(', ')}, but it has to be the exact same version)` : ''}.`,
  };
}

module.exports = { bundledDir, bundledVersions, syncDoorstop, isWindowsBuild, unityBuild, hubLink, installedEditors, CORLIB_DIR, DOORSTOP_VALUE, MARKERS, isStripped, hasCorlibs, addCorlibs, ensureCorlibs, setDoorstopOverride, gameBclNames, localEditorCandidates };
