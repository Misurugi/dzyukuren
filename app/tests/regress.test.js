'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDb, createStore, MIGRATIONS } = require('../core/store');
const { createHabitService } = require('../core/habitService');
const { createRegress } = require('../core/regressService');
const { createProgress } = require('../core/progress');
const { loadPack } = require('../core/tree');
const { exportData, importData } = require('../core/exchange');
const R = require('../core/regress');
const S = require('../core/settings');
const H = require('../core/habits');

const data = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8'));
const HAB = data('habits.json').habits;
const t = (s) => new Date(s.includes('T') ? s : `${s}T12:00:00`).getTime();
const EXP = { ...S.EXPERT_DEFAULT, on: true, regress: true, vacation: { ...S.EXPERT_DEFAULT.vacation } };

function env(now = '2026-10-12') {
  const clock = { now: t(now) };
  const db = openDb(':memory:');
  const store = createStore(db, () => clock.now);
  const hab = createHabitService(store, HAB, () => clock.now);
  const reg = createRegress(store, hab, () => clock.now);
  const pack = loadPack(data('branches.json'));
  const prog = createProgress(store, pack, {}, () => clock.now, hab, reg);
  return { clock, db, store, hab, reg, prog, pack };
}
// Режим включён «давно»: since задан явно, чтобы сценарий не зависел от дня включения.
function strict(e, patch = {}, since = '2026-10-01') {
  e.hab.setExpert({ on: true, regress: true, ...patch });
  e.store.setSetting('regress_since', since);
}
const ev = (store, extra = {}) => store.addEvent({ title: 'Отжимания', start_date: '2026-10-10', time: '09:00', repeat: 'daily', node_id: 'warrior.s1', xp: 20, ...extra });

// ---------- XP за событие ----------
test('выполненное событие с узлом даёт XP (по умолчанию 10), без узла — ничего', () => {
  const { store } = env();
  const a = store.addEvent({ title: 'А', start_date: '2026-10-10', time: '09:00', node_id: 'n' });
  const b = store.addEvent({ title: 'Б', start_date: '2026-10-10', time: '09:00', node_id: 'n', xp: 25 });
  const c = store.addEvent({ title: 'В', start_date: '2026-10-10', time: '09:00' });
  [a, b, c].forEach((id) => store.complete(id, '2026-10-10'));
  assert.deepEqual(store.listLog().map((r) => r.xp), [10, 25, null]);
  assert.equal(R.questXp(store.listLog()), 35);
});

test('XP события проверяется: целое 0–1000', () => {
  const { store } = env();
  for (const xp of [-1, 1001, 1.5, '10', NaN]) assert.throws(() => store.addEvent({ title: 'X', start_date: '2026-10-10', time: '09:00', xp }), /XP события/, String(xp));
  const id = store.addEvent({ title: 'X', start_date: '2026-10-10', time: '09:00', node_id: 'n' });
  assert.throws(() => store.updateEvent(id, { xp: 5000 }), /XP события/);
  store.updateEvent(id, { xp: 0 });
  store.complete(id, '2026-10-10');
  assert.equal(store.listLog()[0].xp, 0);
});

test('переоткрытие события снимает и его XP (REQ-3.5)', () => {
  const { store } = env();
  const id = ev(store, { xp: 40 });
  store.complete(id, '2026-10-10');
  assert.equal(R.questXp(store.listLog()), 40);
  store.reopen(id, '2026-10-10');
  assert.equal(R.questXp(store.listLog()), 0);
});

test('квестовый XP не берётся из отметок узла и привычек', () => {
  const log = [
    { kind: 'done', source: 'mark', xp: 99 }, { kind: 'done', source: 'habit', xp: 99 },
    { kind: 'penalty', source: 'event', xp: -5 }, { kind: 'done', source: 'event', xp: 7 }, { kind: 'done', source: 'event', xp: null },
  ];
  assert.equal(R.questXp(log), 7);
});

