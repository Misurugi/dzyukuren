'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, createStore } = require('../core/store');
const { loadPack } = require('../core/tree');
const P = require('../core/paths');
const { createOnboarding } = require('../core/onboarding');
const { createAchievements } = require('../core/achievements');
const { createHabitService } = require('../core/habitService');
const { createRegress } = require('../core/regressService');
const { createProgress } = require('../core/progress');
const { buildState } = require('../core/view');
const { exportData, importData } = require('../core/exchange');

const pack = loadPack(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8')));
const branches = pack.branches;
const ids = branches.map((b) => b.id);
const clone = (o) => JSON.parse(JSON.stringify(o));
const good = () => clone(P.EXAMPLE);
const mk = () => { const db = openDb(':memory:'); const store = createStore(db); return { db, store, paths: P.createPaths(store, pack) }; };
const bad = (mut, re) => { const d = good(); mut(d); assert.throws(() => P.normalizeDoc(d, ids), re); };

test('пример из запроса сам проходит проверку', () => {
  const rec = P.normalizeDoc(good(), ids);
  assert.equal(rec.name, 'Испанский с нуля');
  assert.equal(rec.disciplines[0].nodes.length, 3);
  assert.deepEqual(rec.tasks, ['Выбрать учебник', 'Найти партнёра для разговора']);
  assert.equal(P.check(JSON.stringify(good()), branches).ok, true);
});

test('название, допущения и дела: тип, длина, теги, ссылки', () => {
  bad((d) => { d.name = ''; }, /Название Пути/);
  bad((d) => { d.name = 'я'.repeat(61); }, /длиннее 60/);
  bad((d) => { d.name = 'Путь <b>1</b>'; }, /теги/);
  bad((d) => { d.name = 'Смотри https://evil.example'; }, /ссылки/);
  bad((d) => { d.name = 'Путь www.evil.example'; }, /ссылки/);
  bad((d) => { d.name = 5; }, /ожидался текст/);
  bad((d) => { d.assumptions = 'x'; }, /Допущения/);
  bad((d) => { d.assumptions = Array(11).fill('а'); }, /до 10/);
  bad((d) => { d.assumptions = ['я'.repeat(301)]; }, /длиннее 300/);
  bad((d) => { d.tasks = Array.from({ length: 31 }, (_, i) => `дело ${i}`); }, /до 30/);
  bad((d) => { d.tasks = ['я'.repeat(121)]; }, /длиннее 120/);
  bad((d) => { d.name = 'a\u0001b'; }, /управляющие/);
  bad((d) => { d.format = 'dzy-path/9'; }, /не подходит/);
  assert.throws(() => P.normalizeDoc(null, ids), /объект/);
  assert.throws(() => P.normalizeDoc([], ids), /объект/);
});

test('дела: дубли без учёта регистра схлопываются, пустые отвергаются', () => {
  const d = good(); d.tasks = ['Купить', 'купить', 'Другое'];
  assert.deepEqual(P.normalizeDoc(d, ids).tasks, ['Купить', 'Другое']);
  bad((x) => { x.tasks = ['  ']; }, /пусто/);
});

test('дисциплины: число, ветка, пустые узлы', () => {
  bad((d) => { d.disciplines = []; }, /нет дисциплин/);
  bad((d) => { delete d.disciplines; }, /нет дисциплин/);
  bad((d) => { d.disciplines = Array.from({ length: 6 }, (_, i) => ({ name: `Д${i}`, branch: 'int', nodes: [{ key: `k${i}`, title: `Узел ${i}`, xp: 10, cond: { type: 'once', text: 'сделать' } }] })); }, /больше 5/);
  bad((d) => { d.disciplines[0].branch = 'xyz'; }, /ветка/);
  bad((d) => { d.disciplines[0].nodes = []; }, /нет узлов/);
  bad((d) => { d.disciplines[0] = 7; }, /ожидался объект/);
  bad((d) => { d.disciplines[0].name = ''; }, /название/);
});

test('узлы: ключ, название, родители, xp', () => {
  bad((d) => { d.disciplines[0].nodes[0].key = 'Неверный ключ'; }, /key/);
  bad((d) => { d.disciplines[0].nodes[1].key = 'a1'; }, /повторяется/);
  bad((d) => { d.disciplines[0].nodes[1].title = 'алфавит и чтение'; }, /повторяется/);
  bad((d) => { d.disciplines[0].nodes[0].title = ''; }, /название/);
  bad((d) => { d.disciplines[0].nodes[0].title = 'я'.repeat(81); }, /длиннее 80/);
  bad((d) => { d.disciplines[0].nodes[1].parents = ['нет']; }, /parents/);
  bad((d) => { d.disciplines[0].nodes[1].parents = ['a2']; }, /parents/);
  bad((d) => { d.disciplines[0].nodes[2].parents = ['a1', 'a1']; }, /дважды/);
  bad((d) => { d.disciplines[0].nodes[2].parents = ['a1', 'a2', 'a1', 'a2', 'a1']; }, /parents/);
  bad((d) => { d.disciplines[0].nodes[0].xp = -1; }, /xp/);
  bad((d) => { d.disciplines[0].nodes[0].xp = 1001; }, /xp/);
  bad((d) => { d.disciplines[0].nodes[0].xp = 1.5; }, /xp/);
  bad((d) => { d.disciplines[0].nodes[0].xp = '10'; }, /xp/);
  bad((d) => { d.disciplines[0].nodes[0] = null; }, /ожидался объект/);
  bad((d) => { d.disciplines[0].nodes[2].rec = '<script>'; }, /теги/);
});

test('родитель из другой дисциплины не принимается', () => {
  const d = good();
  d.disciplines.push({ name: 'Танго', branch: 'dex', nodes: [{ key: 'z1', title: 'Шаги', parents: ['a1'], xp: 10, cond: { type: 'once', text: 'шаги' } }] });
  assert.throws(() => P.normalizeDoc(d, ids), /parents/);
});

test('цикл в родителях отвергается общим валидатором дерева', () => {
  const d = good();
  d.disciplines[0].nodes[0].parents = ['a3'];
  const c = P.check(JSON.stringify(d), branches);
  assert.equal(c.ok, false);
  assert.match(c.message, /цикл/);
});

test('лимит узлов: больше 60 отвергается', () => {
  const nodes = Array.from({ length: 61 }, (_, i) => ({ key: `k${i}`, title: `Узел ${i}`, parents: [], xp: 5, cond: { type: 'once', text: 'ok' } }));
  const d = { name: 'Большой', disciplines: [{ name: 'А', branch: 'int', nodes }] };
  assert.throws(() => P.normalizeDoc(d, ids), /больше 60/);
  d.disciplines[0].nodes = nodes.slice(0, 60);
  assert.doesNotThrow(() => P.normalizeDoc(d, ids));
});

test('условия: четыре вида и их поля', () => {
  const c = (cond) => { const d = good(); d.disciplines[0].nodes[0].cond = cond; return d; };
  assert.doesNotThrow(() => P.normalizeDoc(c({ type: 'once', text: 'ок' }), ids));
  assert.doesNotThrow(() => P.normalizeDoc(c({ type: 'sum', need: 10, unit: 'раз', window: { unit: 'month', n: 3 }, text: 'ок' }), ids));
  assert.doesNotThrow(() => P.normalizeDoc(c({ type: 'sum', need: 10, unit: 'раз', text: 'ок' }), ids));
  assert.doesNotThrow(() => P.normalizeDoc(c({ type: 'streak', n: 7, unit: 'week', text: 'ок' }), ids));
  assert.doesNotThrow(() => P.normalizeDoc(c({ type: 'record', need: 50, unit: 'раз', text: 'ок' }), ids));
  assert.throws(() => P.normalizeDoc(c(null), ids), /нет условия/);
  assert.throws(() => P.normalizeDoc(c({ type: 'balance', text: 'ок' }), ids), /тип условия/);
  assert.throws(() => P.normalizeDoc(c({ type: 'habit_streak', text: 'ок' }), ids), /тип условия/);
  assert.throws(() => P.normalizeDoc(c({ type: 'once' }), ids), /текст условия/);
  assert.throws(() => P.normalizeDoc(c({ type: 'sum', need: 0, unit: 'раз', text: 'ок' }), ids), /need/);
  assert.throws(() => P.normalizeDoc(c({ type: 'sum', need: 5, unit: '', text: 'ок' }), ids), /unit/);
  assert.throws(() => P.normalizeDoc(c({ type: 'sum', need: 5, unit: 'раз раз', text: 'ок' }), ids), /unit/);
  assert.throws(() => P.normalizeDoc(c({ type: 'sum', need: 5, unit: 'раз', window: { unit: 'year', n: 1 }, text: 'ок' }), ids), /окно/);
  assert.throws(() => P.normalizeDoc(c({ type: 'sum', need: 5, unit: 'раз', window: { unit: 'day', n: 0 }, text: 'ок' }), ids), /окно/);
  assert.throws(() => P.normalizeDoc(c({ type: 'sum', need: 5, unit: 'раз', window: { unit: 'month', n: 121 }, text: 'ок' }), ids), /окно/);
  assert.doesNotThrow(() => P.normalizeDoc(c({ type: 'sum', need: 5, unit: 'раз', window: { unit: 'month', n: 120 }, text: 'ок' }), ids));
  assert.throws(() => P.normalizeDoc(c({ type: 'streak', n: 1, unit: 'day', text: 'ок' }), ids), /серии/);
  assert.throws(() => P.normalizeDoc(c({ type: 'streak', n: 5, unit: 'hour', text: 'ок' }), ids), /единица серии/);
  assert.throws(() => P.normalizeDoc(c({ type: 'record', need: -1, unit: 'раз', text: 'ок' }), ids), /need/);
  assert.throws(() => P.normalizeDoc(c({ type: 'once', text: 'я'.repeat(401) }), ids), /длиннее 400/);
});

test('извлечение JSON: чистый, в блоке, среди пояснений, со скобками в строках', () => {
  const j = JSON.stringify(good());
  assert.ok(P.extractJson(j).doc);
  assert.ok(P.extractJson('Вот ваш план:\n```json\n' + j + '\n```\nУдачи!').doc);
  assert.ok(P.extractJson('Конечно! ' + j + ' Надеюсь, подойдёт.').doc);
  const tricky = good(); tricky.name = 'Путь } странный { "x"';
  assert.equal(P.extractJson('Текст ' + JSON.stringify(tricky) + ' ещё').doc.name, 'Путь } странный { "x"');
  assert.equal(P.extractJson('﻿' + j).doc.format, 'dzy-path/1');
  assert.equal(P.extractJson('просто текст без json').error, 'no-json');
  assert.equal(P.extractJson('').error, 'empty');
  assert.equal(P.extractJson(null).error, 'empty');
  assert.equal(P.extractJson('x'.repeat(P.TEXT_MAX + 1)).error, 'too-long');
  assert.equal(P.extractJson('[1,2,3]').error, 'no-json', 'массив не объект Пути');
});

test('check: понятные ответы для окна', () => {
  assert.deepEqual([P.check('', branches).ok, P.check('', branches).needConvert], [false, false]);
  const t = P.check('Вот план: 1) учить слова 2) ходить на танго', branches);
  assert.equal(t.ok, false); assert.equal(t.needConvert, true);
  const broken = P.check('{"name":"x","disciplines":[]}', branches);
  assert.equal(broken.ok, false); assert.equal(broken.needConvert, false); assert.match(broken.message, /нет дисциплин/);
  const ok = P.check(JSON.stringify(good()), branches);
  assert.equal(ok.ok, true); assert.equal(ok.record.disciplines[0].nodes.length, 3);
  assert.equal(P.check('x'.repeat(P.TEXT_MAX + 1), branches).ok, false);
});

test('запросы: правила, пример, справочник, пустой и длинный отвергаются', () => {
  const t = P.buildPrompt('  выучить   испанский  ', branches);
  assert.match(t, /не задавай уточняющих вопросов/);
  assert.match(t, /assumptions/);
  assert.match(t, /Запрос человека:\nвыучить испанский\n/);
  assert.match(t, /"format": "dzy-path\/1"/);
  assert.match(t, /Справочник:/);
  for (const b of branches) assert.ok(t.includes(b.id));
  assert.throws(() => P.buildPrompt('   ', branches), /Опиши/);
  assert.throws(() => P.buildPrompt(null, branches), /Опиши/);
  assert.throws(() => P.buildPrompt('я'.repeat(P.REQUEST_MAX + 1), branches), /длиннее/);
  const c = P.buildConvertPrompt('1) слова 2) танго', branches);
  assert.match(c, /План:\n1\) слова 2\) танго/);
  assert.match(c, /Пример ответа/);
  assert.throws(() => P.buildConvertPrompt('', branches), /Вставь/);
  assert.throws(() => P.buildConvertPrompt('x'.repeat(P.TEXT_MAX + 1), branches), /длинный/);
});

