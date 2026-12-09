'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const AdmZip = require('adm-zip');
const { Manager } = require('../src/core/manager');
const { installBepInExFromZip } = require('../src/core/online');

const LANG = 'FamilyTime_Data/StreamingAssets/Languages';

function fakeGame() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fmm-test-'));
  const g = path.join(root, 'Family_Time_Ep_4_WINDOWS_DX11_b130');
  fs.mkdirSync(path.join(g, LANG), { recursive: true });
  fs.writeFileSync(path.join(g, 'FamilyTime.exe'), 'exe');
  fs.writeFileSync(path.join(g, 'FamilyTime_Data/app.info'), 'sgthale\nFamily Time');
  fs.writeFileSync(path.join(g, 'FamilyTime_Data/boot.config'), 'build-guid=abc123\n');
  fs.writeFileSync(path.join(g, 'FamilyTime_Data/globalgamemanagers'), Buffer.concat([Buffer.alloc(20), Buffer.from('6000.2.12f1\0')]));
  fs.writeFileSync(path.join(g, LANG, 'english.language'), 'NAME=English\nnew_game=New Game\n');
  fs.writeFileSync(path.join(g, LANG, 'french.lore'), '@x\nvanilla lore\n');
  return { root, g, data: path.join(root, 'appdata') };
}

function makeZip(file, entries) {
  const z = new AdmZip();
  for (const [name, content] of Object.entries(entries)) z.addFile(name, Buffer.from(content));
  z.writeZip(file);
  return file;
}

test('full lifecycle', () => {
  const { root, g, data } = fakeGame();
  const m = new Manager(data);
  m.setGamePath(g);
  const info = m.gameInfo();
  assert.equal(info.build, 'b130');
  assert.equal(info.unity, '6000.2.12f1');
  assert.deepEqual(info.languages, ['english']);

  // 1) zip with mod.json
  const z1 = makeZip(path.join(root, 'funny.zip'), {
    'Funny English/mod.json': JSON.stringify({ id: 'funny-english', name: 'Funny English', version: '1.0.0', author: 'me' }),
    [`Funny English/files/${LANG}/english.language`]: 'NAME=English\nnew_game=Make Babies\n',
  });
  const r1 = m.importMod(z1);
  assert.equal(r1.mod.id, 'funny-english');
  assert.equal(r1.mod.type, 'files');

  // 2) loose language zip without manifest -> auto-detected
  const z2 = makeZip(path.join(root, 'Pirate Speak.zip'), { 'pirate.language': 'NAME=Pirate\nnew_game=New Voyage\n', 'english.language': 'NAME=English\nnew_game=Arr\n' });
  const r2 = m.importMod(z2);
  assert.equal(r2.mod.id, 'pirate-speak');
  assert.equal(r2.mod.type, 'language');
  assert.ok(r2.mod.files.includes(`${LANG}/pirate.language`));

  // 3) a loose dll -> BepInEx plugin
  const z3 = makeZip(path.join(root, 'CoolPlugin.zip'), { 'CoolPlugin/CoolPlugin.dll': 'MZ', 'CoolPlugin/assets/a.txt': 'a' });
  const r3 = m.importMod(z3);
  assert.equal(r3.mod.type, 'bepinex');
  assert.ok(r3.mod.files.includes('BepInEx/plugins/coolplugin/CoolPlugin.dll'));
  assert.ok(r3.mod.requiresBepInEx);

  // warnings: plugin needs BepInEx
  let mods = m.mods();
  assert.match(mods.find(x => x.id === 'coolplugin').warnings.join(), /BepInEx/);

  // conflicts: funny-english and pirate-speak both write english.language; pirate-speak is later -> wins
  const conf = m.conflicts();
  assert.equal(conf.length, 1);
  assert.equal(conf[0].winner, 'pirate-speak');

  // deploy
  let rep = m.deploy();
  assert.deepEqual(rep.errors, []);
  assert.equal(fs.readFileSync(path.join(g, LANG, 'english.language'), 'utf8'), 'NAME=English\nnew_game=Arr\n');
  assert.ok(fs.existsSync(path.join(g, LANG, 'pirate.language')));
  assert.ok(fs.existsSync(path.join(g, '.fmm/backup', LANG, 'english.language')));

  // reorder so funny-english wins, redeploy
  m.setOrder(['pirate-speak', 'funny-english', 'coolplugin']);
  rep = m.deploy();
  assert.equal(fs.readFileSync(path.join(g, LANG, 'english.language'), 'utf8'), 'NAME=English\nnew_game=Make Babies\n');
  assert.equal(rep.unchanged, 3); // pirate.language + dll + asset untouched

  // second deploy is a no-op
  rep = m.deploy();
  assert.equal(rep.added.length + rep.updated.length + rep.removed.length, 0);

  // disable plugin -> its folder disappears entirely
  m.setEnabled('coolplugin', false);
  rep = m.deploy();
  assert.ok(!fs.existsSync(path.join(g, 'BepInEx')), 'empty BepInEx dirs pruned');

  // simulate a game update overwriting english.language while modded
  fs.writeFileSync(path.join(g, LANG, 'english.language'), 'NAME=English\nnew_game=New Game v2\n');
  rep = m.deploy();
  assert.deepEqual(rep.gameChanged, [`${LANG}/english.language`]);

  // purge restores the *updated* vanilla file and removes everything else
  rep = m.purge();
  assert.equal(fs.readFileSync(path.join(g, LANG, 'english.language'), 'utf8'), 'NAME=English\nnew_game=New Game v2\n');
  assert.ok(!fs.existsSync(path.join(g, LANG, 'pirate.language')));
  assert.equal(fs.readFileSync(path.join(g, LANG, 'french.lore'), 'utf8'), '@x\nvanilla lore\n');
  assert.ok(!fs.existsSync(path.join(g, '.fmm')), 'state dir removed when nothing is deployed');

  // profiles
  m.createProfile('Vanilla', false);
  assert.equal(m.mods().filter(x => x.enabled).length, 0);
  m.switchProfile('Default');
  assert.equal(m.mods().filter(x => x.enabled).length, 2);

  // export round-trip
  const out = m.library.exportZip('funny-english', path.join(root, 'out.zip'));
  m.removeMod('funny-english');
  const back = m.importMod(out);
  assert.equal(back.mod.name, 'Funny English');
});

