'use strict';
/* global fmm */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let S = null;            // last state from main
let catalog = null;      // last browse result

async function api(ch, ...args) {
  const r = await fmm.call(ch, ...args);
  if (!r.ok) { toast(r.error, 'error'); throw new Error(r.error); }
  return r.data;
}

function toast(text, type = 'ok', ms = 4200) {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = text;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), ms);
}

async function refresh() {
  S = await api('state');
  renderSidebar();
  renderLibrary();
  renderProfiles();
  renderSettings();
}

// ---------------- sidebar ----------------
function renderSidebar() {
  const g = S.game;
  const card = $('#gameCard');
  if (!g.valid) {
    card.className = 'game-card bad';
    card.innerHTML = `<div class="gname"><span class="dot off"></span>Game not found</div><div class="gmeta"><a id="locate">Choose the game folder…</a></div>`;
    $('#locate').onclick = () => pickGame();
  } else {
    card.className = 'game-card';
    const bits = [g.build && `Build ${g.build.slice(1)}`, g.unity && `Unity ${g.unity.split('.')[0]}`].filter(Boolean).join(' · ');
    const dep = g.deploy && g.deploy.fileCount ? `${g.deploy.fileCount} modded file${g.deploy.fileCount === 1 ? '' : 's'}` : 'vanilla';
    card.innerHTML = `<div class="gname"><span class="dot ${g.deploy && g.deploy.drift.length ? 'warn' : ''}"></span>${esc(g.title || 'Family Time')}</div>
      <div class="gmeta">${esc(bits)}</div><div class="gmeta">${esc(dep)}${g.bepinex ? ' · BepInEx' : ''}</div>`;
  }
  const on = S.mods.filter(m => m.enabled).length;
  $('#navCount').textContent = S.mods.length ? `${on}/${S.mods.length}` : '';
  $('#profilePill').innerHTML = `Profile: <b>${esc(S.profiles.active)}</b>`;
  $('#playBtn').disabled = !g.valid;
  $('#playSub').textContent = S.settings.autoDeploy ? 'applies mods, then starts the game' : 'starts the game';
  const dirty = isDirty();
  $('#applyBtn').classList.toggle('pulse', dirty);
  $('#applyBtn').textContent = dirty ? 'Apply changes' : 'Apply';
}

function isDirty() {
  if (!S.game.valid) return false;
  const want = S.mods.filter(m => m.enabled).map(m => m.id);
  const have = (S.game.deploy && S.game.deploy.fileCount) ? S.game.deploy.mods : [];
  return want.join('|') !== have.join('|') || (S.game.deploy && S.game.deploy.drift.length > 0);
}

// ---------------- library ----------------
function conflictMap() {
  const map = {};
  for (const c of S.conflicts) for (const id of c.mods) {
    (map[id] ||= []).push(c);
  }
  return map;
}