test('добавление: Путь сохраняется, id и дела назначает приложение', () => {
  const { paths } = mk();
  const id = paths.add(JSON.stringify(good()));
  const [p] = paths.list();
  assert.equal(p.id, id);
  assert.equal(p.name, 'Испанский с нуля');
  assert.deepEqual(p.tasks.map((t) => [t.id, t.t, t.done]), [['t1', 'Выбрать учебник', false], ['t2', 'Найти партнёра для разговора', false]]);
  const second = good(); second.name = 'Танго';
  second.disciplines[0].nodes.forEach((n) => { n.key = `x${n.key}`; n.parents = n.parents.map((k) => `x${k}`); n.title = `Т ${n.title}`; });
  assert.notEqual(paths.add(JSON.stringify(second)), id);
  assert.equal(paths.list().length, 2);
});

test('добавление: дубль названия, лимит 10 Путей, ответ без формата', () => {
  const { paths } = mk();
  paths.add(JSON.stringify(good()));
  const dup = good(); dup.name = 'ИСПАНСКИЙ С НУЛЯ';
  assert.throws(() => paths.add(JSON.stringify(dup)), /уже добавлен/);
  assert.throws(() => paths.add('просто текст'), /нет JSON/);
  for (let i = 0; i < 9; i++) { const d = good(); d.name = `Путь ${i}`; paths.add(JSON.stringify(d)); }
  const extra = good(); extra.name = 'Лишний';
  assert.throws(() => paths.add(JSON.stringify(extra)), /не больше 10/);
});