test('BepInEx as framework mod + zip-slip and protected files', () => {
  const { root, g, data } = fakeGame();
  const m = new Manager(data);
  m.setGamePath(g);
  const bz = makeZip(path.join(root, 'BepInEx_win_x64_5.4.23.3.zip'), {
    'winhttp.dll': 'w', 'doorstop_config.ini': 'x', '.doorstop_version': '4', 'changelog.txt': 'c', 'BepInEx/core/BepInEx.dll': 'b',
  });
  const r = installBepInExFromZip(m, bz);
  assert.equal(r.mod.type, 'framework');
  assert.equal(r.mod.version, '5.4.23.3');
  assert.equal(m.mods()[0].id, 'bepinex');
  m.deploy();
  assert.ok(m.gameInfo().bepinex);
  m.purge();
  assert.ok(!fs.existsSync(path.join(g, 'winhttp.dll')));

  const evil = path.join(root, 'evil.zip');
  const z = new AdmZip();
  z.addFile('ok.txt', Buffer.from('x'));
  z.getEntries()[0].entryName = '../../evil.txt';
  z.writeZip(evil);
  assert.throws(() => m.importMod(evil), /Unsafe path/);

  const prot = makeZip(path.join(root, 'prot.zip'), { 'mod.json': '{"id":"prot"}', 'files/FamilyTime.exe': 'bad' });
  m.importMod(prot);
  assert.throws(() => m.deploy(), /protected/);
});