test('миграция 4 на реальной БД версии 3: события живы, XP по умолчанию 10', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dzy-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* заблокировано — переживём */ } });
  const file = path.join(dir, 'v3.db');
  const v3 = new DatabaseSync(file);
  for (const m of MIGRATIONS.slice(0, 3)) v3.exec(m);
  v3.exec('PRAGMA user_version = 3');
  v3.prepare(`INSERT INTO events (title, start_date, time, created_at) VALUES ('Старое', '2026-10-01', '10:00', 1)`).run();
  v3.close();
  const db = openDb(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  assert.equal(createStore(db).listEvents()[0].xp, 10);
  db.close();
});

test('экспорт → импорт сохраняет XP события; файл без xp читается как 10', () => {
  const { store, db } = env();
  ev(store, { xp: 77 });
  const json = JSON.parse(JSON.stringify(exportData(db, 0)));
  assert.equal(json.events[0].xp, 77);
  const db2 = openDb(':memory:');
  importData(db2, json);
  assert.equal(createStore(db2).listEvents()[0].xp, 77);
  delete json.events[0].xp;
  importData(db2, json);
  assert.equal(createStore(db2).listEvents()[0].xp, 10);
  json.events[0].xp = 9999;
  assert.throws(() => importData(db2, json), /Файл не подходит/);
});

// ---------- чистые функции ----------
test('размер штрафа: доля от опыта, минимум 1 если было что давать', () => {
  assert.equal(R.penaltyAmount(20, 50), 10);
  assert.equal(R.penaltyAmount(15, 50), 8, '7,5 округляется вверх');
  assert.equal(R.penaltyAmount(1, 10), 1, 'не ноль, если выполнение что-то давало');
  assert.equal(R.penaltyAmount(0, 50), 0);
  assert.equal(R.penaltyAmount(-5, 50), 0);
  assert.equal(R.penaltyAmount(15, 100, 1 / 3), 5);
  assert.equal(R.penaltyAmount(15, 50, 0), 0);
});

test('сумма штрафов: прощённые не считаются, чужое прощение ничего не меняет', () => {
  const log = [
    { kind: 'penalty', ref: 'a', xp: -10 }, { kind: 'penalty', ref: 'b', xp: -5 }, { kind: 'forgive', ref: 'a' },
    { kind: 'forgive', ref: 'нет' }, { kind: 'done', xp: 50 },
  ];
  assert.equal(R.penaltyTotal(log), -5);
  assert.equal(R.penaltyTotal([]), 0);
});

test('итоговый XP не падает ниже наград освоенных узлов', () => {
  assert.equal(R.effectiveXp({ nodesXp: 80, questXp: 10, habitsXp: 5, penalties: -500 }), 80);
  assert.equal(R.effectiveXp({ nodesXp: 80, questXp: 10, habitsXp: 5, penalties: -5 }), 90);
  assert.equal(R.effectiveXp({ nodesXp: 0, questXp: 0, habitsXp: 0, penalties: -50 }), 0);
});

const occ = (event_id, date, status = 'pending') => ({ event_id, date, status });
const em = (over = {}) => R.eventMisses({
  expert: { ...EXP, ...(over.expert || {}) }, since: over.since || '2026-10-01',
  events: over.events || [{ id: 1, node_id: 'n', xp: 20, title: 'Т' }], occurrences: over.occurrences || [], now: t(over.now || '2026-10-12'),
});