test('узлы Путей: id с префиксом пака, родители переписаны, в общих ветках, помечены нейросетью', () => {
  const { paths } = mk();
  const id = paths.add(JSON.stringify(good()));
  const nodes = paths.nodes();
  assert.deepEqual(nodes.map((n) => n.id), [`${id}.a1`, `${id}.a2`, `${id}.a3`]);
  assert.deepEqual(nodes[1].parents, [`${id}.a1`]);
  assert.ok(nodes.every((n) => n.branch === 'int' && n.kind === 'node' && n.ai === true && n.pack === id));
  assert.match(nodes[2].rec, /сверь со специалистом/);
  assert.equal(nodes[0].conds[0].type, 'once');
  assert.equal(nodes[0].icon, '◆', 'значок назначает приложение, не нейросеть');
});

test('идентификаторы Путей не повторяются после удаления', () => {
  const { paths } = mk();
  const a = paths.add(JSON.stringify(good()));
  paths.remove(a);
  assert.deepEqual(paths.list(), []);
  assert.deepEqual(paths.nodes(), []);
  assert.notEqual(paths.add(JSON.stringify(good())), a);
  assert.throws(() => paths.remove('pzz'), /нет/);
});

test('дела: добавить, отметить, удалить; дубль, пустое, лимит 100, чужой id', () => {
  const { paths } = mk();
  const id = paths.add(JSON.stringify(good()));
  paths.addTask(id, '  Скачать приложение  ');
  let p = paths.list()[0];
  assert.equal(p.tasks.at(-1).t, 'Скачать приложение');
  assert.equal(p.tasks.at(-1).id, 't3');
  assert.throws(() => paths.addTask(id, 'скачать ПРИЛОЖЕНИЕ'), /уже есть/);
  assert.throws(() => paths.addTask(id, '   '), /пусто/);
  assert.throws(() => paths.addTask(id, 'я'.repeat(121)), /длиннее/);
  assert.throws(() => paths.addTask(id, 'смотри <b>'), /теги/);
  assert.throws(() => paths.addTask('pzz', 'x'), /нет/);
  paths.toggleTask(id, 't1');
  assert.equal(paths.list()[0].tasks[0].done, true);
  paths.toggleTask(id, 't1');
  assert.equal(paths.list()[0].tasks[0].done, false);
  assert.throws(() => paths.toggleTask(id, 'tzz'), /нет/);
  paths.removeTask(id, 't2');
  assert.equal(paths.list()[0].tasks.some((t) => t.id === 't2'), false);
  assert.throws(() => paths.removeTask(id, 't2'), /нет/);
  paths.addTask(id, 'Новое после удаления');
  p = paths.list()[0];
  assert.equal(new Set(p.tasks.map((t) => t.id)).size, p.tasks.length, 'id дел не повторяются');
  for (let i = p.tasks.length; i < 100; i++) paths.addTask(id, `Дело номер ${i}`);
  assert.throws(() => paths.addTask(id, 'Сто первое'), /не больше 100/);
});

