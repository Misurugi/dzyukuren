'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../core/tree');

const t = (s) => new Date(s.includes('T') ? s : `${s}T12:00:00`).getTime(); // локальное время
const raw = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

// Мини-пак: корень -> a -> b; a и b на разных условиях.
const mini = (conds = {}) => T.loadPack({
  format: 'dzy-pack/1', id: 'm', name: 'Мини', version: 1,
  branches: [{ id: 'x', name: 'Ветка', color: '#aabbcc' }],
  nodes: [
    { id: 'r', branch: 'x', kind: 'root', title: 'Корень', icon: '◆', parents: [], xp: 0, conds: [{ type: 'once', text: 'было' }] },
    { id: 'a', branch: 'x', kind: 'node', title: 'А', icon: '◆', parents: ['r'], xp: 100, conds: conds.a || [{ type: 'once', text: 'отметить' }] },
    { id: 'b', branch: 'x', kind: 'node', title: 'Б', icon: '◆', parents: ['a'], xp: 200, conds: conds.b || [{ type: 'once', text: 'отметить' }] },
  ],
});
const e = (node, ts, extra = {}) => ({ node_id: `m.${node}`, ts: t(ts), kind: 'done', source: 'event', value: null, minutes: null, ...extra });

// ---------- пак ----------
test('поставляемый branches.json проходит валидатор, id получают префикс пака', () => {
  const p = T.loadPack(raw());
  assert.equal(p.nodes.length, 47);
  assert.equal(p.branches.length, 5);
  assert.ok(p.nodes.every((n) => n.id.startsWith('warrior.') && n.parents.every((x) => x.startsWith('warrior.'))));
  assert.equal(p.nodes.filter((n) => n.kind === 'root').length, 8);
});

test('валидатор пака отвергает мусор', () => {
  const bad = {
    'не тот формат': (p) => { p.format = 'x'; },
    'id пака с заглавными': (p) => { p.id = 'War'; },
    'нет названия пака': (p) => { p.name = ''; },
    'нет веток': (p) => { p.branches = []; },
    'цвет ветки не hex': (p) => { p.branches[0].color = 'red'; },
    'повтор id ветки': (p) => { p.branches.push({ ...p.branches[0] }); },
    'повтор id узла': (p) => { p.nodes.push({ ...p.nodes[0] }); },
    'узел без ветки': (p) => { p.nodes[3].branch = 'zzz'; },
    'родитель не найден': (p) => { p.nodes[5].parents = ['nope']; },
    'сам себе родитель': (p) => { p.nodes[5].parents = [p.nodes[5].id]; },
    'XP отрицательный': (p) => { p.nodes.find((n) => n.kind === 'node').xp = -1; },
    'XP больше 1000': (p) => { p.nodes.find((n) => n.kind === 'node').xp = 1001; },
    'у корня XP не 0': (p) => { p.nodes.find((n) => n.kind === 'root').xp = 5; },
    'вид узла неизвестен': (p) => { p.nodes[0].kind = 'boss'; },
    'нет условий': (p) => { p.nodes[0].conds = []; },
    'тип условия неизвестен': (p) => { p.nodes[0].conds = [{ type: 'magic', text: 'x' }]; },
    'условие без текста': (p) => { p.nodes[0].conds = [{ type: 'once', text: '' }]; },
    'sum без need': (p) => { p.nodes[0].conds = [{ type: 'sum', unit: 'раз', text: 'x' }]; },
    'sum с нулевым need': (p) => { p.nodes[0].conds = [{ type: 'sum', need: 0, unit: 'раз', text: 'x' }]; },
    'sum с кривым окном': (p) => { p.nodes[0].conds = [{ type: 'sum', need: 1, unit: 'раз', window: { unit: 'year', n: 1 }, text: 'x' }]; },
    'серия короче 2': (p) => { p.nodes[0].conds = [{ type: 'streak', n: 1, unit: 'day', text: 'x' }]; },
    'серия в неверных единицах': (p) => { p.nodes[0].conds = [{ type: 'streak', n: 3, unit: 'hour', text: 'x' }]; },
    'привычки пусты': (p) => { p.nodes[0].conds = [{ type: 'habit_streak', n: 3, habits: [], text: 'x' }]; },
    'баланс вне 0–100': (p) => { p.nodes[0].conds = [{ type: 'balance', sphere: 'bond', min: 150, months: 3, text: 'x' }]; },
    'слишком длинный текст': (p) => { p.nodes[0].conds = [{ type: 'once', text: 'я'.repeat(401) }]; },
    'не автопланировать не boolean': (p) => { p.nodes[0].no_auto = 'да'; },
  };
  for (const [name, mut] of Object.entries(bad)) {
    const p = clone(raw());
    mut(p);
    assert.throws(() => T.validatePack(p), /Пак не подходит/, name);
  }
});

