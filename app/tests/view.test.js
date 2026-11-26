'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, createStore } = require('../core/store');
const { createHabitService } = require('../core/habitService');
const { createRegress } = require('../core/regressService');
const { createProgress } = require('../core/progress');
const { loadPack } = require('../core/tree');
const { buildState, labelOf } = require('../core/view');
const { createOnboarding } = require('../core/onboarding');
const { createAchievements } = require('../core/achievements');
const { createTemplates } = require('../core/templates');
const { createPresets } = require('../core/presets');

const data = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8'));
const t = (s) => new Date(`${s}T12:00:00`).getTime();

function env(now = '2026-10-12', tplOn = []) {
  const clock = { now: t(now) };
  const store = createStore(openDb(':memory:'), () => clock.now);
  const hab = createHabitService(store, data('habits.json').habits, () => clock.now);
  const reg = createRegress(store, hab, () => clock.now);
  const pack = loadPack(data('branches.json'));
  if (tplOn.length) store.setSetting('templates_on', tplOn);
  const tpls = createTemplates(store, pack);
  const presets = createPresets(store, pack, createAchievements(store, pack));
  const prog = createProgress(store, tpls.activePack(), {}, () => clock.now, hab, reg);
  const onboarding = createOnboarding(store, pack.branches.map((b) => b.id));
  const achievements = createAchievements(store, pack);
  const state = () => buildState({ pack: tpls.activePack(), res: prog.sync(), habitSvc: hab, regress: reg, store, onboarding, achievements, templates: tpls.list(), presets: presets.list() });
  return { clock, store, hab, reg, pack, prog, state, onboarding, achievements, tpls, presets };
}

test('состояние для окна сериализуется в JSON без потерь и без Map', () => {
  const { state } = env();
  const s = state();
  const back = JSON.parse(JSON.stringify(s));
  assert.deepEqual(back, s);
  assert.equal(s.nodes.length, 32, 'без шаблонов: 47 узлов пака минус 15 узлов «Айкидо и иайдо»');
  assert.equal(s.branches.length, 5);
  assert.deepEqual(s.level, { level: 1, into: 0, size: 1500, xp: 0 });
  assert.equal(s.habits.length, 4);
  assert.equal(s.expert.on, false);
  assert.deepEqual(s.penalties, []);
});

test('узлы несут статус, прогресс и состояние условий', () => {
  const { state } = env();
  const s = state();
  const s1 = s.nodes.find((n) => n.id === 'warrior.s1');
  assert.equal(s1.status, 'available');
  assert.equal(s1.conds[0].type, 'record');
  assert.equal(s1.conds[0].need, 50);
  assert.equal(s1.conds[0].have, 0);
  assert.equal(s.nodes.find((n) => n.id === 'warrior.s4').status, 'locked');
});

test('узлы в состоянии несут координаты для рисунка: родитель выше потомка', () => {
  const { state } = env();
  const s = state();
  const at = (id) => s.nodes.find((n) => n.id === id);
  assert.ok(s.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y)));
  assert.ok(at('warrior.s2').y > at('warrior.s1').y, 'ребёнок ниже родителя');
  assert.ok(s.nodes.filter((n) => n.branch === 'str').some((n) => n.y > 0), 'не все узлы в одной точке');
});

test('«Что дальше»: доступные узлы с самым большим прогрессом, без корней, не больше пяти', () => {
  const { state, store } = env();
  let s = state();
  assert.deepEqual(s.next, ['warrior.s1', 'warrior.h3', 'warrior.i1', 'warrior.w2', 'warrior.w3'], 'на чистой базе — первые узлы без родителей в порядке пака');
  assert.ok(s.next.length >= 1 && s.next.length <= 5);
  assert.ok(s.next.every((id) => { const n = s.nodes.find((x) => x.id === id); return n.status === 'available' && n.kind !== 'root'; }));
  assert.equal(s.next[0], 'warrior.s1', 'без прогресса — порядок пака');
  store.markNode('warrior.w2', 5);
  s = state();
  assert.ok(s.nodes.find((n) => n.id === 'warrior.w2').progress > 0, 'у w2 появился прогресс');
  assert.equal(s.next[0], 'warrior.w2', 'узел с прогрессом встаёт выше, хотя в паке стоит позже s1');
  const pr = s.next.map((id) => s.nodes.find((n) => n.id === id).progress);
  assert.deepEqual(pr, [...pr].sort((a, b) => b - a), 'по убыванию прогресса');
});

