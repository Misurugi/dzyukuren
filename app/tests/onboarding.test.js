'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, createStore } = require('../core/store');
const { exportData, importData } = require('../core/exchange');
const { loadPack } = require('../core/tree');
const { createOnboarding, validateProfile, readProfile, validateBranchPrefsShape, PHOTO_MAX } = require('../core/onboarding');

const pack = loadPack(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8')));
const ids = pack.branches.map((b) => b.id);
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

function env() {
  const db = openDb(':memory:');
  const store = createStore(db, () => 1);
  return { db, store, ob: createOnboarding(store, ids) };
}
const prefs = (over = {}, main = 'str') => ({ main, items: Object.fromEntries(pack.branches.map((b) => [b.id, { on: true, name: b.name, ...(over[b.id] || {}) }])) });

test('профиль: по умолчанию пустой, хороший сохраняется с обрезкой пробелов', () => {
  const { ob } = env();
  assert.deepEqual(ob.getProfile(), { name: '', sig: '', photo: '' });
  assert.deepEqual(ob.setProfile({ name: '  Athos ', sig: ' айкидо 3 дан ', photo: PNG }), { name: 'Athos', sig: 'айкидо 3 дан', photo: PNG });
  assert.equal(ob.getProfile().name, 'Athos');
});

test('профиль: длина имени и подписи, чужие поля и не-объект отвергаются', () => {
  assert.throws(() => validateProfile({ name: 'я'.repeat(31) }), /Имя: не длиннее 30/);
  assert.doesNotThrow(() => validateProfile({ name: 'я'.repeat(30) }));
  assert.throws(() => validateProfile({ sig: 'я'.repeat(71) }), /Подпись: не длиннее 70/);
  assert.doesNotThrow(() => validateProfile({ sig: 'я'.repeat(70) }));
  assert.throws(() => validateProfile({ name: 'a', role: 'admin' }), /лишнее поле/);
  assert.throws(() => validateProfile(null), /ожидался объект/);
  assert.throws(() => validateProfile([]), /ожидался объект/);
  assert.throws(() => validateProfile({ name: 5 }), /Имя/);
});

test('профиль: фото — только JPG или PNG в data-URL и не больше лимита', () => {
  assert.doesNotThrow(() => validateProfile({ photo: 'data:image/jpeg;base64,/9j/4AAQ' }));
  assert.throws(() => validateProfile({ photo: 'data:image/svg+xml;base64,PHN2Zz4=' }), /JPG и PNG/);
  assert.throws(() => validateProfile({ photo: 'https://example.com/a.png' }), /JPG и PNG/);
  assert.throws(() => validateProfile({ photo: 'data:image/png;base64,не base64' }), /JPG и PNG/);
  assert.throws(() => validateProfile({ photo: 'data:image/png;base64,' + 'A'.repeat(PHOTO_MAX) }), /слишком большое/);
  assert.throws(() => validateProfile({ photo: 7 }), /Фото: ожидалась строка/);
});

test('профиль: чтение терпимое — битое поле пустое, остальное живёт', () => {
  assert.deepEqual(readProfile({ name: 'Иван', sig: 5, photo: 'javascript:alert(1)' }), { name: 'Иван', sig: '', photo: '' });
  assert.deepEqual(readProfile('мусор'), { name: '', sig: '', photo: '' });
  assert.deepEqual(readProfile(null), { name: '', sig: '', photo: '' });
});

test('ветки: по умолчанию все включены, главная — первая, название из пака', () => {
  const { ob } = env();
  const p = ob.getBranchPrefs(pack.branches);
  assert.equal(p.main, ids[0]);
  assert.ok(Object.values(p.items).every((v) => v.on));
  assert.equal(p.items[ids[0]].name, pack.branches[0].name);
});

test('ветки: переименование, выключение и главная сохраняются и читаются', () => {
  const { ob } = env();
  ob.setBranchPrefs(prefs({ str: { name: ' Тело ' }, dex: { on: false } }, 'int'));
  const p = ob.getBranchPrefs(pack.branches);
  assert.equal(p.items.str.name, 'Тело');
  assert.equal(p.items.dex.on, false);
  assert.equal(p.main, 'int');
});

test('ветки: нужна хотя бы одна включённая, главная включена, названия 1–24, чужих веток нет', () => {
  const { ob } = env();
  const off = Object.fromEntries(ids.map((i) => [i, { on: false }]));
  assert.throws(() => ob.setBranchPrefs(prefs(off)), /хотя бы одна/);
  assert.throws(() => ob.setBranchPrefs(prefs({ dex: { on: false } }, 'dex')), /Главная ветка/);
  assert.throws(() => ob.setBranchPrefs(prefs({ str: { name: '   ' } })), /название от 1 до 24/);
  assert.throws(() => ob.setBranchPrefs(prefs({ str: { name: 'я'.repeat(25) } })), /название от 1 до 24/);
  assert.doesNotThrow(() => ob.setBranchPrefs(prefs({ str: { name: 'я'.repeat(24) } })));
  const alien = prefs(); alien.items.zzz = { on: true, name: 'Чужая' };
  assert.throws(() => ob.setBranchPrefs(alien), /нет такой ветки/);
  const short = prefs(); delete short.items.wis;
  assert.throws(() => ob.setBranchPrefs(short), /не хватает/);
  assert.throws(() => ob.setBranchPrefs({ ...prefs(), лишнее: 1 }), /лишние поля/);
  assert.throws(() => validateBranchPrefsShape({ main: 'a', items: { A: { on: true, name: 'x' } } }), /некорректный id/);
});

test('ветки: после неудачной записи старые настройки на месте', () => {
  const { ob } = env();
  ob.setBranchPrefs(prefs({ str: { name: 'Тело' } }));
  assert.throws(() => ob.setBranchPrefs(prefs({ str: { name: '' } })));
  assert.equal(ob.getBranchPrefs(pack.branches).items.str.name, 'Тело');
});

test('ветки: битое хранилище не роняет — новые ветки пака включены, всё выключено → показываем всё', () => {
  const { ob, store } = env();
  store.setSetting('branch_prefs', { main: 'нет', items: { str: { on: 'да', name: 5 } } });
  const p = ob.getBranchPrefs(pack.branches);
  assert.equal(p.items.str.on, true);
  assert.equal(p.items.str.name, pack.branches[0].name);
  assert.equal(p.main, ids[0]);
  store.setSetting('branch_prefs', { main: 'str', items: Object.fromEntries(ids.map((i) => [i, { on: false, name: i }])) });
  assert.ok(Object.values(ob.getBranchPrefs(pack.branches).items).every((v) => v.on));
});

test('мастер: пока не пройден — не done, markDone и сброс', () => {
  const { ob } = env();
  assert.equal(ob.isDone(), false);
  ob.markDone();
  assert.equal(ob.isDone(), true);
  ob.resetDone();
  assert.equal(ob.isDone(), false);
});

test('экспорт → импорт сохраняет профиль, ветки и «мастер пройден»', () => {
  const a = env();
  a.ob.setProfile({ name: 'Athos', sig: 'мастер', photo: PNG });
  a.ob.setBranchPrefs(prefs({ str: { name: 'Тело' }, dex: { on: false } }, 'wis'));
  a.ob.markDone();
  const json = JSON.parse(JSON.stringify(exportData(a.db, 0)));
  assert.equal(json.version, 9);
  const b = env();
  importData(b.db, json);
  assert.deepEqual(b.ob.getProfile(), { name: 'Athos', sig: 'мастер', photo: PNG });
  assert.equal(b.ob.getBranchPrefs(pack.branches).items.str.name, 'Тело');
  assert.equal(b.ob.getBranchPrefs(pack.branches).main, 'wis');
  assert.equal(b.ob.isDone(), true);
});

test('импорт отвергает кривой профиль, ветки и флаг и не трогает БД', () => {
  const { db, ob } = env();
  ob.setProfile({ name: 'Остаётся' });
  const before = JSON.stringify(exportData(db, 0));
  const base = { format: 'dzyukuren', version: 5, exported_at: 0, events: [], occurrences: [], activity_log: [] };
  const bad = {
    'имя длиннее лимита': { profile: { name: 'я'.repeat(40), sig: '', photo: '' } },
    'фото — чужая схема': { profile: { name: 'x', sig: '', photo: 'javascript:alert(1)' } },
    'ветки без включённых': { branch_prefs: { main: 'str', items: { str: { on: false, name: 'Сила' } } } },
    'главная выключена': { branch_prefs: { main: 'str', items: { str: { on: false, name: 'Сила' }, dex: { on: true, name: 'Ловкость' } } } },
    'флаг не булев': { wizard_done: 'да' },
    'неизвестная настройка': { секрет: 1 },
  };
  for (const [name, settings] of Object.entries(bad)) {
    assert.throws(() => importData(db, { ...base, settings }), /Файл не подходит/, name);
    assert.equal(JSON.stringify(exportData(db, 0)), before, `БД изменилась после «${name}»`);
  }
});

test('файл версии 4 без новых настроек читается, мастер остаётся «не пройден»', () => {
  const { db, ob } = env();
  importData(db, { format: 'dzyukuren', version: 4, exported_at: 0, events: [], occurrences: [], activity_log: [], settings: {} });
  assert.equal(ob.isDone(), false);
  assert.deepEqual(ob.getProfile(), { name: '', sig: '', photo: '' });
});
