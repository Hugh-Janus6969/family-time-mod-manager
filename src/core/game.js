'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const EXE = 'FamilyTime.exe';
const DATA = 'FamilyTime_Data';
const LANG_DIR = `${DATA}/StreamingAssets/Languages`;

function isGameDir(dir) {
  return !!dir && fs.existsSync(path.join(dir, EXE)) && fs.existsSync(path.join(dir, DATA));
}

/** Read what we can about the install: build number, Unity version, BepInEx state. */
function inspect(dir) {
  if (!isGameDir(dir)) return { valid: false, path: dir };
  const info = { valid: true, path: dir, build: null, buildGuid: null, unity: null, developer: null, title: null, bepinex: false, languages: [] };
  const m = path.basename(dir).match(/_b(\d+)\b/i);
  if (m) info.build = 'b' + m[1];
  try {
    const appInfo = fs.readFileSync(path.join(dir, DATA, 'app.info'), 'utf8').split(/\r?\n/);
    info.developer = appInfo[0] || null;
    info.title = appInfo[1] || null;
  } catch {}
  try {
    const boot = fs.readFileSync(path.join(dir, DATA, 'boot.config'), 'utf8');
    const g = boot.match(/build-guid=(\w+)/);
    if (g) info.buildGuid = g[1];
  } catch {}
  try {
    const fd = fs.openSync(path.join(dir, DATA, 'globalgamemanagers'), 'r');
    const buf = Buffer.alloc(128);
    fs.readSync(fd, buf, 0, 128, 0);
    fs.closeSync(fd);
    const v = buf.toString('latin1').match(/\d{4}\.\d+\.\d+[abfp]\d+/);
    if (v) info.unity = v[0];
  } catch {}
  info.bepinex = fs.existsSync(path.join(dir, 'winhttp.dll')) && fs.existsSync(path.join(dir, 'BepInEx', 'core'));
  try {
    info.languages = fs.readdirSync(path.join(dir, LANG_DIR)).filter(f => f.endsWith('.language')).map(f => f.replace(/\.language$/, ''));
  } catch {}
  return info;
}

/** Look in the usual places: Steam libraries, then Desktop/Downloads/Documents up to 3 levels deep. */
function autodetect() {
  const candidates = [];
  const steamRoots = ['C:/Program Files (x86)/Steam', 'C:/Program Files/Steam', path.join(os.homedir(), '.steam/steam'), path.join(os.homedir(), '.local/share/Steam')];
  for (const root of steamRoots) {
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    const libs = [root];
    try {
      for (const mm of fs.readFileSync(vdf, 'utf8').matchAll(/"path"\s+"([^"]+)"/g)) libs.push(mm[1].replace(/\\\\/g, '\\'));
    } catch {}
    for (const lib of libs) {
      const common = path.join(lib, 'steamapps', 'common');
      try { for (const d of fs.readdirSync(common)) if (/family\s*time/i.test(d)) candidates.push(path.join(common, d)); } catch {}
    }
  }
  const searchRoots = ['Desktop', 'Downloads', 'Documents', 'Games'].map(d => path.join(os.homedir(), d));
  const scan = (dir, depth) => {
    if (depth < 0) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (ents.some(e => e.isFile() && e.name === EXE)) candidates.push(dir);
    for (const e of ents) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') scan(path.join(dir, e.name), depth - 1);
  };
  for (const r of searchRoots) scan(r, 3);
  return [...new Set(candidates)].filter(isGameDir);
}

module.exports = { EXE, DATA, LANG_DIR, isGameDir, inspect, autodetect };