test('узел не может быть родителем самому себе (отдельная ошибка, не цикл)', () => {
  const p = clone(raw());
  p.nodes[5].parents = [p.nodes[5].id];
  assert.throws(() => T.validatePack(p), /родитель не найден/);
});

test('цикл в родителях отвергается', () => {
  const p = clone(raw());
  const a = p.nodes.find((n) => n.id === 's1'), b = p.nodes.find((n) => n.id === 's4');
  a.parents = ['s4']; // s4 уже потомок s1
  assert.throws(() => T.validatePack(p), /цикл/);
  assert.ok(b);
});

test('слишком большой пак отвергается', () => {
  const p = clone(raw());
  const n = p.nodes[0];
  while (p.nodes.length <= 300) p.nodes.push({ ...n, id: `z${p.nodes.length}`, parents: [] });
  assert.throws(() => T.validatePack(p), /узлов больше/);
});

// ---------- периоды ----------
test('неделя начинается с понедельника, месяц — календарный', () => {
  // 2026-10-04 — воскресенье, 2026-10-05 — понедельник
  assert.equal(T.weekIdx(t('2026-10-04')), T.weekIdx(t('2026-09-28')));
  assert.equal(T.weekIdx(t('2026-10-05')) - T.weekIdx(t('2026-10-04')), 1);
  assert.equal(T.monthIdx(t('2026-11-01')) - T.monthIdx(t('2026-10-31')), 1);
  assert.equal(T.dayIdx(t('2026-10-02T00:00:00')), T.dayIdx(t('2026-10-02T23:59:00')));
  assert.equal(T.dayIdx(t('2026-10-03')) - T.dayIdx(t('2026-10-02')), 1);
});

test('серия по дням: подряд, с разрывом, сегодня ещё не отмечено', () => {
  const ts = (...d) => d.map((x) => t(x));
  const now = t('2026-10-10T20:00:00');
  assert.equal(T.streakLength(ts('2026-10-10', '2026-10-09', '2026-10-08'), 'day', now), 3);
  assert.equal(T.streakLength(ts('2026-10-09', '2026-10-08'), 'day', now), 2, 'сегодня пусто — серия не рвётся');
  assert.equal(T.streakLength(ts('2026-10-08', '2026-10-07'), 'day', now), 0, 'вчера пусто — серия оборвана');
  assert.equal(T.streakLength(ts('2026-10-10', '2026-10-08'), 'day', now), 1, 'разрыв считается');
  assert.equal(T.streakLength(ts('2026-10-10', '2026-10-10', '2026-10-10'), 'day', now), 1, 'несколько записей за день = один день');
  assert.equal(T.streakLength([], 'day', now), 0);
});

test('серия по неделям и месяцам', () => {
  const now = t('2026-10-10'); // суббота
  const wk = ['2026-10-06', '2026-09-30', '2026-09-23'].map((x) => t(x));
  assert.equal(T.streakLength(wk, 'week', now), 3);
  assert.equal(T.streakLength(wk.slice(1), 'week', now), 2, 'текущая неделя пуста — не рвёт');
  assert.equal(T.streakLength([t('2026-09-23')], 'week', now), 0);
  const mo = ['2026-10-02', '2026-09-15', '2026-08-30'].map((x) => t(x));
  assert.equal(T.streakLength(mo, 'month', now), 3);
  assert.equal(T.streakLength([t('2026-09-15'), t('2026-07-01')], 'month', now), 1);
});

test('начало окна: день, несколько дней, месяцы', () => {
  const now = t('2026-10-10T15:30:00');
  assert.equal(T.windowStart({ unit: 'day', n: 1 }, now), t('2026-10-10T00:00:00'));
  assert.equal(T.windowStart({ unit: 'day', n: 3 }, now), t('2026-10-08T00:00:00'));
  assert.equal(T.windowStart({ unit: 'month', n: 3 }, now), t('2026-07-10T00:00:00'));
  assert.equal(T.windowStart(null, now), 0);
});

// ---------- условия ----------
const cond = (c, node, entries, now = t('2026-10-10')) => T.evalCond(c, node, entries, now, {});
const NODE = { id: 'm.a', conds: [] };

test('sum: окно, единицы, чужие записи и штрафы не считаются', () => {
  const c = { type: 'sum', need: 5, unit: 'раз', window: { unit: 'day', n: 7 }, text: 'x' };
  const log = [e('a', '2026-10-09', { value: 3 }), e('a', '2026-10-10'), e('a', '2026-10-01', { value: 100 }), e('b', '2026-10-10', { value: 50 }),
    e('a', '2026-10-10', { kind: 'penalty', value: 40 })];
  const r = cond(c, NODE, log);
  assert.equal(r.have, 4, '3 + пустое значение как 1; вне окна, чужой узел и штраф не входят');
  assert.equal(r.met, false);
  assert.equal(cond({ ...c, need: 4 }, NODE, log).met, true);
});