function renderLibrary() {
  const q = $('#search').value.trim().toLowerCase();
  const f = $('#filter').value;
  const conf = conflictMap();
  const byId = Object.fromEntries(S.mods.map(m => [m.id, m]));
  const list = $('#modList');
  const shown = S.mods.filter(m => {
    if (q && !`${m.name} ${m.author} ${m.description} ${m.tags.join(' ')}`.toLowerCase().includes(q)) return false;
    if (f === 'enabled') return m.enabled;
    if (f === 'disabled') return !m.enabled;
    if (['language', 'bepinex', 'files'].includes(f)) return m.type === f || (f === 'bepinex' && m.type === 'framework');
    return true;
  });
  const canDrag = !q && f === 'all';
  list.innerHTML = shown.map(m => {
    const c = (conf[m.id] || []).filter(() => m.enabled);
    const wins = c.filter(x => x.winner === m.id).length;
    const loses = c.length - wins;
    let confText = '';
    if (c.length) {
      const others = [...new Set(c.flatMap(x => x.mods).filter(x => x !== m.id))].map(x => byId[x] ? byId[x].name : x);
      confText = `<div class="mod-conf" title="${esc(c.map(x => `${x.file} → ${byId[x.winner]?.name || x.winner}`).join('\n'))}">⇄ Shares ${c.length} file${c.length > 1 ? 's' : ''} with ${esc(others.join(', '))}: ${wins ? `wins ${wins}` : ''}${wins && loses ? ', ' : ''}${loses ? `overridden on ${loses}` : ''}. Lower in the list wins.</div>`;
    }
    const thumb = m.preview ? `style="background-image:url('${m.preview}')"` : '';
    return `<div class="mod ${m.enabled ? '' : 'off'}" data-id="${esc(m.id)}" ${canDrag ? 'draggable="true"' : ''}>
      <div class="handle" title="${canDrag ? 'Drag to change load order' : 'Clear search/filter to reorder'}">${canDrag ? '⋮⋮' : ''}</div>
      <div class="thumb" ${thumb}>${m.preview ? '' : esc(m.name[0] || '?').toUpperCase()}</div>
      <label class="toggle" title="${m.enabled ? 'Turn off' : 'Turn on'}"><input type="checkbox" data-toggle="${esc(m.id)}" ${m.enabled ? 'checked' : ''}><span></span></label>
      <div class="mod-main">
        <div class="mod-title"><span class="mod-name">${esc(m.name)}</span><span class="mod-ver">v${esc(m.version)} · ${esc(m.author)}</span><span class="tag ${m.type}">${typeLabel(m.type)}</span>${m.builtIn ? '<span class="tag framework">Built-in</span>' : ''}</div>
        <div class="mod-desc">${esc(m.description || `${m.files.length} file${m.files.length === 1 ? '' : 's'}`)}</div>
        ${m.warnings.map(w => `<div class="mod-warn">⚠ ${esc(w)}</div>`).join('')}
        ${confText}
      </div>
      <div class="mod-actions">
        <button data-act="info" title="Details & edit">ⓘ</button>
        <button data-act="folder" title="Open mod folder">📂</button>
        <button data-act="export" title="Export as .zip to share">⤴</button>
        ${m.builtIn ? '' : '<button data-act="remove" class="del" title="Delete from library">🗑</button>'}
      </div>
    </div>`;
  }).join('');
  $('#emptyLib').classList.toggle('show', S.mods.length === 0);

  // banner: drift + overall warnings
  const ban = $('#banner');
  const drift = S.game.deploy ? S.game.deploy.drift : [];
  if (S.game.valid && drift.length) {
    ban.className = 'banner warn show';
    ban.innerHTML = `<b>Some modded files changed outside the manager</b> (maybe a game update). Press <b>Apply</b> to fix: changed files are kept as the new originals.<ul>${drift.slice(0, 5).map(d => `<li>${esc(d.file)} (${d.problem})</li>`).join('')}</ul>`;
  } else if (!S.game.valid) {
    ban.className = 'banner err show';
    ban.innerHTML = `The game folder isn't set. <a href="#" id="banLocate">Choose the folder with FamilyTime.exe</a> to start modding.`;
    $('#banLocate').onclick = e => { e.preventDefault(); pickGame(); };
  } else ban.className = 'banner';
}

const typeLabel = t => ({ language: 'Language', bepinex: 'Plugin', framework: 'Loader', files: 'Files' }[t] || t);

$('#modList').addEventListener('change', async e => {
  const id = e.target.dataset.toggle;
  if (!id) return;
  await api('mod:toggle', id, e.target.checked);
  await refresh();
});

$('#modList').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('.mod').dataset.id;
  const m = S.mods.find(x => x.id === id);
  if (btn.dataset.act === 'folder') api('mod:openFolder', id);
  if (btn.dataset.act === 'export') { const p = await api('mod:export', id); if (p) toast(`Exported to <code>${esc(p)}</code>`); }
  if (btn.dataset.act === 'info') showModInfo(m);
  if (btn.dataset.act === 'remove') {
    const ok = await confirmBox(`Delete ${esc(m.name)}?`, `This removes it from your library. ${m.enabled ? 'Its files will be taken out of the game the next time you Apply or Play.' : ''}`, 'Delete', true);
    if (!ok) return;
    await api('mod:remove', id);
    if (m.enabled && S.game.valid) await api('deploy');
    toast(`Deleted ${esc(m.name)}`);
    refresh();
  }
});