test('состояние несёт профиль, признак «мастер пройден» и ветки с настройками: главная первой', () => {
  const { state, onboarding } = env('2026-10-12', ['aikido']);
  let s = state();
  assert.deepEqual(s.profile, { name: '', sig: '', photo: '' });
  assert.deepEqual(s.onboarding, { done: false });
  assert.equal(s.branches.length, 5);
  assert.ok(s.branches.every((b) => b.on && typeof b.base === 'string' && !('i' in b)));
  assert.equal(s.branches[0].main, true);
  const ids = s.branches.map((b) => b.id);
  onboarding.setProfile({ name: 'Athos' });
  onboarding.setBranchPrefs({ main: 'wis', items: Object.fromEntries(ids.map((i) => [i, { on: i !== 'dex', name: i === 'str' ? 'Тело' : s.branches.find((b) => b.id === i).base }])) });
  onboarding.markDone();
  s = state();
  assert.equal(s.profile.name, 'Athos');
  assert.equal(s.onboarding.done, true);
  assert.equal(s.branches[0].id, 'wis', 'главная ветка первой');
  assert.deepEqual(s.branches.slice(1).map((b) => b.id), ids.filter((i) => i !== 'wis'), 'остальные в прежнем порядке');
  assert.equal(s.branches.find((b) => b.id === 'str').name, 'Тело');
  assert.equal(s.branches.find((b) => b.id === 'str').base, 'Сила', 'исходное название сохраняется');
  assert.equal(s.branches.find((b) => b.id === 'dex').on, false);
  assert.ok(s.nodes.some((n) => n.branch === 'dex'), 'узлы выключенной ветки остаются в состоянии');
});

test('условие привычек без службы помечено «ожидает», со службой — нет', () => {
  const { state } = env();
  const h6 = state().nodes.find((n) => n.id === 'warrior.h6');
  assert.equal(h6.conds[0].pending, false, 'служба привычек подключена');
  const c7 = state().nodes.find((n) => n.id === 'warrior.c7');
  assert.equal(c7.conds[0].pending, true, 'баланс жизни появится в фазе 4');
});

test('привычки: сегодняшнее значение, серия и недельная цель', () => {
  const { state, hab } = env();
  hab.record('steps', 8000);
  hab.record('steps', 8000, { day: '2026-10-11' });
  const id = hab.addCustom({ title: 'Плавание', perWeek: 3 });
  const s = state();
  const st = s.habits.find((h) => h.id === 'steps');
  assert.equal(st.today.value, 8000);
  assert.equal(st.today.met, true);
  assert.equal(st.streak, 2);
  const sw = s.habits.find((h) => h.id === id);
  assert.equal(sw.custom, true);
  assert.equal(sw.perWeek, 3);
  assert.equal(sw.cadence.type, 'day', 'без экспертного режима цель — каждый день');
  hab.setExpert({ on: true, weekly: true });
  assert.equal(state().habits.find((h) => h.id === id).cadence.type, 'week');
});

test('штрафы с подписями: событие, привычка-день, привычка-неделя', () => {
  const events = [{ id: 7, title: 'Тренировка' }];
  const habits = [{ id: 'sleep', title: 'Сон' }];
  assert.deepEqual(labelOf('ev:7|2026-10-10', events, habits), { title: 'Тренировка', day: '2026-10-10', what: 'событие' });
  assert.deepEqual(labelOf('ev:99|2026-10-10', events, habits), { title: 'Удалённое событие', day: '2026-10-10', what: 'событие' });
  assert.deepEqual(labelOf('hd:sleep|2026-10-09', events, habits), { title: 'Сон', day: '2026-10-09', what: 'привычка' });
  assert.deepEqual(labelOf('hw:sleep|2900', events, habits), { title: 'Сон', day: null, what: 'неделя' });
  assert.deepEqual(labelOf('hd:нет|2026-10-09', events, habits).title, 'Привычка');
  assert.equal(labelOf('что-то', events, habits).title, 'что-то');
});

test('в состоянии виден штраф и его прощение; события списком', () => {
  const e = env('2026-10-08');
  const earner = e.store.addEvent({ title: 'Крупное', start_date: '2026-10-08', time: '09:00', node_id: 'n', xp: 100 });
  e.store.complete(earner, '2026-10-08');
  const main = e.store.addEvent({ title: 'Отжимания', start_date: '2026-10-10', time: '09:00', repeat: 'daily', node_id: 'warrior.s1', xp: 20 });
  e.hab.setExpert({ on: true, regress: true, capPct: 50 });
  e.store.setSetting('regress_since', '2026-10-01');
  e.clock.now = t('2026-10-12');
  let s = e.state();
  assert.equal(s.penalties.length, 1);
  assert.deepEqual([s.penalties[0].title, s.penalties[0].day, s.penalties[0].xp, s.penalties[0].forgiven], ['Отжимания', '2026-10-10', -10, false]);
  e.reg.forgive(s.penalties[0].ref);
  s = e.state();
  assert.equal(s.penalties[0].forgiven, true);
  assert.equal(s.level.xp, 100);
  assert.deepEqual(s.events.map((x) => x.id).sort(), [earner, main].sort());
});

