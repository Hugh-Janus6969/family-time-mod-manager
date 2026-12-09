'use strict';
/**
 * Deployment engine.
 *
 * Mods are never edited inside the game folder by hand: the manager computes the
 * set of files the enabled mods want (later in load order wins), then makes the
 * game folder match it. Any original game file that gets overwritten is backed up
 * to <game>/.fmm/backup/ first and put back when no enabled mod wants it anymore.
 *
 * State lives in <game>/.fmm/state.json:
 *   files: { "<rel path>": { owner, hash, hadOriginal } }
 */
const fs = require('fs');
const path = require('path');
const U = require('./util');

const STATE_DIR = '.fmm';
const PROTECTED = [/^\.fmm(\/|$)/i, /^FamilyTime\.exe$/i, /^UnityPlayer\.dll$/i];

class Deployer {
  constructor(gameDir) {
    this.game = gameDir;
    this.stateDir = path.join(gameDir, STATE_DIR);
    this.stateFile = path.join(this.stateDir, 'state.json');
    this.backupDir = path.join(this.stateDir, 'backup');
  }

  loadState() {
    const s = U.readJson(this.stateFile, null);
    return s && s.files ? s : { version: 1, files: {}, deployedAt: null, mods: [] };
  }

  saveState(s) { U.writeJson(this.stateFile, s); }

  /**
   * Plan which mod owns which file.
   * @param {Array<{id:string, filesDir:string, files:string[]}>} mods enabled mods, in load order
   */
  plan(mods) {
    const desired = new Map(); // rel -> { owner, src }
    const claims = new Map();  // lower-case rel -> [ids]
    for (const mod of mods) {
      for (const rel0 of mod.files) {
        const rel = U.safeRel(rel0);
        if (PROTECTED.some(r => r.test(rel))) throw new Error(`Mod "${mod.id}" tries to replace a protected file: ${rel}`);
        const key = rel.toLowerCase(); // Windows paths are case-insensitive
        if (!claims.has(key)) claims.set(key, []);
        claims.get(key).push(mod.id);
        // drop any earlier-cased variant so the winner's casing is used
        for (const k of desired.keys()) if (k.toLowerCase() === key && k !== rel) desired.delete(k);
        desired.set(rel, { owner: mod.id, src: path.join(mod.filesDir, rel0) });
      }
    }
    const conflicts = [];
    for (const [key, ids] of claims) if (ids.length > 1) conflicts.push({ file: key, mods: ids, winner: ids[ids.length - 1] });
    return { desired, conflicts };
  }

  /** Make the game folder match the enabled mods. Returns a report. */
  apply(mods, { dryRun = false } = {}) {
    const { desired, conflicts } = this.plan(mods);
    const state = this.loadState();
    const report = { added: [], updated: [], removed: [], restored: [], unchanged: 0, conflicts, errors: [], gameChanged: [] };
    const desiredLower = new Set([...desired.keys()].map(k => k.toLowerCase()));

    // 1. Remove files no enabled mod wants any more; restore originals.
    for (const rel of Object.keys(state.files)) {
      if (desiredLower.has(rel.toLowerCase())) continue;
      const entry = state.files[rel];
      const dest = path.join(this.game, rel);
      const backup = path.join(this.backupDir, rel);
      try {
        if (!dryRun) {
          if (entry.hadOriginal && fs.existsSync(backup)) {
            U.copyFile(backup, dest);
            fs.rmSync(backup, { force: true });
            U.pruneEmptyDirs(path.dirname(backup), this.backupDir);
          } else {
            fs.rmSync(dest, { force: true });
            U.pruneEmptyDirs(path.dirname(dest), this.game);
          }
          delete state.files[rel];
        }
        (entry.hadOriginal ? report.restored : report.removed).push(rel);
      } catch (e) {
        report.errors.push(`${rel}: ${friendly(e)}`);
      }
    }

    // 2. Put every wanted file in place.
    for (const [rel, { owner, src }] of desired) {
      const dest = path.join(this.game, rel);
      const stateKey = Object.keys(state.files).find(k => k.toLowerCase() === rel.toLowerCase());
      const entry = stateKey ? state.files[stateKey] : null;
      try {
        const srcHash = U.hashFile(src);
        const destExists = fs.existsSync(dest);
        const destHash = destExists ? U.hashFile(dest) : null;

        if (entry && destHash === srcHash && entry.hash === srcHash && entry.owner === owner) { report.unchanged++; continue; }

        let hadOriginal = entry ? entry.hadOriginal : false;
        const backup = path.join(this.backupDir, rel);
        if (!entry && destExists && destHash !== srcHash) {
          // First time we touch this path and a real game file is there: back it up.
          if (!dryRun) U.copyFile(dest, backup);
          hadOriginal = true;
        } else if (!entry && destExists) {
          // Identical file already present (e.g. installed by hand). Keep a backup so removal is lossless.
          if (!dryRun) U.copyFile(dest, backup);
          hadOriginal = true;
        } else if (entry && destExists && destHash !== entry.hash) {
          // Someone (a game update, the user) changed the file after we deployed it.
          // Treat the new file as the new original.
          if (!dryRun) U.copyFile(dest, backup);
          hadOriginal = true;
          report.gameChanged.push(rel);
        }
        if (!dryRun) {
          U.copyFile(src, dest);
          if (stateKey && stateKey !== rel) delete state.files[stateKey];
          state.files[rel] = { owner, hash: srcHash, hadOriginal };
        }
        (entry ? report.updated : report.added).push(rel);
      } catch (e) {
        report.errors.push(`${rel}: ${friendly(e)}`);
      }
    }

    if (!dryRun) {
      state.deployedAt = new Date().toISOString();
      state.mods = mods.map(m => m.id);
      if (Object.keys(state.files).length === 0) {
        // Nothing deployed: leave the game folder exactly as we found it.
        U.rmrf(this.stateDir);
      } else {
        this.saveState(state);
      }
    }
    return report;
  }

  /** Remove every deployed file and restore all originals. */
  purge() { return this.apply([]); }

  /** Which mod (if any) currently owns each deployed file. */
  status() {
    const s = this.loadState();
    const drift = [];
    for (const [rel, e] of Object.entries(s.files)) {
      const p = path.join(this.game, rel);
      if (!fs.existsSync(p)) drift.push({ file: rel, problem: 'missing' });
      else if (U.hashFile(p) !== e.hash) drift.push({ file: rel, problem: 'changed' });
    }
    return { deployedAt: s.deployedAt, mods: s.mods || [], fileCount: Object.keys(s.files).length, drift };
  }
}

function friendly(e) {
  if (e && (e.code === 'EBUSY' || e.code === 'EPERM')) return 'file is in use. Close the game and try again.';
  if (e && e.code === 'EACCES') return 'permission denied. Is the game in a protected folder (Program Files)?';
  return e && e.message ? e.message : String(e);
}

module.exports = { Deployer, STATE_DIR };