test('scaffold language mod from game english file', () => {
  const { g, data } = fakeGame();
  const m = new Manager(data);
  m.setGamePath(g);
  const mod = m.library.create({ name: 'Klingon', author: 'me', type: 'language' }, g);
  const txt = fs.readFileSync(path.join(m.library.filesDir(mod.id), LANG, 'klingon.language'), 'utf8');
  assert.match(txt, /^NAME=Klingon$/m);
  assert.match(txt, /new_game=New Game/);
});

test('stripped game on a Unity version the manager does not bundle: stays off, then uses a matching editor', async () => {
  const corlibs = require('../src/core/corlibs');
  const { ensureCorlibs } = require('../src/core/online');
  const { g, root, data } = fakeGame();
  const managed = path.join(g, 'FamilyTime_Data/Managed');
  fs.mkdirSync(managed, { recursive: true });
  for (const n of ['mscorlib.dll', 'System.dll', 'System.Core.dll', 'UnityEngine.CoreModule.dll']) fs.writeFileSync(path.join(managed, n), 'MZ stripped');
  fs.writeFileSync(path.join(g, 'UnityPlayer.dll'), 'junk 6000.9.1f1 (abcdef123456) junk');
  fs.writeFileSync(path.join(g, 'FamilyTime_Data/globalgamemanagers'), Buffer.concat([Buffer.alloc(20), Buffer.from('6000.9.1f1\0')]));
  const progFiles = path.join(root, 'ProgramFiles');
  const oldPF = process.env.ProgramFiles, oldAD = process.env.APPDATA;
  process.env.ProgramFiles = progFiles;
  process.env.APPDATA = path.join(root, 'AppData');
  try {
    const m = new Manager(data);
    m.setGamePath(g);
    assert.equal(corlibs.isStripped(g), true);
    assert.equal(corlibs.hubLink(g), 'unityhub://6000.9.1f1/abcdef123456');

    installBepInExFromZip(m, makeZip(path.join(root, 'BepInEx_win_x64_5.4.23.6.zip'), {
      'winhttp.dll': 'w', 'BepInEx/core/BepInEx.Preloader.dll': 'p',
      'doorstop_config.ini': '[General]\r\nenabled = true\r\n\r\n[UnityMono]\r\n# comment\r\ndll_search_path_override =\r\ndebug_enabled = false\r\n',
    }));
    const ini = () => fs.readFileSync(path.join(g, 'doorstop_config.ini'), 'utf8');

    // No editor installed: not ok, offers Unity Hub, and deploying keeps BepInEx OFF so the game still runs.
    fs.mkdirSync(path.join(progFiles, 'Unity/Hub/Editor/6000.6.2f1'), { recursive: true });
    let res = await ensureCorlibs(m);
    assert.equal(res.ok, false);
    assert.match(res.error, /6000\.6\.2f1/);
    assert.equal(res.hubLink, 'unityhub://6000.9.1f1/abcdef123456');
    assert.match(m.mods().find(x => x.id === 'bepinex').warnings.join(), /switched off/);
    let rep = m.deploy();
    assert.equal(rep.bepinexActive, false);
    assert.match(ini(), /^enabled = false\r$/m);
    assert.match(ini(), /debug_enabled = false/);

    // macOS-build libraries are refused.
    const mac = makeZip(path.join(root, 'mac.zip'), { 'mscorlib.dll': 'MZ SearchOption InterfaceMapping MethodBody System.Native CoreFoundation.framework' });
    assert.throws(() => corlibs.addCorlibs(m, mac), /macOS\/Linux/);
    // Stripped "full" libraries are refused.
    assert.throws(() => corlibs.addCorlibs(m, makeZip(path.join(root, 'bad.zip'), { 'mscorlib.dll': 'MZ stripped' })), /stripped too/);

    // Leftover Mac libraries from v1.0.1 get cleaned out on the next deploy.
    const cor = path.join(m.library.filesDir('bepinex'), 'BepInEx/unstripped_corlib');
    fs.mkdirSync(cor, { recursive: true });
    fs.writeFileSync(path.join(cor, 'mscorlib.dll'), 'MZ SearchOption InterfaceMapping MethodBody System.Native');
    assert.equal(corlibs.hasCorlibs(m.library), false);
    m.deploy();
    assert.ok(!fs.existsSync(cor));

    // Install the exact editor (in Unity Hub's custom folder) -> found automatically, Windows build accepted.
    const custom = path.join(root, 'D_Unity');
    fs.mkdirSync(path.join(root, 'AppData/UnityHub'), { recursive: true });
    fs.writeFileSync(path.join(root, 'AppData/UnityHub/secondaryInstallPath.json'), JSON.stringify(custom));
    const jit = path.join(custom, '6000.9.1f1/Editor/Data/MonoBleedingEdge/lib/mono/unityjit-win32');
    fs.mkdirSync(path.join(jit, 'Facades'), { recursive: true });
    fs.writeFileSync(path.join(jit, 'mscorlib.dll'), 'MZ SearchOption InterfaceMapping MethodBody BCrypt.dll');
    fs.writeFileSync(path.join(jit, 'System.dll'), 'MZ FileVersionInfo TraceEventCache');
    fs.writeFileSync(path.join(jit, 'System.Core.dll'), 'MZ core');
    fs.writeFileSync(path.join(jit, 'System.Web.dll'), 'MZ not shipped by game');
    fs.writeFileSync(path.join(jit, 'Facades/System.Core.dll'), 'MZ facade, must not win over the real one');
    res = await ensureCorlibs(m);
    assert.equal(res.ok, true, res.error);
    assert.equal(res.count, 3);
    assert.equal(res.source, 'Unity 6000.9.1f1 editor');
    assert.equal(m.mods().find(x => x.id === 'bepinex').warnings.length, 0);

    rep = m.deploy();
    assert.equal(rep.bepinexActive, true);
    assert.match(ini(), /^enabled = true\r$/m);
    assert.match(ini(), /^dll_search_path_override = BepInEx\\unstripped_corlib\r$/m);
    assert.equal(fs.readFileSync(path.join(g, 'BepInEx/unstripped_corlib/System.Core.dll'), 'utf8'), 'MZ core');
    assert.ok(!fs.existsSync(path.join(g, 'BepInEx/unstripped_corlib/UnityEngine.CoreModule.dll')));
    assert.equal(fs.readFileSync(path.join(managed, 'mscorlib.dll'), 'utf8'), 'MZ stripped', "game's own files untouched");
    assert.equal((await ensureCorlibs(m)).source, 'already added');
  } finally {
    if (oldPF === undefined) delete process.env.ProgramFiles; else process.env.ProgramFiles = oldPF;
    if (oldAD === undefined) delete process.env.APPDATA; else process.env.APPDATA = oldAD;
  }
});