test('чтение терпимое: битый Путь отбрасывается, остальные живут; мусор вместо списка; пустой Путь (в сборке) жив', () => {
  const { paths, store } = mk();
  paths.add(JSON.stringify(good()));
  const ok = paths.list()[0];
  store.setSetting('paths', [ok, { id: 'p9', name: 'Битый', disciplines: 'нет', tasks: [], seq: 0 }, { ...clone(ok), id: 'pq', name: 'Чужая ветка', disciplines: [{ ...clone(ok.disciplines[0]), branch: 'ghost' }] }]);
  assert.deepEqual(paths.list().map((p) => p.id), [ok.id]);
  store.setSetting('paths', [ok, { id: 'pa', name: 'Черновик', disciplines: [], tasks: [], seq: 0 }]);
  assert.deepEqual(paths.list().map((p) => p.id), [ok.id, 'pa'], 'Путь без дисциплин — легальный черновик ручной сборки');
  store.setSetting('paths', 'мусор');
  assert.deepEqual(paths.list(), []);
});

test('validateList: повторы, лимит, битая запись', () => {
  const { paths } = mk();
  paths.add(JSON.stringify(good()));
  const rec = paths.list()[0];
  assert.doesNotThrow(() => P.validateList([rec]));
  assert.throws(() => P.validateList('x'), /список/);
  assert.throws(() => P.validateList([rec, rec]), /повторный id|повторяется/);
  assert.throws(() => P.validateList([rec, { ...clone(rec), id: 'p2' }]), /повторяется/);
  assert.throws(() => P.validateList([rec, { ...clone(rec), name: 'Другое название' }]), /повторный id/);
  assert.throws(() => P.validateList([{ ...clone(rec), id: 'ЛОЖЬ' }]), /id/);
  assert.throws(() => P.validateList([{ ...clone(rec), tasks: 'x' }]), /дел/);
  assert.throws(() => P.validateList([{ ...clone(rec), seq: -1 }]), /счётчик/);
  assert.throws(() => P.validateList(Array.from({ length: 11 }, (_, i) => ({ ...clone(rec), id: `p${i}`, name: `П${i}` }))), /до 10/);
  const withBadTask = clone(rec); withBadTask.tasks[0].done = 'нет';
  assert.throws(() => P.validateList([withBadTask]), /Дело/);
  const dupTask = clone(rec); dupTask.tasks[1].t = dupTask.tasks[0].t;
  assert.throws(() => P.validateList([dupTask]), /повторяется/);
});

