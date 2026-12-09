'use strict';
/**
 * Network features: installing BepInEx and browsing mod catalogs.
 *
 * A catalog ("repository") is just a JSON file anyone can host, e.g. on GitHub:
 * {
 *   "name": "My Family Time mods",
 *   "mods": [
 *     { "id": "bigger-cauldron", "name": "Bigger Cauldron", "version": "1.0.0", "author": "you",
 *       "description": "...", "download": "https://.../bigger-cauldron.zip",
 *       "tags": ["gameplay"], "gameBuild": "b130", "homepage": "https://...", "thumbnail": "https://.../img.png" }
 *   ]
 * }
 */
const fs = require('fs');
const path = require('path');

const BEPINEX_API = 'https://api.github.com/repos/BepInEx/BepInEx/releases';
// Used only if the GitHub API can't be reached (rate limits etc.).
const BEPINEX_FALLBACK = 'https://github.com/BepInEx/BepInEx/releases/download/v5.4.23.3/BepInEx_win_x64_5.4.23.3.zip';

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'FamilyTimeModManager', Accept: 'application/json' } });
  if (!res.ok) throw new Error(`server answered ${res.status} ${res.statusText}`);
  return res.json();
}

async function download(url, destFile, onProgress) {
  const res = await fetch(url, { headers: { 'User-Agent': 'FamilyTimeModManager' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  const total = +res.headers.get('content-length') || 0;
  const chunks = [];
  let got = 0;
  for await (const chunk of res.body) {
    chunks.push(chunk);
    got += chunk.length;
    if (onProgress) onProgress(total ? got / total : null);
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.writeFileSync(destFile, Buffer.concat(chunks.map(c => Buffer.from(c))));
  return destFile;
}

/** Find the newest stable BepInEx 5 build for 64-bit Windows Mono games. */
async function latestBepInEx() {
  try {
    const releases = await fetchJson(BEPINEX_API);
    for (const r of releases) {
      if (r.prerelease || !/^v?5\./.test(r.tag_name)) continue;
      const asset = r.assets.find(a => /^BepInEx_(win_)?x64_5[\d.]*\.zip$/i.test(a.name));
      if (asset) return { version: r.tag_name.replace(/^v/, ''), url: asset.browser_download_url };
    }
  } catch {}
  return { version: '5.4.23.3', url: BEPINEX_FALLBACK };
}

/** Download BepInEx and add it to the library as a "framework" mod, so it deploys/undeploys like any other. */
async function installBepInEx(manager, onProgress) {
  const { version, url } = await latestBepInEx();
  const zip = path.join(manager.tempDir(), `BepInEx-${version}.zip`);
  await download(url, zip, onProgress);
  const res = installBepInExFromZip(manager, zip, version);
  res.corlibs = await ensureCorlibs(manager);
  return res;
}

/** Family Time strips its .NET libraries; give BepInEx full copies so it can start. */
function ensureCorlibs(manager) {
  return require('./corlibs').ensureCorlibs(manager);
}

function installBepInExFromZip(manager, zipPath, version) {
  const res = manager.importMod(zipPath, {
    id: 'bepinex',
    name: 'BepInEx',
    version: version || (path.basename(zipPath).match(/5\.[\d.]+\d/) || ['5'])[0],
    author: 'BepInEx team',
    type: 'framework',
    description: 'Mod loader that lets code (.dll) mods run inside the game. Required by plugin mods.',
    homepage: 'https://github.com/BepInEx/BepInEx',
  });
  manager.setEnabled('bepinex', true);
  // Make sure it loads first.
  const order = manager.profile.order.filter(id => id !== 'bepinex');
  manager.setOrder(['bepinex', ...order]);
  // Comes with the built-in Mods Menu (adds a Mods button to the game's main menu).
  require('./builtins').ensureModsMenu(manager);
  return res;
}

/** Fetch every configured catalog and merge their mod lists. */
async function browse(manager) {
  const installed = Object.fromEntries(manager.library.list().map(m => [m.id, m.version]));
  const { compareVersions } = require('./util');
  const out = { mods: [], errors: [] };
  for (const url of manager.config.repositories) {
    try {
      const data = await fetchJson(url);
      for (const m of data.mods || []) {
        if (!m.id || !m.download) continue;
        out.mods.push(Object.assign({}, m, {
          source: data.name || url,
          installedVersion: installed[m.id] || null,
          updateAvailable: installed[m.id] ? compareVersions(m.version, installed[m.id]) > 0 : false,
        }));
      }
    } catch (e) {
      out.errors.push(`${url}: ${e.message}`);
    }
  }
  return out;
}

async function installFromCatalog(manager, entry, onProgress) {
  const zip = path.join(manager.tempDir(), `${entry.id}-${entry.version || 'latest'}.zip`);
  await download(entry.download, zip, onProgress);
  const res = manager.importMod(zip, {
    id: entry.id,
    ...(entry.name ? { name: entry.name } : {}),
    ...(entry.version ? { version: entry.version } : {}),
    ...(entry.author ? { author: entry.author } : {}),
    ...(entry.description ? { description: entry.description } : {}),
    ...(entry.homepage ? { homepage: entry.homepage } : {}),
  });
  fs.rmSync(zip, { force: true });
  return res;
}

module.exports = { latestBepInEx, installBepInEx, installBepInExFromZip, ensureCorlibs, browse, installFromCatalog, download };