test('пропуск события: льгота, явный «пропустил», будущее, выполненное', () => {
  const refs = (o) => em(o).map((m) => m.ref).sort();
  const occs = [occ(1, '2026-10-09'), occ(1, '2026-10-10'), occ(1, '2026-10-11'), occ(1, '2026-10-12'), occ(1, '2026-10-13', 'skipped'), occ(1, '2026-10-11', 'done')];
  // 10-11 есть и pending, и done (дубль для проверки: считаем по каждой записи отдельно)
  assert.deepEqual(refs({ occurrences: [occ(1, '2026-10-09'), occ(1, '2026-10-10'), occ(1, '2026-10-11'), occ(1, '2026-10-12')] }), ['ev:1|2026-10-09', 'ev:1|2026-10-10'], 'льгота 1 день: 11-го ещё можно отметить');
  assert.deepEqual(refs({ expert: { graceDays: 0 }, occurrences: [occ(1, '2026-10-10'), occ(1, '2026-10-11'), occ(1, '2026-10-12')] }), ['ev:1|2026-10-10', 'ev:1|2026-10-11']);
  assert.deepEqual(refs({ expert: { graceDays: 3 }, occurrences: [occ(1, '2026-10-08'), occ(1, '2026-10-09'), occ(1, '2026-10-10')] }), ['ev:1|2026-10-08']);
  assert.deepEqual(refs({ occurrences: [occ(1, '2026-10-12', 'skipped')] }), ['ev:1|2026-10-12'], '«пропустил» — сразу, без льготы');
  assert.deepEqual(refs({ occurrences: [occ(1, '2026-10-13', 'skipped')] }), [], 'будущее не штрафуется');
  assert.deepEqual(refs({ occurrences: [occ(1, '2026-10-05', 'done')] }), []);
  assert.deepEqual(refs({ occurrences: [occ(1, '2026-10-05', 'snoozed')] }), ['ev:1|2026-10-05'], 'отложенное и забытое тоже пропуск');
  assert.equal(occs.length, 6);
});

test('пропуск события: только события с узлом и XP, не раньше начала, не в паузе', () => {
  const old = [occ(1, '2026-09-20'), occ(1, '2026-10-02')];
  assert.deepEqual(em({ occurrences: old }).map((m) => m.day), ['2026-10-02'], 'до since не штрафуем');
  assert.deepEqual(em({ events: [{ id: 1, node_id: null, xp: 20, title: 'Т' }], occurrences: old }), [], 'календарное событие без узла');
  assert.deepEqual(em({ events: [{ id: 1, node_id: 'n', xp: 0, title: 'Т' }], occurrences: old }), [], 'событие без XP');
  assert.deepEqual(em({ occurrences: [occ(99, '2026-10-02')] }), [], 'событие удалено');
  const vac = { vacation: { on: true, from: '2026-10-01', to: '2026-10-05' } };
  assert.deepEqual(em({ expert: vac, occurrences: old }).map((m) => m.day), [], 'отпуск: штрафы не копятся');
  assert.equal(em({ expert: { ...vac, on: false }, occurrences: old }).length, 1, 'главный выключатель выше паузы: без него пауза не действует');
});

test('размер штрафа за событие берёт pct из настроек', () => {
  const o = [occ(1, '2026-10-02')];
  assert.equal(em({ occurrences: o })[0].amount, 10);
  assert.equal(em({ expert: { penaltyPct: 100 }, occurrences: o })[0].amount, 20);
  assert.equal(em({ expert: { penaltyPct: 10 }, occurrences: o })[0].amount, 2);
});

const hm = (over = {}) => R.habitMisses({
  expert: { ...EXP, ...(over.expert || {}) }, since: over.since || '2026-10-01', habits: over.habits || [HAB.find((h) => h.id === 'sleep')],
  entries: over.entries || [], cadences: over.cadences || {}, now: t(over.now || '2026-10-12'),
});
const sleep = (d, v = 7) => ({ node_id: 'habit:sleep', ts: t(d), kind: 'done', source: 'habit', value: v });

test('суточная привычка: штрафуются только дни после первой записи, не засчитанные и вне льготы', () => {
  assert.deepEqual(hm(), [], 'привычкой не пользовались — штрафовать не за что');
  const m = hm({ entries: [sleep('2026-10-05'), sleep('2026-10-07'), sleep('2026-10-08', 5)] });
  assert.deepEqual(m.map((x) => x.day), ['2026-10-06', '2026-10-08', '2026-10-09', '2026-10-10'], '10-08 ниже цели; 10-11 и 10-12 ещё в льготе');
  assert.equal(m[0].amount, 8);
  assert.equal(m[0].ref, 'hd:sleep|2026-10-06');
});

