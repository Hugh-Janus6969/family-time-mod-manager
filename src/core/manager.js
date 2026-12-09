'use strict';
/**
 * Ties settings, profiles, the library and the deployer together.
 * Everything the UI does goes through this class, so it is usable (and testable) without Electron.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const U = require('./util');
const game = require('./game');
const { Library } = require('./library');
const { Deployer } = require('./deploy');
const corlibs = require('./corlibs');
const builtins = require('./builtins');

const DEFAULT_REPOS = [];

class Manager {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.configFile = path.join(dataDir, 'settings.json');
    this.config = Object.assign({
      gamePath: null,
      libraryPath: path.join(dataDir, 'mods'),
      activeProfile: 'Default',
      profiles: { Default: { order: [], enabled: {} } },
      repositories: DEFAULT_REPOS.slice(),
      autoDeploy: true,
      launchArgs: '',
    }, U.readJson(this.configFile, {}));
    if (!this.config.profiles[this.config.activeProfile]) this.config.profiles[this.config.activeProfile] = { order: [], enabled: {} };
    this.library = new Library(this.config.libraryPath);
    // Keep the built-in Mods Menu installed and current whenever BepInEx is in the library.
    try { builtins.ensureModsMenu(this); } catch (e) { console.error('Mods Menu update failed:', e); }
  }

  save() { U.writeJson(this.configFile, this.config); }

  get profile() { return this.config.profiles[this.config.activeProfile]; }

  // ---------- game ----------
  setGamePath(p) {
    if (!game.isGameDir(p)) throw new Error(`That folder doesn't contain ${game.EXE}. Pick the folder that has the game's .exe in it.`);
    this.config.gamePath = p;
    this.save();
    return this.gameInfo();
  }

  gameInfo() {
    if (!this.config.gamePath) return { valid: false };
    const info = game.inspect(this.config.gamePath);
    if (info.valid) {
      info.deploy = new Deployer(this.config.gamePath).status();
      info.stripped = corlibs.isStripped(this.config.gamePath);
      info.corlibs = corlibs.hasCorlibs(this.library);
      if (info.stripped) info.unityBuild = corlibs.unityBuild(this.config.gamePath);
    }
    return info;
  }

  autodetectGame() {
    const found = game.autodetect();
    if (!this.config.gamePath && found.length) { this.config.gamePath = found[0]; this.save(); }
    return found;
  }

  // ---------- mods & profile ----------
  /** All library mods, in the active profile's load order, with enabled flags and warnings. */
  mods() {
    const lib = this.library.list();
    const prof = this.profile;
    const ids = new Set(lib.map(m => m.id));
    // Keep order in sync with the library: drop vanished mods, append new ones (frameworks first).
    prof.order = prof.order.filter(id => ids.has(id));
    for (const m of lib) if (!prof.order.includes(m.id)) {
      if (m.type === 'framework') prof.order.unshift(m.id); else prof.order.push(m.id);
    }
    const byId = Object.fromEntries(lib.map(m => [m.id, m]));
    const info = this.config.gamePath ? game.inspect(this.config.gamePath) : { valid: false };
    const bepinexAvailable = lib.some(m => m.type === 'framework' && prof.enabled[m.id]) || (info.valid && info.bepinex);
    const list = prof.order.map((id, i) => {
      const m = byId[id];
      const warnings = [];
      const enabled = !!prof.enabled[id];
      if (enabled) {
        for (const dep of m.dependencies) {
          if (!byId[dep]) warnings.push(`Needs "${dep}", which isn't installed.`);
          else if (!prof.enabled[dep]) warnings.push(`Needs "${byId[dep].name}", which is turned off.`);
        }
        if (m.requiresBepInEx && !bepinexAvailable) warnings.push('Needs BepInEx. Install it from the Settings tab.');
        if (m.gameBuild && info.build && m.gameBuild !== info.build) warnings.push(`Made for game build ${m.gameBuild}; you have ${info.build}.`);
        if (id === 'bepinex' && info.valid && corlibs.isStripped(this.config.gamePath) && !corlibs.hasCorlibs(this.library)) {
          warnings.push('BepInEx stays switched off inside the game until it has full Windows .NET libraries. Set that up in Settings → BepInEx.');
        }
      }
      return Object.assign({}, m, { enabled, order: i, warnings });
    });
    this.save();
    return list;
  }

  setEnabled(id, enabled) {
    this.profile.enabled[id] = !!enabled;
    if (!enabled) delete this.profile.enabled[id];
    this.save();
  }

  setOrder(order) {
    const known = new Set(this.library.list().map(m => m.id));
    this.profile.order = order.filter(id => known.has(id));
    this.save();
  }

  /** Enabled mods, in load order, as the deployer wants them. */
  enabledForDeploy() {
    return this.mods().filter(m => m.enabled).map(m => ({ id: m.id, filesDir: this.library.filesDir(m.id), files: m.files }));
  }

  conflicts() {
    if (!this.config.gamePath) return [];
    return new Deployer(this.config.gamePath).plan(this.enabledForDeploy()).conflicts;
  }

  deploy() {
    if (!game.isGameDir(this.config.gamePath)) throw new Error('Set the game folder first (Settings tab).');
    // Built-in Mods Menu: make sure it's current, then tell it which mods are on.
    builtins.ensureModsMenu(this);
    builtins.writeModList(this);
    // On a stripped game, keep BepInEx switched off until it has valid libraries, so the game still runs.
    const bep = corlibs.syncDoorstop(this);
    const report = new Deployer(this.config.gamePath).apply(this.enabledForDeploy());
    report.bepinexActive = bep.bepinexActive;
    return report;
  }

  purge() {
    if (!game.isGameDir(this.config.gamePath)) throw new Error('Set the game folder first (Settings tab).');
    return new Deployer(this.config.gamePath).purge();
  }

  importMod(src, overrides) {
    const res = this.library.importPath(src, overrides);
    if (!res.updated) {
      // New mods start enabled, like most launchers.
      this.profile.enabled[res.mod.id] = true;
      this.save();
    }
    return res;
  }

  removeMod(id) {
    const m = this.library.get(id);
    if (m && m.builtIn) throw new Error(`${m.name} is built into the manager. Turn it off instead.`);
    this.library.remove(id);
    if (id === 'bepinex') this.library.remove(builtins.ID); // it can't run without BepInEx
    for (const p of Object.values(this.config.profiles)) {
      p.order = p.order.filter(x => x !== id);
      delete p.enabled[id];
    }
    this.save();
  }

  // ---------- profiles ----------
  profiles() { return { active: this.config.activeProfile, names: Object.keys(this.config.profiles) }; }

  createProfile(name, copyCurrent = true) {
    name = String(name || '').trim();
    if (!name) throw new Error('Profile name is empty.');
    if (this.config.profiles[name]) throw new Error('A profile with that name already exists.');
    this.config.profiles[name] = copyCurrent ? JSON.parse(JSON.stringify(this.profile)) : { order: this.profile.order.slice(), enabled: {} };
    this.config.activeProfile = name;
    this.save();
  }

  switchProfile(name) {
    if (!this.config.profiles[name]) throw new Error('No such profile.');
    this.config.activeProfile = name;
    this.save();
  }

  renameProfile(oldName, newName) {
    newName = String(newName || '').trim();
    if (!newName || this.config.profiles[newName]) throw new Error('Pick a different name.');
    this.config.profiles[newName] = this.config.profiles[oldName];
    delete this.config.profiles[oldName];
    if (this.config.activeProfile === oldName) this.config.activeProfile = newName;
    this.save();
  }

  deleteProfile(name) {
    if (Object.keys(this.config.profiles).length <= 1) throw new Error("You can't delete the last profile.");
    delete this.config.profiles[name];
    if (this.config.activeProfile === name) this.config.activeProfile = Object.keys(this.config.profiles)[0];
    this.save();
  }

  // ---------- settings ----------
  updateSettings(patch) {
    for (const k of ['autoDeploy', 'launchArgs', 'repositories']) if (k in patch) this.config[k] = patch[k];
    if (patch.libraryPath && patch.libraryPath !== this.config.libraryPath) {
      this.config.libraryPath = patch.libraryPath;
      this.library = new Library(patch.libraryPath);
    }
    this.save();
    return this.config;
  }

  tempDir() {
    const d = path.join(os.tmpdir(), 'fmm-downloads');
    U.ensureDir(d);
    return d;
  }
}

module.exports = { Manager };