// Optional: point FTMM_GAME_DIR at a real Family Time install to check detection on the real files.
const REAL_GAME = process.env.FTMM_GAME_DIR;

test('real game libraries are detected as stripped Windows builds', { skip: !REAL_GAME && 'set FTMM_GAME_DIR to run' }, () => {
  const corlibs = require('../src/core/corlibs');
  const managed = path.join(REAL_GAME, 'FamilyTime_Data', 'Managed');
  assert.equal(corlibs.isStripped(REAL_GAME), true);
  assert.equal(corlibs.isWindowsBuild(path.join(managed, 'mscorlib.dll')), true);
});

test('bundled libraries: one button sets everything up for Unity 6000.2.12f1, no Unity needed', async () => {
  const corlibs = require('../src/core/corlibs');
  const { ensureCorlibs } = require('../src/core/online');
  const { g, root, data } = fakeGame(); // fake game reports Unity 6000.2.12f1
  const managed = path.join(g, 'FamilyTime_Data/Managed');
  fs.mkdirSync(managed, { recursive: true });
  for (const n of ['mscorlib.dll', 'System.dll', 'System.Core.dll', 'System.Xml.dll', 'Mono.Security.dll', 'UnityEngine.CoreModule.dll']) fs.writeFileSync(path.join(managed, n), 'MZ stripped');
  const oldPF = process.env.ProgramFiles;
  process.env.ProgramFiles = path.join(root, 'NoUnityHere');
  try {
    const m = new Manager(data);
    m.setGamePath(g);
    installBepInExFromZip(m, makeZip(path.join(root, 'BepInEx_win_x64_5.4.23.6.zip'), {
      'winhttp.dll': 'w', 'BepInEx/core/BepInEx.Preloader.dll': 'p', 'doorstop_config.ini': '[General]\nenabled = true\n\n[UnityMono]\ndll_search_path_override =\n',
    }));
    const res = await ensureCorlibs(m);
    assert.equal(res.ok, true, res.error);
    assert.equal(res.source, 'bundled for Unity 6000.2.12f1');
    assert.equal(res.count, 5);
    const rep = m.deploy();
    assert.equal(rep.bepinexActive, true);
    const dep = path.join(g, 'BepInEx/unstripped_corlib/mscorlib.dll');
    assert.ok(corlibs.isWindowsBuild(dep));
    assert.equal(fs.readFileSync(dep).length, fs.statSync(path.join(__dirname, '../vendor/corlibs/6000.2.12f1/win/mscorlib.dll')).size);
    assert.ok(fs.statSync(dep).mode & 0o200, 'deployed copy is writable');
    assert.match(fs.readFileSync(path.join(g, 'doorstop_config.ini'), 'utf8'), /^enabled = true$/m);
  } finally {
    if (oldPF === undefined) delete process.env.ProgramFiles; else process.env.ProgramFiles = oldPF;
  }
});