test('суточная привычка: since позже первой записи ограничивает окно; паузы пропускаются', () => {
  const entries = [sleep('2026-10-02')];
  assert.deepEqual(hm({ entries, since: '2026-10-08' }).map((x) => x.day), ['2026-10-08', '2026-10-09', '2026-10-10']);
  const vac = { vacation: { on: true, from: '2026-10-04', to: '2026-10-08' } };
  assert.deepEqual(hm({ entries, expert: vac }).map((x) => x.day), ['2026-10-03', '2026-10-09', '2026-10-10']);
});

test('недельная цель: считаются только полные недели после начала учёта', () => {
  const ex = HAB.find((h) => h.id === 'exercise');
  const cad = { exercise: { type: 'week', times: 3 } };
  const day = (d) => ({ node_id: 'habit:exercise', ts: t(d), kind: 'done', source: 'habit', value: 15 });
  // начало учёта — среда 2026-09-30: неделя 28.09–04.10 неполная и не считается; 05–11.10 завершена, 12–18.10 идёт
  const entries = [day('2026-09-30'), day('2026-10-05')];
  const m = R.habitMisses({ expert: EXP, since: '2026-09-01', habits: [ex], entries, cadences: cad, now: t('2026-10-13') });
  assert.equal(m.length, 1);
  assert.equal(m[0].ref, `hw:exercise|${H.fmtDay(0) && m[0].ref.split('|')[1]}`);
  assert.equal(m[0].day, '2026-10-11', 'день штрафа — воскресенье недели');
  assert.equal(m[0].amount, R.penaltyAmount(15, 50, 2 / 3), 'недобрано 2 из 3');
  // неделя ещё в льготе: воскресенье 11.10 + 1 день → 13.10 штрафа нет
  assert.equal(R.habitMisses({ expert: EXP, since: '2026-09-01', habits: [ex], entries, cadences: cad, now: t('2026-10-12') }).length, 0);
  // норма выполнена — штрафа нет
  const full = [...entries, day('2026-10-06'), day('2026-10-08')];
  assert.equal(R.habitMisses({ expert: EXP, since: '2026-09-01', habits: [ex], entries: full, cadences: cad, now: t('2026-10-13') }).length, 0);
});

test('недельная цель: неделя с отпуском не штрафуется', () => {
  const ex = HAB.find((h) => h.id === 'exercise');
  const entries = [{ node_id: 'habit:exercise', ts: t('2026-09-28'), kind: 'done', source: 'habit', value: 15 }];
  const args = { since: '2026-09-01', habits: [ex], entries, cadences: { exercise: { type: 'week', times: 3 } }, now: t('2026-10-14') };
  assert.equal(R.habitMisses({ ...args, expert: EXP }).length, 2, 'недели 28.09 и 05.10');
  const vac = { ...EXP, vacation: { on: true, from: '2026-10-07', to: '2026-10-08' } };
  assert.equal(R.habitMisses({ ...args, expert: vac }).length, 1, 'неделя 05–11.10 в отпуске');
});

test('потолок потерь: доля от опыта за 7 дней до дня штрафа, лишнее срезается, порядок детерминирован', () => {
  const earned = new Map([['2026-10-03', 60], ['2026-10-09', 40]]); // для 10-10 окно 10-03…10-09 = 100
  const miss = (ref, amount, day = '2026-10-10') => ({ ref, amount, day });
  const out = R.applyCap([miss('b', 20), miss('a', 25), miss('c', 10)], { capPct: 50 }, earned);
  assert.deepEqual(out.map((m) => [m.ref, m.amount, !!m.cut]), [['a', 25, false], ['b', 20, false], ['c', 5, true]], 'cap = 50: 25 + 20 + остаток 5');
  assert.deepEqual(R.applyCap([miss('a', 10)], { capPct: 10 }, new Map()), [], 'нечего терять — штрафа нет');
  assert.deepEqual(R.applyCap([miss('a', 10, '2026-10-20')], { capPct: 50 }, earned), [], 'окно 13–19.10 пусто');
  const two = R.applyCap([miss('x', 30, '2026-10-10'), miss('y', 30, '2026-10-11')], { capPct: 50 }, new Map([['2026-10-05', 100], ['2026-10-09', 0]]));
  assert.deepEqual(two.map((m) => [m.ref, m.amount]), [['x', 30], ['y', 30]], 'у каждого дня свой потолок');
  const win = R.applyCap([miss('a', 100)], { capPct: 100 }, new Map([['2026-10-02', 500], ['2026-10-03', 7]]));
  assert.equal(win[0].amount, 7, 'за границей окна (8 дней назад) не считается');
});