const habits = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'habits.json'), 'utf8')).habits;
function stateWith(store, paths) {
  const hab = createHabitService(store, habits);
  const reg = createRegress(store, hab);
  const act = { ...pack, nodes: pack.nodes.filter((n) => !n.tpl).concat(paths.nodes()) };
  const prog = createProgress(store, act, {}, () => Date.now(), hab, reg);
  return { prog, state: () => buildState({ pack: act, res: prog.sync(), habitSvc: hab, regress: reg, store, onboarding: createOnboarding(store, ids), achievements: createAchievements(store, pack), paths: paths.list() }) };
}

test('окно: Пути приходят списком с числами, узлы Пути помечены и привязаны к своему Пути', () => {
  const { store, paths } = mk();
  const id = paths.add(JSON.stringify(good()));
  const s = stateWith(store, paths).state();
  assert.deepEqual(s.paths.map((p) => [p.id, p.name, p.nodes, p.disciplines.length, p.tasks.length]), [[id, 'Испанский с нуля', 3, 1, 2]]);
  const mine = s.nodes.filter((n) => n.ai);
  assert.equal(mine.length, 3);
  assert.ok(mine.every((n) => n.path === id && n.custom === false && Number.isFinite(n.x) && Number.isFinite(n.y)));
  assert.ok(s.nodes.filter((n) => !n.ai).every((n) => n.path === null));
  assert.equal(mine.find((n) => n.title === 'Алфавит и чтение').status, 'available');
  assert.equal(mine.find((n) => n.title === '100 слов').status, 'locked');
  assert.doesNotThrow(() => JSON.stringify(s));
});

test('узел Пути осваивается как обычный: опыт идёт в уровень, после удаления Пути опыт уходит, а запись остаётся', () => {
  const { store, paths } = mk();
  const id = paths.add(JSON.stringify(good()));
  const env = stateWith(store, paths);
  store.markNode(`${id}.a1`, 1);
  const s = env.state();
  assert.equal(s.nodes.find((n) => n.id === `${id}.a1`).status, 'mastered');
  assert.equal(s.level.xp, 40);
  assert.equal(s.nodes.find((n) => n.id === `${id}.a2`).status, 'available');
  paths.remove(id);
  const s2 = stateWith(store, paths).state();
  assert.equal(s2.level.xp, 0);
  assert.ok(store.getMastered().has(`${id}.a1`), 'запись об освоении осталась');
});