test('an existing BepInEx setup without libraries gets fixed automatically on the next Apply', () => {
  const corlibs = require('../src/core/corlibs');
  const { g, root, data } = fakeGame();
  const managed = path.join(g, 'FamilyTime_Data/Managed');
  fs.mkdirSync(managed, { recursive: true });
  for (const n of ['mscorlib.dll', 'System.dll']) fs.writeFileSync(path.join(managed, n), 'MZ stripped');
  const m = new Manager(data);
  m.setGamePath(g);
  installBepInExFromZip(m, makeZip(path.join(root, 'BepInEx_win_x64_5.4.23.6.zip'), { 'winhttp.dll': 'w', 'BepInEx/core/BepInEx.Preloader.dll': 'p', 'doorstop_config.ini': '[General]\nenabled = true\n' }));
  assert.equal(corlibs.hasCorlibs(m.library), false);
  const rep = m.deploy();
  assert.equal(rep.bepinexActive, true);
  assert.ok(fs.existsSync(path.join(g, 'BepInEx/unstripped_corlib/System.dll')));
  assert.match(fs.readFileSync(path.join(g, 'doorstop_config.ini'), 'utf8'), /dll_search_path_override = BepInEx\\unstripped_corlib/);
});

test('bundled 6000.2.12f1 libraries are the full Windows build', () => {
  const corlibs = require('../src/core/corlibs');
  const dir = path.join(__dirname, '../vendor/corlibs/6000.2.12f1/win');
  assert.ok(corlibs.isWindowsBuild(path.join(dir, 'mscorlib.dll')));
  const ms = fs.readFileSync(path.join(dir, 'mscorlib.dll'));
  for (const mark of corlibs.MARKERS['mscorlib.dll']) assert.ok(ms.includes(Buffer.from(mark)), mark);
  const sys = fs.readFileSync(path.join(dir, 'System.dll'));
  for (const mark of corlibs.MARKERS['System.dll']) assert.ok(sys.includes(Buffer.from(mark)), mark);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Mono.Security.dll', 'System.Configuration.dll', 'System.Core.dll', 'System.Data.dll', 'System.Drawing.dll', 'System.Numerics.dll', 'System.Runtime.Serialization.dll', 'System.Xml.Linq.dll', 'System.Xml.dll', 'System.dll', 'mscorlib.dll']);
});