// drag to reorder
let dragId = null;
$('#modList').addEventListener('dragstart', e => {
  const row = e.target.closest('.mod');
  if (!row) return;
  dragId = row.dataset.id;
  row.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/x-mod', dragId);
});
$('#modList').addEventListener('dragend', () => { dragId = null; $$('.mod').forEach(r => r.classList.remove('dragging', 'drop-above', 'drop-below')); });
$('#modList').addEventListener('dragover', e => {
  if (!dragId) return;
  e.preventDefault();
  const row = e.target.closest('.mod');
  $$('.mod').forEach(r => r.classList.remove('drop-above', 'drop-below'));
  if (!row || row.dataset.id === dragId) return;
  const r = row.getBoundingClientRect();
  row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-above' : 'drop-below');
});
$('#modList').addEventListener('drop', async e => {
  if (!dragId) return;
  e.preventDefault();
  e.stopPropagation();
  const row = e.target.closest('.mod');
  if (!row || row.dataset.id === dragId) return;
  const order = S.mods.map(m => m.id).filter(id => id !== dragId);
  const r = row.getBoundingClientRect();
  let idx = order.indexOf(row.dataset.id);
  if (e.clientY >= r.top + r.height / 2) idx++;
  order.splice(idx, 0, dragId);
  await api('mod:order', order);
  refresh();
});

$('#search').oninput = renderLibrary;
$('#filter').onchange = renderLibrary;

// add / import
$('#addZip').onclick = () => importDialog('zip');
$('#addMenuBtn').onclick = e => { e.stopPropagation(); $('#addMenu').classList.toggle('open'); };
document.addEventListener('click', () => $('#addMenu').classList.remove('open'));
$('#addMenu').onclick = e => {
  const act = e.target.dataset.act;
  if (act === 'zip' || act === 'folder') importDialog(act);
  if (act === 'create') createModDialog();
};
$('#emptyCreate').onclick = e => { e.preventDefault(); createModDialog(); };

async function importDialog(kind) {
  const results = await api('mod:importDialog', kind);
  reportImports(results);
}

function reportImports(results) {
  if (!results || !results.length) return;
  for (const r of results) {
    if (r.ok) toast(r.updated ? `Updated <b>${esc(r.name)}</b> ${esc(r.previousVersion)} → ${esc(r.version)}` : `Added <b>${esc(r.name)}</b>`);
    else toast(`Couldn't add ${esc(r.path.split(/[\\/]/).pop())}: ${esc(r.error)}`, 'error', 7000);
  }
  refresh();
}

// window-wide drag & drop of zips/folders
let dragDepth = 0;
window.addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; $('#drop').classList.add('show'); } });
window.addEventListener('dragleave', e => { if (e.dataTransfer.types.includes('Files') && --dragDepth <= 0) { dragDepth = 0; $('#drop').classList.remove('show'); } });
window.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', async e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  dragDepth = 0;
  $('#drop').classList.remove('show');
  const paths = [...e.dataTransfer.files].map(f => fmm.pathForFile(f)).filter(Boolean);
  if (paths.length) reportImports(await api('mod:importPaths', paths));
});
fmm.on('imported', reportImports);

// apply / play
$('#applyBtn').onclick = async () => {
  const rep = await api('deploy');
  showReport(rep);
  refresh();
};

function showReport(rep, prefix = 'Applied') {
  if (!rep) return;
  if (rep.errors.length) {
    toast(`<b>Some files couldn't be written:</b><br>${rep.errors.slice(0, 4).map(esc).join('<br>')}`, 'error', 9000);
    return;
  }
  const n = rep.added.length + rep.updated.length;
  const r = rep.removed.length + rep.restored.length;
  const parts = [];
  if (n) parts.push(`${n} file${n > 1 ? 's' : ''} installed`);
  if (r) parts.push(`${r} removed/restored`);
  toast(`${prefix}: ${parts.join(', ') || 'already up to date'}.`);
}

$('#playBtn').onclick = async () => {
  $('#playBtn').disabled = true;
  try {
    const rep = await api('game:launch');
    if (rep && rep.errors.length) showReport(rep);
    else toast('Starting Family Time…');
  } finally {
    setTimeout(() => { $('#playBtn').disabled = false; refresh(); }, 2500);
  }
};