test('недельная цель, заданная в настройках, видна окну даже у встроенной привычки', () => {
  const { state, hab } = env();
  assert.equal(state().habits.find((h) => h.id === 'sleep').perWeek, null);
  hab.setCadence('sleep', 2);
  assert.equal(state().habits.find((h) => h.id === 'sleep').perWeek, 2);
  hab.setCadence('sleep', 0);
  assert.equal(state().habits.find((h) => h.id === 'sleep').perWeek, 0, '0 = «каждый день» тоже значение, а не пустота');
});

test('в списке событий для окна нет выключенных', () => {
  const { state, store } = env();
  const a = store.addEvent({ title: 'Живое', start_date: '2026-10-10', time: '09:00' });
  const b = store.addEvent({ title: 'Выключенное', start_date: '2026-10-10', time: '09:00' });
  store.updateEvent(b, { active: false });
  assert.deepEqual(state().events.map((e) => e.id), [a]);
});

test('свои достижения видны окну корнями своей ветки: освоены, без опыта, с местом на схеме', () => {
  const { state, achievements } = env();
  const before = state();
  const id = achievements.add({ branch: 'wis', title: 'Шахматы, разряд' });
  const s = state();
  const mine = s.nodes.find((n) => n.id === `user.${id}`);
  assert.equal(s.nodes.length, before.nodes.length + 1);
  assert.deepEqual([mine.kind, mine.status, mine.custom, mine.xp, mine.progress], ['root', 'mastered', true, 0, 1]);
  assert.ok(Number.isFinite(mine.x) && Number.isFinite(mine.y));
  assert.equal(s.level.xp, before.level.xp, 'опыта не даёт');
  assert.ok(!s.next.includes(mine.id), 'в «Что дальше» не попадает');
  assert.ok(s.nodes.filter((n) => n.id !== mine.id).every((n) => n.custom === false));
  const sameLevel = s.nodes.filter((n) => n.branch === 'wis' && n.y === mine.y && n.id !== mine.id);
  assert.ok(sameLevel.every((n) => n.x !== mine.x), 'не занимает чужое место');
});

test('шаблоны: по умолчанию выключены, узлы «Ловкости» скрыты; со включённым — видны с координатами, список шаблонов в состоянии', () => {
  const off = env().state();
  assert.deepEqual(off.templates.map((t) => [t.id, t.on]), [['aikido', false]]);
  assert.equal(off.nodes.filter((n) => n.branch === 'dex').length, 0, 'в выключенной «Ловкости» узлов нет');
  assert.equal(off.branches.find((b) => b.id === 'dex').on, true, 'сама ветка остаётся');
  const on = env('2026-10-12', ['aikido']).state();
  assert.equal(on.templates[0].on, true);
  const dex = on.nodes.filter((n) => n.branch === 'dex');
  assert.equal(dex.length, 15);
  assert.ok(dex.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y)));
  assert.equal(on.nodes.filter((n) => n.branch === 'dex' && n.kind === 'root').length, 8);
});

test('шаблоны: калибровка корней айкидо работает, пока шаблон включён; свои достижения в «Ловкости» не зависят от шаблона', () => {
  const e = env('2026-10-12', ['aikido']);
  e.prog.calibrate(['warrior.a2']);
  assert.equal(e.state().nodes.find((n) => n.id === 'warrior.a1').status, 'mastered');
  const off = env();
  off.achievements.add({ branch: 'dex', title: 'Дзюдо, 2 дан' });
  const s = off.state();
  assert.equal(s.nodes.filter((n) => n.branch === 'dex').length, 1, 'при выключенном шаблоне в «Ловкости» только своё');
  assert.equal(s.nodes.find((n) => n.branch === 'dex').custom, true);
});

test('«Что дальше» не предлагает корни шаблона, даже когда они доступны и шаблон включён', () => {
  const s = env('2026-10-12', ['aikido']).state();
  const roots = s.nodes.filter((n) => n.kind === 'root' && n.status === 'available');
  assert.ok(roots.length >= 3, 'корни айкидо и иайдо доступны');
  assert.ok(s.next.every((id) => !roots.some((r) => r.id === id)));
  assert.deepEqual(s.next, ['warrior.s1', 'warrior.h3', 'warrior.i1', 'warrior.w2', 'warrior.w3']);
});

test('пресеты: окно получает список, применённый пресет появляется своими достижениями', () => {
  const e = env();
  assert.deepEqual(e.state().presets, []);
  const id = e.presets.add({ name: 'Дзюдо', branch: 'dex', steps: ['6 кю', '5 кю'] });
  assert.deepEqual(e.state().presets.map((p) => [p.id, p.name, p.steps.length]), [[id, 'Дзюдо', 2]]);
  e.presets.apply(id, 1);
  assert.deepEqual(e.state().nodes.filter((n) => n.custom).map((n) => n.title), ['6 кю', '5 кю']);
});
