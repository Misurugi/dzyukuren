'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, createStore } = require('../core/store');
const { loadPack, validatePack } = require('../core/tree');
const { createTemplates, validateIds } = require('../core/templates');
const { exportData, importData } = require('../core/exchange');

const raw = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8'));
function setup() {
  const db = openDb(':memory:');
  const store = createStore(db);
  const pack = loadPack(raw());
  return { db, store, pack, tpls: createTemplates(store, pack) };
}

test('пак несёт шаблон «Айкидо и иайдо», в нём вся ветка «Ловкость»', () => {
  const { pack } = setup();
  assert.deepEqual(pack.templates.map((t) => t.id), ['aikido']);
  const inTpl = pack.nodes.filter((n) => n.tpl === 'aikido');
  assert.equal(inTpl.length, 15);
  assert.ok(inTpl.every((n) => n.branch === 'dex'));
  assert.ok(pack.nodes.filter((n) => n.branch === 'dex').every((n) => n.tpl === 'aikido'), 'в «Ловкости» нет узлов вне шаблона');
  assert.ok(pack.nodes.filter((n) => n.branch !== 'dex').every((n) => !n.tpl));
});

test('валидатор отвергает узел с неизвестным шаблоном и шаблон без названия', () => {
  const p = raw();
  p.nodes[1].tpl = 'nope';
  assert.throws(() => validatePack(p), /неизвестный шаблон/);
  const q = raw();
  q.templates[0].name = '';
  assert.throws(() => validatePack(q), /нужны название/);
  const r = raw();
  r.templates.push({ ...r.templates[0] });
  assert.throws(() => validatePack(r), /повторный id шаблона|неверный или повторный id/);
});

test('по умолчанию шаблон выключен: узлов айкидо и иайдо в рабочем паке нет', () => {
  const { tpls, pack } = setup();
  assert.deepEqual(tpls.enabled(), []);
  const act = tpls.activePack();
  assert.equal(act.nodes.length, pack.nodes.length - 15);
  assert.ok(act.nodes.every((n) => !n.tpl));
  assert.deepEqual(tpls.list().map((t) => [t.id, t.on, t.count]), [['aikido', false, 15]]);
});

test('включение и выключение; освоенное в шаблоне не теряется', () => {
  const { tpls, store, pack } = setup();
  assert.deepEqual(tpls.set('aikido', true), ['aikido']);
  assert.equal(tpls.activePack().nodes.length, pack.nodes.length);
  store.setMastered('warrior.a1', 'calibration', 1);
  tpls.set('aikido', false);
  assert.ok(!tpls.activePack().nodes.some((n) => n.id === 'warrior.a1'));
  assert.ok(store.getMastered().has('warrior.a1'), 'запись об освоении осталась');
  tpls.set('aikido', true);
  assert.ok(tpls.activePack().nodes.some((n) => n.id === 'warrior.a1'));
});

test('проверка ввода: неизвестный шаблон и не-булево значение', () => {
  const { tpls } = setup();
  assert.throws(() => tpls.set('zzz', true), /нет/);
  assert.throws(() => tpls.set('aikido', 'да'), /признак/);
});

test('обновление: пока настройки нет, шаблон включён там, где в нём уже есть освоенное', () => {
  const { tpls, store } = setup();
  assert.deepEqual(tpls.enabled(), []);
  store.setMastered('warrior.y1', 'auto', 1);
  assert.deepEqual(tpls.enabled(), ['aikido'], 'у человека уже идёт иайдо — дерево не прячем');
  tpls.set('aikido', false);
  assert.deepEqual(tpls.enabled(), [], 'явный выбор сильнее догадки');
});

test('чужой id в настройке отбрасывается при чтении', () => {
  const { tpls, store } = setup();
  store.setSetting('templates_on', ['aikido', 'ghost']);
  assert.deepEqual(tpls.enabled(), ['aikido']);
});

test('validateIds: список строк-идентификаторов без повторов', () => {
  assert.deepEqual(validateIds([]), []);
  assert.deepEqual(validateIds(['aikido']), ['aikido']);
  assert.throws(() => validateIds('aikido'), /список/);
  assert.throws(() => validateIds(['A b']), /неверный id/);
  assert.throws(() => validateIds(['a', 'a']), /дважды/);
  assert.throws(() => validateIds(Array.from({ length: 21 }, (_, i) => `t${i}`)), /список/);
});

test('экспорт и импорт переносят выбор шаблонов; кривой список отвергается', () => {
  const { db, store, tpls } = setup();
  tpls.set('aikido', true);
  const data = JSON.parse(JSON.stringify(exportData(db)));
  assert.deepEqual(data.settings.templates_on, ['aikido']);
  const other = openDb(':memory:');
  importData(other, data);
  assert.deepEqual(createTemplates(createStore(other), loadPack(raw())).enabled(), ['aikido']);
  const bad = JSON.parse(JSON.stringify(data));
  bad.settings.templates_on = [1];
  assert.throws(() => importData(openDb(':memory:'), bad), /Файл не подходит/);
});