test('sum в минутах берёт minutes, а если их нет — value', () => {
  const c = { type: 'sum', need: 30, unit: 'мин', window: null, text: 'x' };
  const log = [e('a', '2026-10-01', { minutes: 20 }), e('a', '2026-10-02', { value: 10 }), e('a', '2026-10-03', { minutes: 5, value: 999 })];
  assert.equal(cond(c, NODE, log).have, 35);
});

test('sum: запись из будущего не считается', () => {
  const c = { type: 'sum', need: 1, unit: 'раз', window: null, text: 'x' };
  assert.equal(cond(c, NODE, [e('a', '2026-10-20')]).have, 0);
});

test('record: лучший подход, а не сумма', () => {
  const c = { type: 'record', need: 15, unit: 'раз', text: 'x' };
  const log = [e('a', '2026-10-01', { value: 8 }), e('a', '2026-10-02', { value: 9 })];
  assert.equal(cond(c, NODE, log).met, false);
  assert.equal(cond(c, NODE, [...log, e('a', '2026-10-03', { value: 15 })]).met, true);
  assert.equal(cond(c, NODE, log).have, 9);
});

test('once: отметка закрывает; событие закрывает только узел с одними once', () => {
  const only = { id: 'm.a', conds: [{ type: 'once', text: 'x' }] };
  const mixed = { id: 'm.a', conds: [{ type: 'once', text: 'x' }, { type: 'sum', need: 9, unit: 'раз', text: 'y' }] };
  const c = { type: 'once', text: 'x' };
  const byEvent = [e('a', '2026-10-01')];
  const byMark = [e('a', '2026-10-01', { source: 'mark' })];
  assert.equal(cond(c, only, byEvent).met, true);
  assert.equal(cond(c, mixed, byEvent).met, false, 'тренировка не должна закрывать «цель мастера»');
  assert.equal(cond(c, mixed, byMark).met, true);
  assert.equal(cond(c, only, []).met, false);
});

test('условия привычек и баланса без поставщика — «ожидает», не выполнено', () => {
  const h = { type: 'habit_streak', habits: ['sleep'], n: 30, text: 'x' };
  assert.deepEqual(cond(h, NODE, []), { met: false, have: 0, need: 30, pending: true });
  const b = { type: 'balance', sphere: 'bond', min: 50, months: 3, text: 'x' };
  assert.equal(cond(b, NODE, []).pending, true);
  const ctx = { habitStreak: (id) => ({ sleep: 31, steps: 12 })[id], balanceHeld: () => 3 };
  const h2 = { ...h, habits: ['sleep', 'steps'] };
  assert.equal(T.evalCond(h2, NODE, [], 0, ctx).have, 12, 'серия по нескольким привычкам — минимум');
  assert.equal(T.evalCond(h2, NODE, [], 0, ctx).met, false);
  assert.equal(T.evalCond(b, NODE, [], 0, ctx).met, true);
});

// ---------- освоение ----------
test('освоение идёт от корня вниз: закрытый родитель блокирует ребёнка, даже если его условия выполнены', () => {
  const p = mini();
  const log = [e('a', '2026-10-05', { source: 'mark' }), e('b', '2026-10-05', { source: 'mark' })];
  const r = T.evaluate(p, log, new Map(), t('2026-10-10'));
  assert.equal(r.status.get('m.r').status, 'available');
  assert.equal(r.status.get('m.a').status, 'locked');
  assert.equal(r.status.get('m.b').status, 'locked');
  assert.deepEqual(r.newly, []);
});

test('каскад: освоенный корень открывает и осваивает узлы, чьи условия уже выполнены', () => {
  const p = mini();
  const log = [e('r', '2026-10-01', { source: 'mark' }), e('a', '2026-10-05', { source: 'mark' }), e('b', '2026-10-06', { source: 'mark' })];
  const r = T.evaluate(p, log, new Map(), t('2026-10-10'));
  assert.deepEqual(r.newly, ['m.r', 'm.a', 'm.b']);
  assert.ok([...r.status.values()].every((s) => s.status === 'mastered'));
});

test('каскад не зависит от порядка узлов в файле: потомки записаны раньше предков', () => {
  const p = mini();
  p.nodes.reverse(); // b, a, r
  const log = [e('r', '2026-10-01', { source: 'mark' }), e('a', '2026-10-05', { source: 'mark' }), e('b', '2026-10-06', { source: 'mark' })];
  const r = T.evaluate(p, log, new Map(), t('2026-10-10'));
  assert.equal(r.newly.length, 3);
  assert.ok([...r.status.values()].every((s) => s.status === 'mastered'));
});