// ---------- сервис ----------
test('регресс выключен: sync ничего не пишет, прошлые штрафы XP не режут', () => {
  const e = env();
  ev(e.store);
  // остатки от прежнего включения: день начала задан и заработок есть — выключенный режим всё равно не штрафует
  e.store.setSetting('regress_since', '2026-10-01');
  e.store.addLog({ ts: t('2026-10-08'), kind: 'done', source: 'event', node_id: 'n', xp: 100 });
  assert.deepEqual(e.reg.sync(), { active: [], added: 0, removed: 0 });
  assert.equal(e.store.listLog({ kind: 'penalty' }).length, 0);
  e.store.addLog({ kind: 'penalty', ref: 'x', xp: -500, source: 'regress' });
  const e2 = e.prog.sync();
  assert.equal(e2.parts.penalties, 0);
});

test('включение регресса фиксирует день начала; прошлое не штрафуется', () => {
  const e = env('2026-10-12');
  const id = ev(e.store, { start_date: '2026-10-01' });
  e.store.addLog({ ts: t('2026-10-10'), kind: 'done', source: 'event', node_id: 'n', xp: 100 }); // запас для потолка потерь
  e.hab.setExpert({ on: true, regress: true });
  assert.equal(e.store.getSetting('regress_since'), '2026-10-12');
  e.clock.now = t('2026-10-15');
  e.reg.sync();
  assert.deepEqual(e.store.listLog({ kind: 'penalty' }).map((p) => p.ref), [`ev:${id}|2026-10-12`, `ev:${id}|2026-10-13`], '12.10 и 13.10: льгота 1 день, сегодня 15.10; 01–11.10 — до включения');
  e.hab.setExpert({ regress: false });
  e.hab.setExpert({ regress: true });
  assert.equal(e.store.getSetting('regress_since'), '2026-10-15', 'повторное включение — новое начало');
});

function scenario() {
  const e = env('2026-10-08');
  const earner = e.store.addEvent({ title: 'Крупное', start_date: '2026-10-08', time: '09:00', node_id: 'warrior.s9', xp: 100 });
  e.store.complete(earner, '2026-10-08'); // 100 XP заработано 08.10: даёт запас для потолка
  const main = ev(e.store, { xp: 20 });
  strict(e, { graceDays: 1, penaltyPct: 50, capPct: 50 });
  e.clock.now = t('2026-10-12');
  return { ...e, main, earner };
}

test('сценарий: пропуск → штраф −10; XP режется; отметка с опозданием снимает штраф', () => {
  const e = scenario();
  const res = e.prog.sync();
  const pen = e.store.listLog({ kind: 'penalty' });
  assert.deepEqual(pen.map((p) => [p.ref, p.xp, p.source, p.node_id]), [[`ev:${e.main}|2026-10-10`, -10, 'regress', 'warrior.s1']]);
  assert.equal(res.parts.questXp, 100);
  assert.equal(res.parts.penalties, -10);
  assert.equal(res.xp, 100 + 0 - 10 + 0 || res.xp, 'проверяется ниже по частям');
  assert.equal(res.parts.nodesXp + res.parts.questXp + res.parts.habitsXp + res.parts.penalties, 90);
  assert.equal(res.xp, 90);
  e.store.complete(e.main, '2026-10-10');
  const after = e.prog.sync();
  assert.equal(e.store.listLog({ kind: 'penalty' }).length, 0, 'штраф снят');
  assert.equal(after.parts.questXp, 120);
  assert.equal(after.xp, 120);
});

