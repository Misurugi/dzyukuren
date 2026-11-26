'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, createStore } = require('../core/store');
const { exportData, importData } = require('../core/exchange');
const { loadPack } = require('../core/tree');
const { createAchievements, validateItem, validateList, MAX_ITEMS } = require('../core/achievements');

const pack = loadPack(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8')));

function env() {
  const db = openDb(':memory:');
  const store = createStore(db, () => 1);
  return { db, store, ach: createAchievements(store, pack) };
}

test('достижение: запись с названием и веткой, дерево не трогает', () => {
  const { ach, store } = env();
  const id = ach.add({ branch: 'dex', title: '  Дзюдо 2 дан ' });
  assert.match(id, /^u[0-9a-z]+$/);
  assert.deepEqual(ach.list(), [{ id, branch: 'dex', title: 'Дзюдо 2 дан' }]);
  assert.equal(store.getMastered().size, 0, 'корни пака не отмечены');
});

test('проверка ввода: название, ветка, лишние поля', () => {
  const { ach } = env();
  assert.throws(() => ach.add({ branch: 'dex', title: '   ' }), /название от 1 до 60/);
  assert.throws(() => ach.add({ branch: 'dex', title: 'я'.repeat(61) }), /название от 1 до 60/);
  assert.doesNotThrow(() => ach.add({ branch: 'dex', title: 'я'.repeat(60) }));
  assert.throws(() => ach.add({ branch: 'Нет', title: 'Ветка' }), /не указана ветка/);
  assert.throws(() => ach.add({ branch: 'zzz', title: 'Ветка' }), /такой ветки нет/);
  assert.throws(() => ach.add({ branch: 'dex', title: 'Лишнее', роль: 1 }), /лишнее поле/);
  assert.throws(() => ach.add(null), /ожидался объект/);
  assert.throws(() => ach.add([]), /ожидался объект/);
});

test('поля ранней сборки (год, «считать равным») читаются и отбрасываются, ничего не ломают', () => {
  const { ach, store } = env();
  assert.deepEqual(validateItem({ id: 'u1', branch: 'dex', title: 'Старое', year: 2011, equals: 'warrior.a2' }), { branch: 'dex', title: 'Старое' });
  store.setSetting('custom_roots', [{ id: 'u1', branch: 'dex', title: 'Старое', year: 2011, equals: 'warrior.a2' }]);
  assert.deepEqual(ach.list(), [{ id: 'u1', branch: 'dex', title: 'Старое' }]);
  assert.doesNotThrow(() => ach.add({ branch: 'dex', title: 'Новое', year: 2015 }));
  assert.ok(ach.list().every((x) => !('year' in x) && !('equals' in x)));
});

test('дубль названия в ветке отвергается без учёта регистра, в другой ветке можно', () => {
  const { ach } = env();
  ach.add({ branch: 'dex', title: 'Дзюдо' });
  assert.throws(() => ach.add({ branch: 'dex', title: 'дЗюДо' }), /уже есть/);
  assert.doesNotThrow(() => ach.add({ branch: 'wis', title: 'Дзюдо' }));
});

test('лимит: не больше 30; идентификаторы не повторяются после удаления', () => {
  const { ach } = env();
  const first = ach.add({ branch: 'wis', title: 'Т0' });
  for (let i = 1; i < MAX_ITEMS; i++) ach.add({ branch: 'wis', title: `Т${i}` });
  assert.throws(() => ach.add({ branch: 'wis', title: 'Лишнее' }), /не больше 30/);
  ach.remove(first);
  const again = ach.add({ branch: 'wis', title: 'Новое' });
  assert.notEqual(again, first);
  assert.equal(ach.list().length, MAX_ITEMS);
});

test('удаление убирает запись; чужой id отвергается', () => {
  const { ach } = env();
  const id = ach.add({ branch: 'dex', title: 'Кендо' });
  ach.remove(id);
  assert.equal(ach.list().length, 0);
  assert.throws(() => ach.remove('u999'), /Такого достижения нет/);
});

test('чтение терпимое: битая запись и чужая ветка отбрасываются, остальные живут', () => {
  const { ach, store } = env();
  store.setSetting('custom_roots', [{ id: 'u1', branch: 'dex', title: 'Целое' }, { id: 'u2', branch: 'dex', title: '' }, { id: 'u3', branch: 'zzz', title: 'Чужая' }, 'мусор', null]);
  assert.deepEqual(ach.list().map((a) => a.id), ['u1']);
  store.setSetting('custom_roots', 'не список');
  assert.deepEqual(ach.list(), []);
});

test('импорт-проверка списка: повтор id, повтор названия, не список, больше 30', () => {
  const ok = { id: 'u1', branch: 'dex', title: 'A' };
  assert.doesNotThrow(() => validateList([ok]));
  assert.throws(() => validateList([ok, { ...ok, title: 'B' }]), /повторный id/);
  assert.throws(() => validateList([ok, { ...ok, id: 'u2', title: 'a' }]), /повторяется в ветке/);
  assert.throws(() => validateList('x'), /список до 30/);
  assert.throws(() => validateList(Array.from({ length: 31 }, (_, i) => ({ ...ok, id: `u${i}`, title: `T${i}` }))), /список до 30/);
  assert.throws(() => validateList([{ branch: 'dex', title: 'Без id' }]), /нет id/);
  assert.throws(() => validateItem({ id: 'U!', branch: 'dex', title: 'x' }), /некорректный id/);
});

test('экспорт → импорт сохраняет достижения и счётчик; кривой файл отвергается и БД не меняется', () => {
  const a = env();
  a.ach.add({ branch: 'dex', title: 'Кендо' });
  a.ach.add({ branch: 'wis', title: 'Шахматы, разряд' });
  const json = JSON.parse(JSON.stringify(exportData(a.db, 0)));
  assert.equal(json.settings.custom_root_seq, 2);
  const b = env();
  importData(b.db, json);
  assert.deepEqual(b.ach.list(), a.ach.list());
  const before = JSON.stringify(exportData(b.db, 0));
  const base = { format: 'dzyukuren', version: 5, exported_at: 0, events: [], occurrences: [], activity_log: [] };
  const bad = {
    'повтор id': { custom_roots: [{ id: 'u1', branch: 'dex', title: 'A' }, { id: 'u1', branch: 'dex', title: 'B' }] },
    'название пустое': { custom_roots: [{ id: 'u1', branch: 'dex', title: '' }] },
    'счётчик отрицательный': { custom_root_seq: -1 },
  };
  for (const [name, settings] of Object.entries(bad)) {
    assert.throws(() => importData(b.db, { ...base, settings }), /Файл не подходит/, name);
    assert.equal(JSON.stringify(exportData(b.db, 0)), before, `БД изменилась после «${name}»`);
  }
});