// ---------------- mod details ----------------
function showModInfo(m) {
  openModal(`
    <h2>${esc(m.name)}</h2>
    <div class="field"><span>Name</span><input id="mi-name" value="${esc(m.name)}"></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div class="field"><span>Version</span><input id="mi-version" value="${esc(m.version)}"></div>
      <div class="field"><span>Author</span><input id="mi-author" value="${esc(m.author)}"></div>
    </div>
    <div class="field"><span>Description</span><textarea id="mi-desc" rows="3">${esc(m.description)}</textarea></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div class="field"><span>Type</span><select id="mi-type">${['files', 'language', 'bepinex', 'framework'].map(t => `<option value="${t}" ${m.type === t ? 'selected' : ''}>${typeLabel(t)}</option>`).join('')}</select></div>
      <div class="field"><span>Made for game build (optional)</span><input id="mi-build" value="${esc(m.gameBuild || '')}" placeholder="e.g. b130"></div>
    </div>
    <div class="field"><span>Needs these mod ids (comma separated)</span><input id="mi-deps" value="${esc(m.dependencies.join(', '))}"></div>
    ${m.homepage ? `<p><a href="#" id="mi-home">${esc(m.homepage)}</a></p>` : ''}
    <div class="field"><span>Files (${m.files.length}, ${(m.size / 1024).toFixed(1)} KB) → copied into the game folder</span>
      <ul class="files">${m.files.slice(0, 200).map(f => `<li>${esc(f)}</li>`).join('')}</ul></div>
    <p class="muted" style="font-size:12px">Id: <code>${esc(m.id)}</code>. To change the files, open the mod folder and edit what's in <code>files/</code>, then Apply.</p>
    <div class="actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="mi-save">Save</button></div>`);
  if (m.homepage) $('#mi-home').onclick = e => { e.preventDefault(); api('open:url', m.homepage); };
  $('#mi-save').onclick = async () => {
    const patch = Object.assign({}, m, {
      name: $('#mi-name').value, version: $('#mi-version').value, author: $('#mi-author').value,
      description: $('#mi-desc').value, type: $('#mi-type').value,
      gameBuild: $('#mi-build').value.trim() || undefined,
      dependencies: $('#mi-deps').value.split(',').map(s => s.trim()).filter(Boolean),
    });
    for (const k of ['enabled', 'order', 'warnings']) delete patch[k];
    await api('mod:saveManifest', m.id, patch);
    closeModal();
    refresh();
  };
}

function createModDialog() {
  openModal(`
    <h2>Create a new mod</h2>
    <div class="field"><span>Mod name</span><input id="cm-name" placeholder="My Cool Mod"></div>
    <div class="field"><span>Author</span><input id="cm-author" placeholder="Your name"></div>
    <div class="field"><span>Kind of mod</span>
      <div class="typepick">
        <label><input type="radio" name="cm-type" value="language" checked><b>Language</b>A new translation or text rewrite. Starts as a copy of the English text.</label>
        <label><input type="radio" name="cm-type" value="bepinex"><b>Plugin</b>A BepInEx code mod (.dll). Needs BepInEx.</label>
        <label><input type="radio" name="cm-type" value="files"><b>Files</b>Any files dropped into the game folder.</label>
      </div>
    </div>
    <div class="field"><span>Short description</span><input id="cm-desc"></div>
    <div class="actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="cm-go">Create &amp; open folder</button></div>`);
  $('#cm-name').focus();
  $('#cm-go').onclick = async () => {
    const name = $('#cm-name').value.trim();
    if (!name) return toast('Give the mod a name first.', 'warn');
    const mod = await api('mod:create', { name, author: $('#cm-author').value.trim() || 'Unknown', type: document.querySelector('input[name=cm-type]:checked').value, description: $('#cm-desc').value.trim() });
    closeModal();
    await api('mod:toggle', mod.id, true);
    api('mod:openFolder', mod.id);
    toast(`Created <b>${esc(mod.name)}</b>. Edit the files in its <code>files/</code> folder, then press Apply.`, 'ok', 7000);
    refresh();
  };
}

// ---------------- browse ----------------
async function loadCatalog() {
  if (!S.settings.repositories.length) {
    catalog = { mods: [], errors: [] };
    renderBrowse();
    return;
  }
  $('#browseGrid').innerHTML = '<p class="muted">Loading catalogs…</p>';
  catalog = await api('browse');
  renderBrowse();
}

