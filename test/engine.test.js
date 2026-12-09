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
