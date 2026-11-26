'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, createStore } = require('../core/store');
const { loadPack } = require('../core/tree');
const { createAchievements } = require('../core/achievements');
const { createPresets, validateItem, validateList } = require('../core/presets');
const { exportData, importData } = require('../core/exchange');

function setup() {
  const db = openDb(':memory:');
  const store = createStore(db);
  const pack = loadPack(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8')));
  const ach = createAchievements(store, pack);
  return { db, store, ach, pre: createPresets(store, pack, ach) };
}
const judo = { name: 'Дзюдо', branch: 'dex', steps: ['6 кю', '5 кю', '4 кю', '1 дан'] };

test('создание: ступени текстом по строкам или списком, названия обрезаются', () => {
  const { pre } = setup();
  const id = pre.add({ ...judo, name: '  Дзюдо  ', steps: ' 6 кю \n\n5 кю\r\n4 кю\n1 дан ' });
  assert.deepEqual(pre.list(), [{ id, name: 'Дзюдо', branch: 'dex', steps: ['6 кю', '5 кю', '4 кю', '1 дан'] }]);
  assert.equal(pre.add({ name: 'Шахматы', branch: 'wis', steps: ['3 разряд', '2 разряд'] }) !== id, true);
});

test('проверка ввода: пустое, длинное, повтор, чужая ветка, не-объект', () => {
  const { pre } = setup();
  assert.throws(() => pre.add(null), /объект/);
  assert.throws(() => pre.add({ ...judo, name: '' }), /название/);
  assert.throws(() => pre.add({ ...judo, name: 'я'.repeat(41) }), /название/);
  assert.throws(() => pre.add({ ...judo, steps: '' }), /ступеней/);
  assert.throws(() => pre.add({ ...judo, steps: ['а', 'А'] }), /повторяется/);
  assert.throws(() => pre.add({ ...judo, steps: ['я'.repeat(61)] }), /ступень/);
  assert.throws(() => pre.add({ ...judo, steps: Array.from({ length: 31 }, (_, i) => `с${i}`) }), /ступеней/);
  assert.throws(() => pre.add({ ...judo, branch: 'zzz' }), /нет/);
  assert.throws(() => pre.add({ ...judo, branch: '' }), /ветк/);
  pre.add(judo);
  assert.throws(() => pre.add({ ...judo, name: 'ДЗЮДО' }), /уже есть/);
});

test('потолок: не больше 20 пресетов', () => {
  const { pre } = setup();
  for (let i = 0; i < 20; i++) pre.add({ name: `П${i}`, branch: 'dex', steps: ['а'] });
  assert.throws(() => pre.add({ name: 'Лишний', branch: 'dex', steps: ['а'] }), /не больше 20/);
});

test('применение: ступени до выбранной записываются достижениями, повтор не дублирует', () => {
  const { pre, ach } = setup();
  const id = pre.add(judo);
  assert.equal(pre.apply(id, 2), 3);
  assert.deepEqual(ach.list().map((a) => [a.branch, a.title]), [['dex', '6 кю'], ['dex', '5 кю'], ['dex', '4 кю']]);
  assert.equal(pre.apply(id, 3), 1, 'добавилась только недостающая');
  assert.throws(() => pre.apply(id, 3), /уже записаны/);
});

test('применение: чужой номер и несуществующий пресет отвергаются, лимит достижений не нарушается атомарно', () => {
  const { pre, ach } = setup();
  const id = pre.add(judo);
  assert.throws(() => pre.apply(id, -1), /ступень/);
  assert.throws(() => pre.apply(id, 4), /ступень/);
  assert.throws(() => pre.apply(id, 1.5), /ступень/);
  assert.throws(() => pre.apply('pzz', 0), /нет/);
  for (let i = 0; i < 28; i++) ach.add({ branch: 'wis', title: `Свое ${i}` });
  assert.throws(() => pre.apply(id, 3), /не больше 30/);
  assert.equal(ach.list().length, 28, 'ничего не добавилось частично');
});

test('удаление пресета не трогает записанные достижения', () => {
  const { pre, ach } = setup();
  const id = pre.add(judo);
  pre.apply(id, 1);
  pre.remove(id);
  assert.deepEqual(pre.list(), []);
  assert.equal(ach.list().length, 2);
  assert.throws(() => pre.remove(id), /нет/);
});

test('идентификаторы не повторяются после удаления', () => {
  const { pre } = setup();
  const a = pre.add(judo);
  pre.remove(a);
  assert.notEqual(pre.add(judo), a);
});

test('чтение терпимое: битый пресет и пресет из чужой ветки отбрасываются', () => {
  const { pre, store } = setup();
  store.setSetting('presets', [{ id: 'p1', ...judo }, { id: 'p2', name: 'Битый', branch: 'dex', steps: [] }, { id: 'p3', name: 'Чужой', branch: 'ghost', steps: ['а'] }]);
  assert.deepEqual(pre.list().map((p) => p.id), ['p1']);
  store.setSetting('presets', 'мусор');
  assert.deepEqual(pre.list(), []);
});

test('validateItem/validateList: лишние поля, повторы id и названий', () => {
  assert.throws(() => validateItem({ ...judo, extra: 1 }), /лишнее/);
  assert.throws(() => validateItem({ ...judo, id: 'X1' }), /id/);
  assert.throws(() => validateList([{ ...judo }]), /нет id/);
  assert.throws(() => validateList([{ id: 'p1', ...judo }, { id: 'p1', ...judo, name: 'Иное' }]), /повторный id/);
  assert.throws(() => validateList([{ id: 'p1', ...judo }, { id: 'p2', ...judo }]), /повторяется/);
  assert.throws(() => validateList('x'), /список/);
  assert.doesNotThrow(() => validateList([{ id: 'p1', ...judo }]));
});

test('экспорт и импорт переносят пресеты и счётчик; кривой пресет отвергается', () => {
  const { db, pre } = setup();
  pre.add(judo);
  const data = JSON.parse(JSON.stringify(exportData(db)));
  assert.equal(data.settings.presets.length, 1);
  assert.equal(data.settings.preset_seq, 1);
  const other = openDb(':memory:');
  importData(other, data);
  const store2 = createStore(other);
  assert.equal(store2.getSetting('presets', []).length, 1);
  const bad = JSON.parse(JSON.stringify(data));
  bad.settings.presets[0].steps = [];
  assert.throws(() => importData(openDb(':memory:'), bad), /Файл не подходит/);
  const bad2 = JSON.parse(JSON.stringify(data));
  bad2.settings.preset_seq = -1;
  assert.throws(() => importData(openDb(':memory:'), bad2), /Файл не подходит/);
});
