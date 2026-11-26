'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDb, createStore, MIGRATIONS } = require('../core/store');
const { loadPack } = require('../core/tree');
const { createProgress } = require('../core/progress');
const { exportData, importData } = require('../core/exchange');

const pack = () => loadPack(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8')));
const t = (s) => new Date(`${s}T12:00:00`).getTime();
const setup = (now = '2026-10-10') => {
  const clock = { now: t(now) };
  const db = openDb(':memory:');
  const store = createStore(db, () => clock.now);
  const p = pack();
  return { db, store, clock, p, prog: createProgress(store, p, {}, () => clock.now) };
};

test('миграция 3 на реальной БД версии 2: данные живы, таблица узлов создана', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dzy-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* заблокировано — переживём */ } });
  const file = path.join(dir, 'v2.db');
  const v2 = new DatabaseSync(file);
  for (const m of MIGRATIONS.slice(0, 2)) v2.exec(m);
  v2.exec('PRAGMA user_version = 2');
  v2.prepare('INSERT INTO activity_log (ts, node_id, value, source, kind) VALUES (?,?,?,?,?)').run(9, 'a.b', 2, 'mark', 'done');
  v2.close();
  const db = openDb(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM activity_log').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM node_state').get().c, 0);
  db.close();
});

test('setMastered липкий: повтор не меняет время и источник', () => {
  const { store } = setup();
  store.setMastered('n1', 'calibration', 100);
  store.setMastered('n1', 'auto', 999);
  assert.deepEqual(store.getMastered().get('n1'), { at: 100, source: 'calibration' });
});

test('setMastered отвергает мусор', () => {
  const { store } = setup();
  assert.throws(() => store.setMastered('', 'auto', 1), /Узел/);
  assert.throws(() => store.setMastered('n', 'cheat', 1), /источник/);
  assert.throws(() => store.setMastered('n', 'auto', -5), /время/);
  assert.throws(() => store.setMastered('n', 'auto', 1.5), /время/);
  assert.equal(store.getMastered().size, 0);
});

test('откатить можно только калибровку, игровое освоение не снимается', () => {
  const { store } = setup();
  store.setMastered('c', 'calibration', 1);
  store.setMastered('a', 'auto', 1);
  assert.equal(store.clearCalibration('c'), true);
  assert.equal(store.clearCalibration('a'), false);
  assert.equal(store.clearCalibration('нет'), false);
  assert.deepEqual([...store.getMastered().keys()], ['a']);
});

test('markNode пишет отметку с источником mark и значением', () => {
  const { store } = setup();
  store.markNode('warrior.f2', 3);
  const [r] = store.listLog({ node_id: 'warrior.f2' });
  assert.equal(r.source, 'mark');
  assert.equal(r.value, 3);
  assert.equal(r.kind, 'done');
});

test('калибровка корня тянет предков: 3 дан айкидо = 1 и 2 дан, 5→1 кю', () => {
  const { prog, store } = setup();
  const res = prog.calibrate(['warrior.a4']);
  assert.deepEqual([...store.getMastered().keys()].sort(), ['warrior.a1', 'warrior.a2', 'warrior.a3', 'warrior.a4']);
  assert.equal(res.status.get('warrior.a4').status, 'mastered');
  assert.equal(res.xp, 0, 'корни наград не дают');
  assert.ok([...store.getMastered().values()].every((v) => v.source === 'calibration'));
});

test('калибровка не-корня и неизвестного узла отвергается целиком', () => {
  const { prog, store } = setup();
  assert.throws(() => prog.calibrate(['warrior.a1', 'warrior.s1']), /не корень/);
  assert.throws(() => prog.calibrate(['warrior.нет']), /нет в паке/);
  assert.equal(store.getMastered().size, 0, 'ничего не записано, даже корректный a1');
});

test('сценарий: калибровка, отметка, освоение узла, XP и уровень', () => {
  const { prog, store } = setup();
  assert.equal(prog.sync().status.get('warrior.s1').status, 'available', 'у первого узла ветки нет родителей');
  // s1: рекорд 50 за подход
  store.addLog({ node_id: 'warrior.s1', value: 30, source: 'mark' });
  assert.equal(prog.sync().status.get('warrior.s1').status, 'available');
  store.addLog({ node_id: 'warrior.s1', value: 50, source: 'mark' });
  const res = prog.sync();
  assert.equal(res.status.get('warrior.s1').status, 'mastered');
  assert.deepEqual(res.newly, ['warrior.s1']);
  assert.equal(res.xp, 80);
  assert.equal(res.level, 1);
  assert.equal(store.getMastered().get('warrior.s1').source, 'auto');
  assert.equal(res.status.get('warrior.s2').status, 'available', 'дети освоенного открылись');
});