test('built-in Mods Menu: installed with BepInEx, lists only real mods, deploys with mods.txt', () => {
  const builtins = require('../src/core/builtins');
  const { g, root, data } = fakeGame();
  const m = new Manager(data);
  m.setGamePath(g);
  // A language mod and a plugin mod, imported before BepInEx.
  m.importMod(makeZip(path.join(root, 'Pirate.zip'), { 'mod.json': JSON.stringify({ id: 'pirate', name: 'Pirate\tSpeak', version: '1.2.0', author: 'Bea', type: 'language', description: 'Line one\nline two \\ backslash' }), [`files/${LANG}/pirate.language`]: 'NAME=Pirate' }));
  m.importMod(makeZip(path.join(root, 'Off.zip'), { 'mod.json': JSON.stringify({ id: 'offmod', name: 'Turned Off' }), 'files/BepInEx/plugins/off/off.dll': 'MZ' }));
  m.setEnabled('offmod', false);
  installBepInExFromZip(m, makeZip(path.join(root, 'BepInEx_win_x64_5.4.23.6.zip'), { 'winhttp.dll': 'w', 'BepInEx/core/BepInEx.Preloader.dll': 'p' }));

  const mm = m.library.get(builtins.ID);
  assert.ok(mm && mm.builtIn, 'installed into the library');
  const list = m.mods();
  assert.deepEqual(list.slice(0, 2).map(x => x.id), ['bepinex', builtins.ID]);
  assert.equal(list.find(x => x.id === builtins.ID).enabled, true);
  assert.throws(() => m.removeMod(builtins.ID), /built into the manager/);

  m.deploy();
  const txt = fs.readFileSync(path.join(g, builtins.PLUGIN_REL, 'mods.txt'), 'utf8');
  const lines = txt.split('\n').filter(l => l && !l.startsWith('#'));
  assert.equal(lines.length, 1, 'only the enabled, non-built-in, non-loader mod');
  assert.equal(lines[0], 'Pirate\\tSpeak\t1.2.0\tBea\tLanguage\tLine one\\nline two \\\\ backslash');
  assert.ok(fs.existsSync(path.join(g, builtins.PLUGIN_REL, 'FamilyTimeModsMenu.dll')));

  // Turning a mod on updates the list on the next deploy.
  m.setEnabled('offmod', true);
  m.deploy();
  assert.equal(fs.readFileSync(path.join(g, builtins.PLUGIN_REL, 'mods.txt'), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).length, 2);

  // Player's choice to turn it off is kept, even across manager restarts; files leave the game.
  m.setEnabled(builtins.ID, false);
  m.deploy();
  assert.ok(!fs.existsSync(path.join(g, builtins.PLUGIN_REL)));
  const m2 = new Manager(data);
  assert.equal(m2.mods().find(x => x.id === builtins.ID).enabled, false);

  // A newer bundled plugin replaces the library copy automatically.
  const newer = fs.mkdtempSync(path.join(os.tmpdir(), 'newer-'));
  fs.writeFileSync(path.join(newer, 'FamilyTimeModsMenu.dll'), 'MZ newer build');
  assert.equal(builtins.ensureModsMenu(m2, { bundledDir: newer }), 'updated');
  assert.equal(fs.readFileSync(path.join(m2.library.filesDir(builtins.ID), builtins.PLUGIN_REL, 'FamilyTimeModsMenu.dll'), 'utf8'), 'MZ newer build');
  assert.equal(builtins.ensureModsMenu(m2, { bundledDir: newer }), null, 'no-op when already current');

  // Deleting BepInEx takes the Mods Menu with it.
  m2.removeMod('bepinex');
  assert.equal(m2.library.get(builtins.ID), null);
});

test('bundled Mods Menu plugin is present and is a .NET assembly', () => {
  const builtins = require('../src/core/builtins');
  const dir = builtins.bundledDir();
  assert.ok(dir, 'vendor/plugins/FamilyTimeModsMenu exists');
  const buf = fs.readFileSync(path.join(dir, 'FamilyTimeModsMenu.dll'));
  assert.equal(buf.slice(0, 2).toString(), 'MZ');
  assert.ok(buf.includes(Buffer.from('com.arklo.familytime.modsmenu')));
});