test('освоено — липко: пустой журнал статус не откатывает', () => {
  const p = mini();
  const mastered = new Map([['m.r', { at: 1, source: 'calibration' }], ['m.a', { at: 2, source: 'auto' }]]);
  const r = T.evaluate(p, [], mastered, t('2026-10-10'));
  assert.equal(r.status.get('m.a').status, 'mastered');
  assert.equal(r.status.get('m.b').status, 'available');
  assert.deepEqual(r.newly, []);
});

test('прогресс узла — средняя доля по условиям', () => {
  const p = mini({ a: [{ type: 'sum', need: 10, unit: 'раз', window: null, text: 'x' }, { type: 'once', text: 'y' }] });
  const mastered = new Map([['m.r', { at: 1, source: 'calibration' }]]);
  const log = [e('a', '2026-10-05', { value: 5 })];
  const s = T.evaluate(p, log, mastered, t('2026-10-10')).status.get('m.a');
  assert.equal(s.status, 'available');
  assert.equal(s.progress, 0.25, '(5/10 + 0/1) / 2');
});

test('прогресс ограничен единицей: сверх нормы не копится', () => {
  const p = mini({ a: [{ type: 'sum', need: 2, unit: 'раз', window: null, text: 'x' }, { type: 'once', text: 'y' }] });
  const mastered = new Map([['m.r', { at: 1, source: 'calibration' }]]);
  const s = T.evaluate(p, [e('a', '2026-10-05', { value: 50 })], mastered, t('2026-10-10')).status.get('m.a');
  assert.equal(s.progress, 0.5);
});

test('несколько условий: освоение только когда выполнены все', () => {
  const p = mini({ a: [{ type: 'sum', need: 2, unit: 'раз', window: null, text: 'x' }, { type: 'once', text: 'y' }] });
  const mastered = new Map([['m.r', { at: 1, source: 'calibration' }]]);
  const sumOnly = [e('a', '2026-10-05', { value: 5 })];
  assert.equal(T.evaluate(p, sumOnly, mastered, t('2026-10-10')).status.get('m.a').status, 'available');
  const both = [...sumOnly, e('a', '2026-10-06', { source: 'mark' })];
  assert.equal(T.evaluate(p, both, mastered, t('2026-10-10')).status.get('m.a').status, 'mastered');
});

test('evaluate не меняет переданную карту освоенного', () => {
  const p = mini();
  const mastered = new Map([['m.r', { at: 1, source: 'calibration' }]]);
  T.evaluate(p, [e('a', '2026-10-05', { source: 'mark' })], mastered, t('2026-10-10'));
  assert.equal(mastered.size, 1);
});

// ---------- XP и уровень ----------
test('XP считается только по освоенным узлам', () => {
  const p = mini();
  assert.equal(T.totalXp(p, new Map()), 0);
  assert.equal(T.totalXp(p, new Map([['m.r', {}], ['m.a', {}]])), 100);
  assert.equal(T.totalXp(p, new Map([['m.a', {}], ['m.b', {}], ['zzz', {}]])), 300, 'неизвестный id не ломает сумму');
});

test('уровень: границы 1500', () => {
  assert.deepEqual(T.levelOf(0), { level: 1, into: 0, size: 1500 });
  assert.equal(T.levelOf(1499).level, 1);
  assert.deepEqual(T.levelOf(1500), { level: 2, into: 0, size: 1500 });
  assert.equal(T.levelOf(3100).level, 3);
  assert.equal(T.levelOf(3100).into, 100);
  assert.equal(T.levelOf(-50).level, 1, 'отрицательный XP не уводит уровень ниже первого');
});

test('на поставляемом паке без журнала доступны только корни без родителей и узлы под освоенными корнями', () => {
  const p = T.loadPack(raw());
  const r = T.evaluate(p, [], new Map(), t('2026-10-10'));
  const avail = [...r.status].filter(([, s]) => s.status === 'available').map(([id]) => id);
  assert.ok(avail.includes('warrior.s1') && avail.includes('warrior.a1'), 'первые узлы веток и корни шаблона открыты');
  assert.ok(!avail.includes('warrior.a2'), 'следующая ступень закрыта, пока не освоена предыдущая');
  assert.ok(!p.nodes.some((n) => n.id === 'warrior.r_s' || n.id === 'warrior.r_i'), 'общих корней «освоено до старта» в паке нет: их пишет сам человек');
  assert.equal(T.totalXp(p, r.mastered), 0);
});