function renderBrowse() {
  if (!catalog) return;
  const q = $('#browseSearch').value.trim().toLowerCase();
  const items = catalog.mods.filter(m => !q || `${m.name} ${m.author} ${m.description} ${(m.tags || []).join(' ')}`.toLowerCase().includes(q));
  $('#browseEmpty').classList.toggle('show', !S.settings.repositories.length);
  const ban = $('#browseBanner');
  if (catalog.errors.length) { ban.className = 'banner err show'; ban.innerHTML = `<b>Some catalogs couldn't be loaded</b><ul>${catalog.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`; }
  else ban.className = 'banner';
  $('#browseGrid').innerHTML = items.map((m, i) => `
    <div class="card">
      <div class="card-img" ${m.thumbnail && /^https:/.test(m.thumbnail) ? `style="background-image:url('${esc(m.thumbnail)}')"` : ''}>${m.thumbnail ? '' : esc((m.name || '?')[0])}</div>
      <div class="card-body">
        <div class="card-title">${esc(m.name || m.id)}</div>
        <div class="card-meta">v${esc(m.version || '?')} · ${esc(m.author || 'Unknown')} · ${esc(m.source)}</div>
        <div class="card-desc">${esc(m.description || '')}</div>
        <div class="card-foot">
          ${m.installedVersion && !m.updateAvailable ? `<span class="tag ok">Installed</span>` :
            `<button class="btn ${m.updateAvailable ? 'primary' : ''} small" data-install="${i}">${m.updateAvailable ? `Update (${esc(m.installedVersion)} → ${esc(m.version)})` : 'Install'}</button>`}
          ${m.homepage ? `<button class="btn ghost small" data-home="${i}">Page</button>` : ''}
        </div>
      </div>
    </div>`).join('') || (S.settings.repositories.length ? '<p class="muted">No mods match.</p>' : '');
  $('#browseGrid').onclick = async e => {
    const ii = e.target.dataset.install, hh = e.target.dataset.home;
    if (hh != null) api('open:url', items[hh].homepage);
    if (ii != null) {
      e.target.disabled = true;
      e.target.textContent = 'Downloading…';
      try {
        const r = await api('browse:install', items[ii]);
        toast(r.updated ? `Updated <b>${esc(r.mod.name)}</b>` : `Installed <b>${esc(r.mod.name)}</b>`);
        await refresh();
        await loadCatalog();
      } catch { e.target.disabled = false; e.target.textContent = 'Retry'; }
    }
  };
}
$('#browseSearch').oninput = renderBrowse;
$('#browseRefresh').onclick = loadCatalog;

// ---------------- profiles ----------------
function renderProfiles() {
  $('#profileList').innerHTML = S.profiles.names.map(n => `
    <div class="profile ${n === S.profiles.active ? 'active' : ''}" data-name="${esc(n)}">
      <h3>${esc(n)} ${n === S.profiles.active ? '<span class="tag framework">Active</span>' : ''}</h3>
      <div class="row">
        ${n === S.profiles.active ? '' : '<button class="btn small primary" data-p="switch">Switch to this</button>'}
        <button class="btn small ghost" data-p="rename">Rename</button>
        <button class="btn small ghost" data-p="delete">Delete</button>
      </div>
    </div>`).join('');
}
$('#profileList').onclick = async e => {
  const act = e.target.dataset.p;
  if (!act) return;
  const name = e.target.closest('.profile').dataset.name;
  if (act === 'switch') { await api('profile:switch', name); toast(`Switched to <b>${esc(name)}</b>. Press Apply or Play to use it.`); }
  if (act === 'rename') { const nn = await promptBox('Rename profile', name); if (nn) await api('profile:rename', name, nn); }
  if (act === 'delete') { if (await confirmBox(`Delete profile "${esc(name)}"?`, 'Mods stay in your library.', 'Delete', true)) await api('profile:delete', name); }
  refresh();
};
$('#newProfile').onclick = async () => {
  const n = await promptBox('New profile name', '', 'Start from the current profile\'s mods');
  if (n === null) return;
  await api('profile:create', n.name ?? n, n.copy ?? true);
  refresh();
};
$('#profilePill').onclick = () => go('profiles');