test('экспорт и импорт переносят Пути и счётчик; кривой Путь отвергается', () => {
  const { db, store, paths } = mk();
  paths.add(JSON.stringify(good()));
  paths.toggleTask(paths.list()[0].id, 't1');
  const data = JSON.parse(JSON.stringify(exportData(db)));
  assert.equal(data.settings.paths.length, 1);
  assert.equal(data.settings.path_seq, 1);
  const other = openDb(':memory:');
  importData(other, data);
  const p2 = P.createPaths(createStore(other), pack);
  assert.equal(p2.list()[0].name, 'Испанский с нуля');
  assert.equal(p2.list()[0].tasks[0].done, true);
  assert.equal(p2.nodes().length, 3);
  const bad1 = JSON.parse(JSON.stringify(data)); bad1.settings.paths[0].disciplines = 'нет';
  assert.throws(() => importData(openDb(':memory:'), bad1), /Файл не подходит/);
  const draft = JSON.parse(JSON.stringify(data)); draft.settings.paths.push({ id: 'p9', name: 'Черновик', disciplines: [], tasks: [], seq: 0, node_seq: 0 });
  assert.doesNotThrow(() => importData(openDb(':memory:'), draft), 'пустой Путь (ручная сборка) переносится');
  const bad2 = JSON.parse(JSON.stringify(data)); bad2.settings.path_seq = -3;
  assert.throws(() => importData(openDb(':memory:'), bad2), /Файл не подходит/);
  const badSeq = JSON.parse(JSON.stringify(data)); badSeq.settings.paths[0].node_seq = -1;
  assert.throws(() => importData(openDb(':memory:'), badSeq), /Файл не подходит/);
  void store;
});

test('ручной Путь: создаётся пустым, набирается дисциплинами и навыками, id не пересекаются с нейросетевыми', () => {
  const { paths } = mk();
  const id = paths.create('  Мой путь  ');
  assert.equal(paths.list()[0].name, 'Мой путь');
  assert.deepEqual(paths.list()[0].disciplines, []);
  assert.deepEqual(paths.nodes(), [], 'пустой Путь не даёт узлов в дерево');
  assert.throws(() => paths.create('мой ПУТЬ'), /уже есть/);
  assert.throws(() => paths.create('   '), /пусто/);
  assert.throws(() => paths.create('Путь <b>'), /теги/);
  paths.addDiscipline(id, { name: 'База', branch: 'int' });
  paths.addDiscipline(id, { name: 'Тело', branch: 'dex' });
  assert.throws(() => paths.addDiscipline(id, { name: 'Призрак', branch: 'ghost' }), /ветка/);
  assert.throws(() => paths.addDiscipline(id, { name: '' }), /пусто/);
  assert.throws(() => paths.addDiscipline('pzz', { name: 'X', branch: 'int' }), /нет/);
  const ai = paths.add(JSON.stringify(good()));
  const k1 = paths.addNode(id, 0, { title: 'Первый', xp: 10, cond: { type: 'once', text: 'сделать раз' } });
  const k2 = paths.addNode(id, 0, { title: 'Второй', xp: 20, parents: [k1], cond: { type: 'sum', need: 5, unit: 'раз', text: 'пять раз' }, rec: 'по чуть-чуть' });
  assert.equal(k1, 'u1');
  assert.equal(k2, 'u2');
  const mine = paths.nodes().filter((n) => n.pack === id);
  assert.deepEqual(mine.map((n) => n.id), [`${id}.u1`, `${id}.u2`]);
  assert.deepEqual(mine[1].parents, [`${id}.u1`]);
  assert.ok(mine.every((n) => n.ai === false), 'свои навыки без пометки нейросети');
  assert.equal(mine[1].rec, 'по чуть-чуть', 'у своего навыка рекомендация без предупреждения о нейросети');
  assert.ok(paths.nodes().some((n) => n.pack === ai && n.ai === true), 'навыки нейросети помечены по-прежнему');
});

