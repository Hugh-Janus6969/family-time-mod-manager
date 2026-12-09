'use strict';
/**
 * Built-in "Mods Menu" mod: a BepInEx plugin (source in plugin/ModsMenu) that adds a Mods button
 * to the game's main menu book and a page listing the player's mods.
 *
 * It ships inside the manager (vendor/plugins/FamilyTimeModsMenu) and is installed into the
 * library automatically whenever BepInEx is, then kept up to date with the manager. Before every
 * deploy the manager writes mods.txt next to the plugin with the mods that are turned on.
 */
const fs = require('fs');
const path = require('path');
const U = require('./util');

const ID = 'fmm-modsmenu';
const PLUGIN_REL = 'BepInEx/plugins/FamilyTimeModsMenu';
const DLL = 'FamilyTimeModsMenu.dll';
const MANIFEST = {
  id: ID,
  name: 'Mods Menu',
  version: '1.0.0',
  author: 'Arklo',
  type: 'bepinex',
  description: "Adds a Mods button to the game's main menu that lists your installed mods.",
  dependencies: ['bepinex'],
  builtIn: true,
};

function bundledDir(root = path.join(__dirname, '..', '..', 'vendor', 'plugins', 'FamilyTimeModsMenu')) {
  const unpacked = root.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  for (const dir of [unpacked, root]) if (fs.existsSync(path.join(dir, DLL))) return dir;
  return null;
}

/**
 * Install or update the Mods Menu in the library when BepInEx is there.
 * New installs start enabled, right after BepInEx; an existing on/off choice is kept.
 * Returns 'installed', 'updated' or null.
 */
function ensureModsMenu(manager, opts = {}) {
  const lib = manager.library;
  if (!lib.get('bepinex')) return null;
  const src = opts.bundledDir || bundledDir();
  if (!src) return null;
  const existing = lib.get(ID);
  const target = path.join(lib.filesDir(ID), ...PLUGIN_REL.split('/'));
  const current = path.join(target, DLL);
  const upToDate = existing && fs.existsSync(current) && U.hashFile(current) === U.hashFile(path.join(src, DLL));
  if (upToDate) return null;

  for (const f of fs.readdirSync(src)) if (/\.(dll|txt|md)$/i.test(f) && f !== 'mods.txt') U.copyFile(path.join(src, f), path.join(target, f));
  lib.saveManifest(ID, Object.assign({}, existing || {}, MANIFEST));
  if (!existing) {
    manager.setEnabled(ID, true);
    const order = manager.profile.order.filter(x => x !== ID && x !== 'bepinex');
    manager.setOrder(['bepinex', ID, ...order].filter(x => lib.get(x)));
  }
  return existing ? 'updated' : 'installed';
}

function escapeField(s) {
  return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r?\n/g, '\\n').replace(/\r/g, '');
}

const TYPE_LABELS = { language: 'Language', bepinex: 'Plugin', files: 'Files', framework: 'Loader' };

/** The mods a player would call "my mods": turned on, not the loader, not built-ins. */
function listedMods(manager) {
  return manager.mods().filter(m => m.enabled && m.type !== 'framework' && !m.builtIn);
}

/** Write mods.txt for the plugin (into the library copy, so it deploys and undeploys with the mod). */
function writeModList(manager) {
  const lib = manager.library;
  if (!lib.get(ID)) return null;
  const mods = listedMods(manager);
  const lines = ['# Written by Family Time Mod Manager. name\tversion\tauthor\ttype\tdescription'];
  for (const m of mods) lines.push([m.name, m.version, m.author, TYPE_LABELS[m.type] || m.type, m.description].map(escapeField).join('\t'));
  const file = path.join(lib.filesDir(ID), ...PLUGIN_REL.split('/'), 'mods.txt');
  U.ensureDir(path.dirname(file));
  const text = lines.join('\n') + '\n';
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text, 'utf8');
  return mods.length;
}

module.exports = { ID, PLUGIN_REL, MANIFEST, bundledDir, ensureModsMenu, writeModList, listedMods, escapeField };
