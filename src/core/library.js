'use strict';
/**
 * The mod library: every mod lives in <library>/<id>/ as
 *   mod.json      – manifest
 *   files/...     – files laid out exactly as they go into the game folder
 *   preview.png   – optional thumbnail
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const AdmZip = require('adm-zip');
const U = require('./util');
const { LANG_DIR } = require('./game');

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function normalizeManifest(raw, fallbackId) {
  const m = Object.assign({}, raw);
  m.id = String(m.id || fallbackId || '').toLowerCase();
  if (!ID_RE.test(m.id)) m.id = U.slugify(m.id || fallbackId);
  m.name = String(m.name || m.id);
  m.version = String(m.version || '1.0.0');
  m.author = String(m.author || 'Unknown');
  m.description = String(m.description || '');
  m.type = ['files', 'bepinex', 'language', 'framework'].includes(m.type) ? m.type : 'files';
  m.dependencies = Array.isArray(m.dependencies) ? m.dependencies.map(String) : [];
  m.tags = Array.isArray(m.tags) ? m.tags.map(String) : [];
  if (m.gameBuild != null) m.gameBuild = String(m.gameBuild);
  return m;
}

class Library {
  constructor(root) {
    this.root = root;
    U.ensureDir(root);
  }

  modDir(id) { return path.join(this.root, id); }
  filesDir(id) { return path.join(this.root, id, 'files'); }

  list() {
    const mods = [];
    for (const ent of fs.readdirSync(this.root, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name.startsWith('_')) continue;
      const m = this.get(ent.name);
      if (m) mods.push(m);
    }
    return mods.sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id) {
    const dir = this.modDir(id);
    const raw = U.readJson(path.join(dir, 'mod.json'), null);
    if (!raw) return null;
    const m = normalizeManifest(raw, id);
    m.id = id; // folder name is authoritative
    m.files = U.walk(this.filesDir(id));
    m.requiresBepInEx = m.type === 'bepinex' || m.files.some(f => /^BepInEx\/(plugins|patchers)\//i.test(f));
    m.preview = ['preview.png', 'preview.jpg', 'icon.png'].map(f => path.join(dir, f)).find(f => fs.existsSync(f)) || null;
    m.size = m.files.reduce((s, f) => { try { return s + fs.statSync(path.join(this.filesDir(id), f)).size; } catch { return s; } }, 0);
    return m;
  }

  saveManifest(id, manifest) {
    const clean = normalizeManifest(manifest, id);
    clean.id = id;
    for (const k of ['files', 'requiresBepInEx', 'preview', 'size']) delete clean[k];
    U.writeJson(path.join(this.modDir(id), 'mod.json'), clean);
    return this.get(id);
  }

  remove(id) { U.rmrf(this.modDir(id)); }

  /** Import a .zip or a folder. Returns { mod, updated, previousVersion }. */
  importPath(src, overrides = {}) {
    const stat = fs.statSync(src);
    let workDir = null;
    let root = src;
    if (stat.isFile()) {
      if (!/\.zip$/i.test(src)) throw new Error('Only .zip files or folders can be imported.');
      workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmm-import-'));
      const zip = new AdmZip(src);
      for (const e of zip.getEntries()) U.safeRel(e.entryName); // zip-slip guard
      zip.extractAllTo(workDir, true);
      root = workDir;
    }
    try {
      return this._importDir(root, path.basename(src), overrides);
    } finally {
      if (workDir) U.rmrf(workDir);
    }
  }

  _importDir(dir, sourceName, overrides) {
    // Unwrap a single top-level folder (very common in zips).
    let top = dir;
    for (;;) {
      const ents = fs.readdirSync(top, { withFileTypes: true }).filter(e => !e.name.startsWith('__MACOSX') && e.name !== '.DS_Store');
      if (ents.length === 1 && ents[0].isDirectory() && !['BepInEx', 'FamilyTime_Data', 'files'].includes(ents[0].name)) top = path.join(top, ents[0].name);
      else break;
    }

    const manifestPath = path.join(top, 'mod.json');
    let manifest;
    let mapping; // array of { src: absolute, dest: rel-to-game }
    const fallbackId = U.slugify(sourceName);

    if (fs.existsSync(manifestPath)) {
      manifest = normalizeManifest(U.readJson(manifestPath, {}), fallbackId);
      const filesRoot = fs.existsSync(path.join(top, 'files')) ? path.join(top, 'files') : null;
      if (!filesRoot) throw new Error('mod.json found but there is no files/ folder next to it.');
      mapping = U.walk(filesRoot).map(rel => ({ src: path.join(filesRoot, rel), dest: U.safeRel(rel) }));
    } else {
      const det = this._detectLayout(top, fallbackId);
      manifest = normalizeManifest({ id: fallbackId, name: sourceName.replace(/\.zip$/i, ''), type: det.type }, fallbackId);
      mapping = det.mapping;
    }
    Object.assign(manifest, overrides);
    manifest = normalizeManifest(manifest, fallbackId);
    if (!mapping.length) throw new Error('This mod does not contain any files.');

    const existing = this.get(manifest.id);
    const dest = this.modDir(manifest.id);
    const staging = dest + '.__new';
    U.rmrf(staging);
    for (const { src, dest: rel } of mapping) U.copyFile(src, path.join(staging, 'files', rel));
    for (const extra of ['preview.png', 'preview.jpg', 'icon.png', 'README.md', 'readme.txt', 'CHANGELOG.md']) {
      const p = path.join(top, extra);
      if (fs.existsSync(p)) U.copyFile(p, path.join(staging, extra));
    }
    U.writeJson(path.join(staging, 'mod.json'), manifest);
    U.rmrf(dest);
    fs.renameSync(staging, dest);
    return { mod: this.get(manifest.id), updated: !!existing, previousVersion: existing ? existing.version : null };
  }

  /** Work out where files go when a mod has no mod.json. */
  _detectLayout(top, id) {
    const all = U.walk(top).filter(f => !/(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(f) && !f.startsWith('__MACOSX/'));
    const isRootLayout = all.some(f => /^(BepInEx|FamilyTime_Data)\//i.test(f) || /^(winhttp\.dll|doorstop_config\.ini)$/i.test(f));
    if (isRootLayout) {
      const framework = all.some(f => /^winhttp\.dll$/i.test(f)) && all.some(f => /^BepInEx\/core\//i.test(f));
      return {
        type: framework ? 'framework' : (all.some(f => /^BepInEx\//i.test(f)) ? 'bepinex' : 'files'),
        mapping: all.filter(f => !/^(readme|changelog|license)/i.test(path.posix.basename(f)) || f.includes('/')).map(f => ({ src: path.join(top, f), dest: U.safeRel(f) })),
      };
    }
    const lang = all.filter(f => /\.(language|lore)$/i.test(f));
    if (lang.length) {
      return { type: 'language', mapping: lang.map(f => ({ src: path.join(top, f), dest: `${LANG_DIR}/${path.posix.basename(f)}` })) };
    }
    const dlls = all.filter(f => /\.dll$/i.test(f));
    if (dlls.length) {
      // Keep the plugin's folder structure relative to the shallowest folder that holds a dll.
      const base = dlls.map(f => path.posix.dirname(f)).sort((a, b) => a.length - b.length)[0];
      const prefix = base === '.' ? '' : base + '/';
      return {
        type: 'bepinex',
        mapping: all.filter(f => f.startsWith(prefix)).map(f => ({ src: path.join(top, f), dest: U.safeRel(`BepInEx/plugins/${id}/${f.slice(prefix.length)}`) })),
      };
    }
    throw new Error("Couldn't work out where this mod's files go. Add a mod.json with a files/ folder (see the README).");
  }

  /** Scaffold a new, empty mod for authors. */
  create({ id, name, author, type, description }, gameDir) {
    id = U.slugify(id || name);
    if (this.get(id)) throw new Error(`A mod with id "${id}" already exists.`);
    const dir = this.modDir(id);
    const files = this.filesDir(id);
    U.ensureDir(files);
    if (type === 'language') {
      U.ensureDir(path.join(files, LANG_DIR));
      const src = gameDir && path.join(gameDir, LANG_DIR, 'english.language');
      const target = path.join(files, LANG_DIR, `${id}.language`);
      if (src && fs.existsSync(src)) {
        // Start from the game's english file so every key is present; rename the language.
        const text = fs.readFileSync(src, 'utf8').replace(/^NAME=.*$/m, `NAME=${name}`);
        fs.writeFileSync(target, text);
      } else {
        fs.writeFileSync(target, `NAME=${name}\nFORMAT=default\nSCALE=1.0\n\n# term=value lines go here (keys come from english.language)\n`);
      }
    } else if (type === 'bepinex') {
      U.ensureDir(path.join(files, 'BepInEx', 'plugins', id));
      fs.writeFileSync(path.join(files, 'BepInEx', 'plugins', id, 'PUT_YOUR_PLUGIN_DLL_HERE.txt'), 'Build your BepInEx plugin and put the .dll in this folder.\n');
    } else {
      fs.writeFileSync(path.join(files, 'README_FILES.txt'), 'Everything in this files/ folder is copied into the game folder, keeping the same paths.\nDelete this note before sharing.\n');
    }
    U.writeJson(path.join(dir, 'mod.json'), normalizeManifest({ id, name, author, type, description, version: '0.1.0' }, id));
    return this.get(id);
  }

  /** Pack a mod back into a shareable zip (mod.json + files/). */
  exportZip(id, outFile) {
    const m = this.get(id);
    if (!m) throw new Error('Mod not found');
    const zip = new AdmZip();
    const dir = this.modDir(id);
    for (const rel of U.walk(dir)) {
      if (/(^|\/)(PUT_YOUR_PLUGIN_DLL_HERE\.txt|README_FILES\.txt)$/.test(rel)) continue;
      zip.addLocalFile(path.join(dir, rel), path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel));
    }
    zip.writeZip(outFile);
    return outFile;
  }
}

module.exports = { Library, normalizeManifest };