test('навык: валидация полей, дубли названий, родители только своей дисциплины', () => {
  const { paths } = mk();
  const id = paths.create('П');
  paths.addDiscipline(id, { name: 'А', branch: 'int' });
  paths.addDiscipline(id, { name: 'Б', branch: 'dex' });
  const k1 = paths.addNode(id, 0, { title: 'Раз', xp: 0, cond: { type: 'once', text: 'x' } });
  assert.throws(() => paths.addNode(id, 1, { title: 'Два', xp: 5, parents: [k1], cond: { type: 'once', text: 'x' } }), /parents/, 'родитель из другой дисциплины');
  assert.throws(() => paths.addNode(id, 0, { title: 'РАЗ', xp: 5, cond: { type: 'once', text: 'x' } }), /повторяется/, 'дубль названия по всему Пути');
  assert.throws(() => paths.addNode(id, 0, { title: 'Два', xp: 1.5, cond: { type: 'once', text: 'x' } }), /xp/);
  assert.throws(() => paths.addNode(id, 0, { title: 'Два', xp: 5, cond: { type: 'balance', text: 'x' } }), /тип условия/);
  assert.throws(() => paths.addNode(id, 0, { title: 'Два', xp: 5, cond: { type: 'once', text: 'x' }, rec: 'смотри https://x' }), /ссылки/);
  assert.throws(() => paths.addNode(id, 9, { title: 'Два', xp: 5, cond: { type: 'once', text: 'x' } }), /дисциплины нет/);
  assert.equal(paths.list()[0].disciplines[0].nodes.length, 1, 'неудачные добавления ничего не сохранили');
});

test('правка навыка: поля меняются, ключ и освоение на месте; цикл в родителях откатывается', () => {
  const { store, paths } = mk();
  const id = paths.create('П');
  paths.addDiscipline(id, { name: 'А', branch: 'int' });
  const k1 = paths.addNode(id, 0, { title: 'Первый', xp: 10, cond: { type: 'once', text: 'раз' } });
  const k2 = paths.addNode(id, 0, { title: 'Второй', xp: 20, parents: [k1], cond: { type: 'once', text: 'два' } });
  store.markNode(`${id}.${k1}`, 1);
  stateWith(store, paths).state(); // sync: отметка → «освоено» в node_state
  paths.editNode(id, 0, k1, { title: 'Первый и главный', xp: 50, cond: { type: 'sum', need: 3, unit: 'раз', text: 'три раза' }, rec: 'моё' });
  let n1 = paths.list()[0].disciplines[0].nodes[0];
  assert.deepEqual([n1.key, n1.title, n1.xp, n1.cond.type, n1.rec], [k1, 'Первый и главный', 50, 'sum', 'моё']);
  assert.equal(stateWith(store, paths).state().nodes.find((n) => n.id === `${id}.${k1}`).status, 'mastered', 'освоение пережило правку');
  paths.editNode(id, 0, k1, { rec: '' });
  assert.equal(paths.list()[0].disciplines[0].nodes[0].rec, undefined, 'рекомендация снята пустой строкой');
  assert.throws(() => paths.editNode(id, 0, k1, { parents: [k2] }), /цикл/);
  n1 = paths.list()[0].disciplines[0].nodes[0];
  assert.deepEqual(n1.parents, [], 'после отката родители прежние');
  assert.throws(() => paths.editNode(id, 0, k1, { xp: -1 }), /xp/);
  assert.throws(() => paths.editNode(id, 0, 'uzz', { title: 'X' }), /навыка нет/);
  paths.editNode(id, 0, k2, { parents: [] });
  assert.deepEqual(paths.list()[0].disciplines[0].nodes[1].parents, []);
});

test('удаление: навык чистит ссылки в родителях соседей, дисциплина уносит навыки, освоение остаётся сиротой', () => {
  const { store, paths } = mk();
  const id = paths.create('П');
  paths.addDiscipline(id, { name: 'А', branch: 'int' });
  paths.addDiscipline(id, { name: 'Б', branch: 'dex' });
  const k1 = paths.addNode(id, 0, { title: 'Первый', xp: 10, cond: { type: 'once', text: 'раз' } });
  const k2 = paths.addNode(id, 0, { title: 'Второй', xp: 20, parents: [k1], cond: { type: 'once', text: 'два' } });
  store.markNode(`${id}.${k1}`, 1);
  stateWith(store, paths).state(); // sync: отметка → «освоено» в node_state
  paths.removeNode(id, 0, k1);
  assert.deepEqual(paths.list()[0].disciplines[0].nodes.map((n) => [n.key, n.parents]), [[k2, []]]);
  assert.ok(store.getMastered().has(`${id}.${k1}`), 'запись об освоении осталась');
  assert.equal(stateWith(store, paths).state().level.xp, 0, 'опыта за удалённый навык нет, как при удалении Пути');
  assert.throws(() => paths.removeNode(id, 0, k1), /навыка нет/);
  paths.removeDiscipline(id, 1);
  assert.equal(paths.list()[0].disciplines.length, 1);
  paths.removeDiscipline(id, 0);
  assert.deepEqual(paths.nodes(), []);
  assert.throws(() => paths.removeDiscipline(id, 0), /дисциплины нет/);
});