// ---------------- settings ----------------
function renderSettings() {
  const g = S.game;
  $('#setGamePath').textContent = g.valid ? g.path : (g.path || 'Not set');
  $('#gameDetails').innerHTML = g.valid ? [
    ['Developer', g.developer], ['Build', g.build || 'unknown'], ['Unity', g.unity], ['Languages', g.languages.join(', ')],
    ['Deployed', g.deploy && g.deploy.deployedAt ? new Date(g.deploy.deployedAt).toLocaleString() : 'nothing (vanilla)'],
  ].map(([k, v]) => `<div>${k}</div><div>${esc(v || '')}</div>`).join('') : '';
  const bep = S.mods.find(m => m.id === 'bepinex');
  $('#bepStatus').className = `tag ${g.bepinex ? 'ok' : 'no'}`;
  $('#bepStatus').textContent = g.bepinex ? 'In game folder' : (bep ? (bep.enabled ? 'Press Apply' : 'Turned off') : 'Not installed');
  $('#bepInstall').textContent = bep ? `Reinstall latest (have ${bep.version})` : 'Download & install latest';
  $('#corlibsBox').classList.toggle('show', !!(g.valid && g.stripped && bep));
  $('#corlibsStatus').className = `tag ${g.corlibs ? 'ok' : 'no'}`;
  $('#corlibsStatus').textContent = g.corlibs ? `Added${bep && bep.unstrippedCorlibs ? ` (${bep.unstrippedCorlibs})` : ''}` : 'Missing';
  $('#corlibsUnity').textContent = `Unity ${g.unity || 'unknown'}`;
  $('#corlibsHub').style.display = g.corlibs ? 'none' : '';
  $('#corlibsSteps').style.display = g.corlibs ? 'none' : '';
  if (document.activeElement !== $('#repos')) $('#repos').value = S.settings.repositories.join('\n');
  $('#autoDeploy').checked = S.settings.autoDeploy;
  if (document.activeElement !== $('#launchArgs')) $('#launchArgs').value = S.settings.launchArgs || '';
  $('#libPath').textContent = S.settings.libraryPath;
  $('#about').textContent = `Family Time Mod Manager v${S.version}`;
}