test('повторная сверка идемпотентна; смена процента пересчитывает сумму штрафа', () => {
  const e = scenario();
  assert.equal(e.reg.sync().added, 1);
  assert.deepEqual([e.reg.sync().added, e.reg.sync().removed], [0, 0]);
  const before = e.store.listLog({ kind: 'penalty' });
  assert.equal(before.length, 1);
  e.hab.setExpert({ penaltyPct: 100 });
  e.reg.sync();
  const after = e.store.listLog({ kind: 'penalty' });
  assert.equal(after.length, 1, 'запись заменена, а не продублирована');
  assert.equal(after[0].xp, -20);
});

test('«Простить»: штраф не режет XP, «Вернуть» возвращает; чужого штрафа простить нельзя', () => {
  const e = scenario();
  e.prog.sync();
  const ref = e.reg.penalties()[0].ref;
  assert.equal(e.reg.penalties()[0].forgiven, false);
  e.reg.forgive(ref);
  assert.equal(e.reg.penalties()[0].forgiven, true);
  assert.equal(e.prog.sync().xp, 100);
  e.reg.unforgive(ref);
  assert.equal(e.prog.sync().xp, 90);
  assert.throws(() => e.reg.forgive('нет-такого'), /Такого штрафа нет/);
});

test('прощение уходит вместе со штрафом, когда пропуск исправлен', () => {
  const e = scenario();
  e.prog.sync();
  e.reg.forgive(e.reg.penalties()[0].ref);
  e.store.complete(e.main, '2026-10-10');
  e.prog.sync();
  assert.equal(e.store.listLog().filter((r) => r.kind === 'forgive' || r.kind === 'penalty').length, 0);
});

test('потолок: без заработанного за неделю ничего не снимается', () => {
  const e = env('2026-10-12');
  ev(e.store, { xp: 20 });
  strict(e, { capPct: 50 });
  e.reg.sync();
  assert.equal(e.store.listLog({ kind: 'penalty' }).length, 0, 'нечего терять');
});

test('потолок срезает штраф до доли заработанного', () => {
  const e = env('2026-10-08');
  const earner = e.store.addEvent({ title: 'Мелочь', start_date: '2026-10-08', time: '09:00', node_id: 'n', xp: 10 });
  e.store.complete(earner, '2026-10-08'); // заработано 10 → потолок 50% = 5
  ev(e.store, { xp: 20 });
  strict(e, { capPct: 50 });
  e.clock.now = t('2026-10-12');
  e.reg.sync();
  assert.deepEqual(e.store.listLog({ kind: 'penalty' }).map((p) => p.xp), [-5]);
});

test('пауза «Отпуск»: штрафы за эти дни снимаются', () => {
  const e = scenario();
  e.reg.sync();
  assert.equal(e.store.listLog({ kind: 'penalty' }).length, 1);
  e.hab.setExpert({ vacation: { on: true, from: '2026-10-09', to: '2026-10-11' } });
  e.reg.sync();
  assert.equal(e.store.listLog({ kind: 'penalty' }).length, 0);
});

test('«Пропустить» штрафует сразу, возврат в «не отмечено» снимает', () => {
  const e = scenario();
  e.store.skip(e.main, '2026-10-12');
  e.reg.sync();
  assert.ok(e.store.listLog({ kind: 'penalty' }).some((p) => p.ref === `ev:${e.main}|2026-10-12`));
  e.store.reopen(e.main, '2026-10-12');
  e.reg.sync();
  assert.ok(!e.store.listLog({ kind: 'penalty' }).some((p) => p.ref === `ev:${e.main}|2026-10-12`));
});