test('ключ ручного навыка не сталкивается с ключом, который придумала нейросеть', () => {
  const { paths } = mk();
  const d = good();
  d.disciplines[0].nodes[0].key = 'u1';
  d.disciplines[0].nodes[1].parents = ['u1'];
  const id = paths.add(JSON.stringify(d));
  const k = paths.addNode(id, 0, { title: 'Ручной', xp: 5, cond: { type: 'once', text: 'x' } });
  assert.equal(k, 'u2', 'u1 занят нейросетью — ручной навык получил u2');
  assert.deepEqual(paths.nodes().map((n) => n.id), [`${id}.u1`, `${id}.a2`, `${id}.a3`, `${id}.u2`]);
});

test('перенос навыка между дисциплинами: ключ и освоение на месте, связи сняты с обеих сторон', () => {
  const { store, paths } = mk();
  const id = paths.create('П');
  paths.addDiscipline(id, { name: 'А', branch: 'int' });
  paths.addDiscipline(id, { name: 'Б', branch: 'dex' });
  const k1 = paths.addNode(id, 0, { title: 'Первый', xp: 10, cond: { type: 'once', text: 'раз' } });
  const k2 = paths.addNode(id, 0, { title: 'Второй', xp: 20, parents: [k1], cond: { type: 'once', text: 'два' } });
  const k3 = paths.addNode(id, 1, { title: 'Третий', xp: 5, cond: { type: 'once', text: 'три' } });
  const k4 = paths.addNode(id, 0, { title: 'Четвёртый', xp: 5, parents: [k2], cond: { type: 'once', text: 'четыре' } });
  store.markNode(`${id}.${k1}`, 1);
  stateWith(store, paths).state();
  paths.moveNode(id, 0, k2, 1);
  let p = paths.list()[0];
  assert.deepEqual(p.disciplines[0].nodes.map((n) => [n.key, n.parents]), [[k1, []], [k4, []]], 'у оставшегося снята ссылка на перенесённый');
  assert.deepEqual(p.disciplines[1].nodes.map((n) => [n.key, n.parents]), [[k3, []], [k2, []]], 'у перенесённого родители сняты, он в конце новой дисциплины');
  paths.moveNode(id, 0, k1, 1);
  p = paths.list()[0];
  assert.deepEqual(p.disciplines[0].nodes.map((n) => n.key), [k4]);
  assert.deepEqual(p.disciplines[1].nodes.map((n) => n.key), [k3, k2, k1]);
  assert.equal(stateWith(store, paths).state().nodes.find((n) => n.id === `${id}.${k1}`).status, 'mastered', 'освоение пережило перенос');
  assert.equal(stateWith(store, paths).state().nodes.find((n) => n.id === `${id}.${k1}`).branch, 'dex', 'ветка новой дисциплины');
  paths.moveNode(id, 1, k3, 1);
  assert.deepEqual(paths.list()[0].disciplines[1].nodes.map((n) => n.key), [k3, k2, k1], 'перенос в ту же дисциплину — без изменений, порядок тот же');
  assert.throws(() => paths.moveNode(id, 1, 'uzz', 0), /навыка нет/);
  assert.throws(() => paths.moveNode(id, 1, k1, 9), /дисциплины нет/);
  assert.throws(() => paths.moveNode('pzz', 0, k1, 0), /Пути нет/);
});

test('лимиты ручного Пути: 5 дисциплин, 60 навыков, 10 Путей', () => {
  const { paths } = mk();
  const id = paths.create('П');
  for (let i = 0; i < 5; i++) paths.addDiscipline(id, { name: `Д${i}`, branch: 'int' });
  assert.throws(() => paths.addDiscipline(id, { name: 'Шестая', branch: 'int' }), /не больше 5/);
  for (let i = 0; i < 60; i++) paths.addNode(id, 0, { title: `Навык ${i}`, xp: 1, cond: { type: 'once', text: 'x' } });
  assert.throws(() => paths.addNode(id, 0, { title: 'Лишний', xp: 1, cond: { type: 'once', text: 'x' } }), /не больше 60/);
  for (let i = 0; i < 9; i++) paths.create(`Путь ${i}`);
  assert.throws(() => paths.create('Одиннадцатый'), /не больше 10/);
});