async function pickGame() {
  const g = await api('game:pick');
  if (g) { toast(`Found ${esc(g.title || 'the game')}${g.build ? ` (build ${esc(g.build.slice(1))})` : ''}.`); refresh(); }
}
$('#pickGame').onclick = pickGame;
$('#detectGame').onclick = async () => {
  const found = await api('game:autodetect');
  if (!found.length) return toast('Couldn\'t find the game automatically. Use "Choose folder…".', 'warn');
  if (found.length === 1) { await api('game:set', found[0]); toast('Game found.'); return refresh(); }
  openModal(`<h2>Several copies found</h2>${found.map((p, i) => `<p><button class="btn small" data-pick="${i}">Use</button> <code>${esc(p)}</code></p>`).join('')}<div class="actions"><button class="btn ghost" data-close>Cancel</button></div>`);
  $('#modal').onclick = async e => { const i = e.target.dataset.pick; if (i != null) { await api('game:set', found[i]); closeModal(); refresh(); } };
};
$('#openGame').onclick = () => api('open:game');
$('#openLib').onclick = () => api('open:library');
$('#openLogs').onclick = () => api('open:logs');
$('#pickLib').onclick = async () => { if (await api('settings:pickLibrary')) refresh(); };
$('#autoDeploy').onchange = async e => { await api('settings:update', { autoDeploy: e.target.checked }); refresh(); };
$('#launchArgs').onchange = e => api('settings:update', { launchArgs: e.target.value });
$('#saveRepos').onclick = async () => {
  const repos = $('#repos').value.split(/\s+/).map(s => s.trim()).filter(s => /^https?:\/\//.test(s));
  await api('settings:update', { repositories: repos });
  toast(`Saved ${repos.length} catalog${repos.length === 1 ? '' : 's'}.`);
  await refresh();
  catalog = null;
};
function reportCorlibs(c) {
  if (!c || !c.needed) return;
  if (c.ok) toast(`Full .NET libraries ready${c.count ? ` (${c.count} files from ${esc(c.source)})` : ''}. Press Apply or Play.`);
  else toast(`<b>BepInEx needs full Windows .NET libraries on this game</b>, so it stays switched off inside the game for now.<br>${esc(c.error || '')}<br>See Settings → BepInEx.`, 'warn', 12000);
}
$('#bepInstall').onclick = async () => {
  $('#bepInstall').disabled = true;
  $('#bepProgress').classList.add('show');
  try {
    const r = await api('bepinex:install');
    toast(`BepInEx ${esc(r.mod.version)} added. Press Apply or Play to put it in the game.`);
    reportCorlibs(r.corlibs);
    refresh();
  } finally { $('#bepInstall').disabled = false; setTimeout(() => $('#bepProgress').classList.remove('show'), 800); }
};
$('#bepZip').onclick = async () => { const r = await api('bepinex:installZip'); if (r) { toast(`BepInEx ${esc(r.mod.version)} added.`); reportCorlibs(r.corlibs); refresh(); } };
$('#corlibsAuto').onclick = async () => {
  $('#corlibsAuto').disabled = true;
  try { reportCorlibs(await api('corlibs:auto')); refresh(); }
  finally { $('#corlibsAuto').disabled = false; }
};
$('#corlibsHub').onclick = () => api('corlibs:openHub');
const pickCorlibs = kind => async () => { const r = await api('corlibs:pick', kind); if (r) { reportCorlibs(Object.assign({ needed: true, ok: true }, r)); refresh(); } };
$('#corlibsFolder').onclick = pickCorlibs('folder');
$('#corlibsZip').onclick = pickCorlibs('zip');
fmm.on('progress', ({ kind, p }) => {
  if (kind === 'bepinex') $('#bepProgress div').style.width = `${Math.round((p ?? 0.5) * 100)}%`;
});
fmm.on('toast', t => toast(esc(t.text), t.type));
$('#purgeBtn').onclick = async () => {
  if (!await confirmBox('Restore the vanilla game?', 'Every modded file is removed and the original files are put back. Your mods stay in the library, so you can Apply again any time.', 'Restore vanilla', true)) return;
  showReport(await api('purge'), 'Restored');
  refresh();
};

// ---------------- navigation & modals ----------------
function go(view) {
  $$('.nav').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));
  if (view === 'browse' && !catalog) loadCatalog();
}
$$('.nav').forEach(b => b.onclick = () => go(b.dataset.view));
document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) { e.preventDefault(); go(g.dataset.goto); } });

function openModal(html) {
  $('#modal').innerHTML = html;
  $('#modal').onclick = null;
  $('#modalBack').classList.add('show');
  $$('#modal [data-close]').forEach(b => b.onclick = closeModal);
}
function closeModal() { $('#modalBack').classList.remove('show'); }
$('#modalBack').addEventListener('mousedown', e => { if (e.target.id === 'modalBack') closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

function confirmBox(title, body, okText = 'OK', danger = false) {
  return new Promise(res => {
    openModal(`<h2>${title}</h2><p class="muted">${body}</p><div class="actions"><button class="btn ghost" id="cb-no">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cb-yes">${okText}</button></div>`);
    $('#cb-no').onclick = () => { closeModal(); res(false); };
    $('#cb-yes').onclick = () => { closeModal(); res(true); };
  });
}

function promptBox(title, value = '', checkboxLabel = null) {
  return new Promise(res => {
    openModal(`<h2>${esc(title)}</h2><div class="field"><input id="pb-in" value="${esc(value)}"></div>
      ${checkboxLabel ? `<label class="check"><input type="checkbox" id="pb-cb" checked> ${esc(checkboxLabel)}</label>` : ''}
      <div class="actions"><button class="btn ghost" id="pb-no">Cancel</button><button class="btn primary" id="pb-yes">OK</button></div>`);
    const input = $('#pb-in');
    input.focus(); input.select();
    const done = () => { const v = input.value.trim(); closeModal(); res(checkboxLabel ? { name: v, copy: $('#pb-cb').checked } : v); };
    $('#pb-yes').onclick = done;
    input.onkeydown = e => { if (e.key === 'Enter') done(); };
    $('#pb-no').onclick = () => { closeModal(); res(null); };
  });
}

refresh();