test('повторный sync ничего нового не освобождает и не пишет', () => {
  const { prog, store } = setup();
  store.addLog({ node_id: 'warrior.s1', value: 50, source: 'mark' });
  prog.sync();
  const before = JSON.stringify([...store.getMastered()]);
  const again = prog.sync();
  assert.deepEqual(again.newly, []);
  assert.equal(JSON.stringify([...store.getMastered()]), before);
});

test('освоенное не откатывается, когда запись журнала снята переоткрытием события', () => {
  const { prog, store, clock } = setup();
  const ev = store.addEvent({ title: 'Отжимания', start_date: '2026-10-10', time: '10:00', node_id: 'warrior.s1', value_type: 'count' });
  store.complete(ev, '2026-10-10', 60);
  assert.equal(prog.sync(clock.now).status.get('warrior.s1').status, 'mastered');
  store.reopen(ev, '2026-10-10');
  assert.equal(store.listLog({ node_id: 'warrior.s1' }).length, 0);
  const res = prog.sync();
  assert.equal(res.status.get('warrior.s1').status, 'mastered', 'REQ-3.5');
  assert.equal(res.xp, 80);
});

test('прогресс считается из журнала событий: серия 7 дней открывает s4 при освоенных родителях', () => {
  const { prog, store, clock } = setup('2026-10-10');
  for (const id of ['warrior.s1', 'warrior.s2', 'warrior.s3']) store.addLog({ node_id: id, value: 999, minutes: 999, source: 'mark' });
  prog.sync();
  const ev = store.addEvent({ title: 'Подтягивания', start_date: '2026-10-01', time: '08:00', repeat: 'daily', node_id: 'warrior.s4', value_type: 'count' });
  for (let d = 4; d <= 9; d++) { clock.now = t(`2026-10-0${d}`); store.complete(ev, `2026-10-0${d}`, 16); }
  clock.now = t('2026-10-10');
  assert.equal(prog.sync().status.get('warrior.s4').status, 'available', 'серия 6 дней, нужно 7');
  store.complete(ev, '2026-10-10', 16);
  const res = prog.sync();
  assert.equal(res.status.get('warrior.s4').status, 'mastered');
  assert.equal(res.status.get('warrior.s4').conds.length, 2);
});

test('XP набирается в уровень: три крупных узла дают 2-й уровень не раньше 1500', () => {
  const { prog, store } = setup();
  const nodes = prog.sync(); // ничего не освоено
  assert.equal(nodes.level, 1);
  // освоенные вручную узлы для проверки арифметики: s7(250)+d7(400)+f6(200)+... суммируем реальные xp
  const p = pack();
  let sum = 0;
  for (const n of p.nodes.filter((x) => x.xp > 0)) { store.setMastered(n.id, 'manual', 1); sum += n.xp; if (sum >= 1500) break; }
  const res = prog.sync();
  assert.equal(res.xp, sum);
  assert.equal(res.level, sum >= 1500 ? 2 : 1);
  assert.equal(res.into, sum % 1500);
});

test('экспорт → импорт сохраняет освоенные узлы, импорт файла без node_state читается', () => {
  const { db, prog, store } = setup();
  prog.calibrate(['warrior.a2']);
  store.setMastered('warrior.s1', 'auto', 55);
  const json = JSON.parse(JSON.stringify(exportData(db, 0)));
  assert.equal(json.node_state.length, 3);
  const db2 = openDb(':memory:');
  const res = importData(db2, json);
  assert.equal(res.node_state, 3);
  const sorted = (m) => [...m].sort(([a], [b]) => a.localeCompare(b));
  assert.deepEqual(sorted(createStore(db2).getMastered()), sorted(store.getMastered()));
  delete json.node_state;
  json.version = 2;
  importData(db2, json);
  assert.equal(createStore(db2).getMastered().size, 0, 'замена целиком: без node_state освоенного нет');
});

test('импорт отвергает кривые узлы и не трогает БД', () => {
  const { db, store } = setup();
  store.setMastered('keep', 'auto', 1);
  const before = JSON.stringify(exportData(db, 0));
  const base = { format: 'dzyukuren', version: 3, exported_at: 0, events: [], occurrences: [], activity_log: [] };
  const bad = {
    'не список': { ...base, node_state: 5 },
    'пустой id': { ...base, node_state: [{ node_id: '', mastered_at: 1, source: 'auto' }] },
    'повтор id': { ...base, node_state: [{ node_id: 'x', mastered_at: 1, source: 'auto' }, { node_id: 'x', mastered_at: 2, source: 'auto' }] },
    'время дробное': { ...base, node_state: [{ node_id: 'x', mastered_at: 1.5, source: 'auto' }] },
    'источник чужой': { ...base, node_state: [{ node_id: 'x', mastered_at: 1, source: 'hack' }] },
  };
  for (const [name, d] of Object.entries(bad)) {
    assert.throws(() => importData(db, d), /Файл не подходит/, name);
    assert.equal(JSON.stringify(exportData(db, 0)), before, `БД изменилась после «${name}»`);
  }
});