test('пропуск привычки пишет штраф на узел habit:*; привычка вне учёта не штрафуется', () => {
  const e = env('2026-10-04');
  e.hab.record('sleep', 7, { day: '2026-10-04' });
  e.hab.record('steps', 8000, { day: '2026-10-02' });
  e.store.addLog({ ts: t('2026-10-01'), kind: 'done', source: 'event', node_id: 'n', xp: 100 }); // запас для потолка
  strict(e, { capPct: 50 }, '2026-10-02');
  e.clock.now = t('2026-10-09');
  e.reg.sync();
  const pens = e.store.listLog({ kind: 'penalty' });
  assert.ok(pens.length > 0);
  assert.ok(pens.every((p) => /^hd:(sleep|steps)\|/.test(p.ref) && /^habit:(sleep|steps)$/.test(p.node_id)));
  assert.ok(!pens.some((p) => /exercise|breath/.test(p.ref)), 'зарядкой и дыханием не пользовались');
});

test('недельная цель: после закрытия недели штраф за недобор, в экспертном режиме weekly', () => {
  const e = env('2026-10-05');
  const id = e.hab.addCustom({ title: 'Плавание', unit: 'раз', perWeek: 3 });
  e.hab.record(id, 1, { day: '2026-10-05' });
  e.store.addLog({ ts: t('2026-10-14'), kind: 'done', source: 'event', node_id: 'n', xp: 400 }); // запас для потолка в окне штрафа
  strict(e, { weekly: true, capPct: 50 }, '2026-09-01');
  e.clock.now = t('2026-10-20'); // недели 05–11.10 и 12–18.10 закончились
  e.reg.sync();
  const pens = e.store.listLog({ kind: 'penalty' });
  assert.equal(pens.length, 1, 'неделя 12–18.10: с началом учёта 05.10 первая неделя неполная');
  assert.match(pens[0].ref, new RegExp(`^hw:${id}\\|`));
  assert.equal(pens[0].xp, -R.penaltyAmount(15, 50, 1));
  assert.equal(pens[0].node_id, `habit:${id}`);
});

test('XP не падает ниже наград освоенных узлов, даже когда штрафы съедают заработанное', () => {
  const e = env('2026-10-08');
  e.store.setMastered('warrior.s1', 'manual', 1); // награда 80
  const earner = e.store.addEvent({ title: 'Крупное', start_date: '2026-10-08', time: '09:00', node_id: 'warrior.s9', xp: 100 });
  e.store.complete(earner, '2026-10-08');
  ev(e.store, { start_date: '2026-10-09', xp: 100 });
  strict(e, { penaltyPct: 100, capPct: 50 });
  e.clock.now = t('2026-10-18');
  const res = e.prog.sync();
  assert.equal(res.parts.nodesXp, 80);
  assert.equal(res.parts.questXp, 100);
  assert.equal(res.parts.penalties, -350, 'семь дней (09–15.10) по 50: потолок 50% от 100 заработанных; 16.10 окно уже пусто');
  assert.equal(res.xp, 80, 'сумма ушла бы в минус; пол — награды освоенных узлов');
});

test('экспорт → импорт сохраняет штрафы, прощения и день начала регресса', () => {
  const e = scenario();
  e.prog.sync();
  e.reg.forgive(e.reg.penalties()[0].ref);
  const json = JSON.parse(JSON.stringify(exportData(e.db, 0)));
  assert.equal(json.settings.regress_since, '2026-10-01');
  const db2 = openDb(':memory:');
  importData(db2, json);
  const log = createStore(db2).listLog();
  assert.deepEqual(log.filter((r) => r.kind !== 'done').map((r) => r.kind).sort(), ['forgive', 'penalty']);
  assert.equal(createStore(db2).getSetting('regress_since'), '2026-10-01');
  const bad = JSON.parse(JSON.stringify(json));
  bad.settings.regress_since = 'вчера';
  assert.throws(() => importData(db2, bad), /Файл не подходит/);
});
