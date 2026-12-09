'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function hashFile(file) {
  const h = crypto.createHash('sha1');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

/** Recursively list files under dir, returned as forward-slash paths relative to dir. */
function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, base, out);
    else if (ent.isFile()) out.push(toRel(path.relative(base, full)));
  }
  return out;
}

function toRel(p) {
  return p.split(path.sep).join('/').replace(/\\/g, '/');
}

/** Reject paths that are absolute or escape their root ("../"). */
function safeRel(rel) {
  const norm = path.posix.normalize(String(rel).replace(/\\/g, '/'));
  if (!norm || norm === '.' || norm.startsWith('../') || norm === '..' || path.posix.isAbsolute(norm) || /^[a-zA-Z]:/.test(norm)) {
    throw new Error(`Unsafe path in mod: ${rel}`);
  }
  return norm;
}

function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); }

function copyFile(src, dest) {
  ensureDir(path.dirname(dest));
  // A read-only destination (e.g. left by a previous copy) would block overwriting.
  try { if (fs.existsSync(dest)) fs.chmodSync(dest, fs.statSync(dest).mode | 0o200); } catch {}
  fs.copyFileSync(src, dest);
  // copyFile keeps the source's read-only flag; make sure the manager can update or remove it later.
  try { fs.chmodSync(dest, fs.statSync(dest).mode | 0o200); } catch {}
}

function rmrf(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); }
  catch (e) {
    // Read-only files can block deletion on Windows: make everything writable and retry.
    if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
    for (const rel of walk(p)) { try { fs.chmodSync(path.join(p, rel), 0o666); } catch {} }
    fs.rmSync(p, { recursive: true, force: true });
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
  catch { return fallback; }
}

function writeJson(file, data) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function slugify(s) {
  return String(s).toLowerCase().replace(/\.(zip)$/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'mod';
}

/** Remove empty directories walking upward from dir, stopping at (and never removing) stopAt. */
function pruneEmptyDirs(dir, stopAt) {
  let cur = dir;
  const stop = path.resolve(stopAt);
  while (path.resolve(cur).startsWith(stop) && path.resolve(cur) !== stop) {
    try {
      if (fs.readdirSync(cur).length) break;
      fs.rmdirSync(cur);
    } catch { break; }
    cur = path.dirname(cur);
  }
}

/** Loose version compare: "1.2.10" > "1.2.9". Returns 1, 0, -1. */
function compareVersions(a, b) {
  const pa = String(a || '0').split(/[.\-+]/).map(x => (isNaN(+x) ? x : +x));
  const pb = String(b || '0').split(/[.\-+]/).map(x => (isNaN(+x) ? x : +x));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0, y = pb[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x > y ? 1 : -1;
    return String(x) > String(y) ? 1 : -1;
  }
  return 0;
}

module.exports = { hashFile, walk, toRel, safeRel, ensureDir, copyFile, rmrf, readJson, writeJson, slugify, pruneEmptyDirs, compareVersions };
