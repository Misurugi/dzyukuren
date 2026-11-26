'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb, createStore, validateLog, MIGRATIONS } = require('../core/store');
const { exportData, importData } = require('../core/exchange');

const mk = () => {
  const clock = { now: 1000 };
  const db = openDb(':memory:');
  return { db, s: createStore(db, () => clock.now), clock };
};
const ev = (s, extra = {}) => s.addEvent({ title: 'Иайдо', start_date: '2026-10-01', time: '19:00', repeat: 'daily', node_id: 'iaido.mae', ...extra });

test('миграция 2 на реальной БД фазы 1: запись журнала жива, kind = done, версия 2', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dzy-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* заблокировано — переживём */ } });
  const file = path.join(dir, 'v1.db');
  const v1 = new DatabaseSync(file);
  v1.exec(MIGRATIONS[0]);
  v1.exec('PRAGMA user_version = 1');
  v1.prepare('INSERT INTO activity_log (ts, node_id, value, source) VALUES (?,?,?,?)').run(7, 'a.b', 3, 'event');
  v1.close();
  const db = openDb(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  const r = db.prepare('SELECT ts, node_id, value, kind, xp, ref FROM activity_log').get();
  assert.deepEqual({ ...r }, { ts: 7, node_id: 'a.b', value: 3, kind: 'done', xp: null, ref: null });
  db.close();
});

test('схема журнала после миграций: ровно ожидаемые колонки', () => {
  const cols = openDb(':memory:').prepare('PRAGMA table_info(activity_log)').all().map((c) => c.name);
  assert.deepEqual(cols, ['id', 'ts', 'node_id', 'event_id', 'value', 'source', 'sphere', 'minutes', 'kind', 'xp', 'ref']);
});

test('complete пишет запись журнала с узлом, значением и минутами', () => {
  const { s } = mk();
  const id = ev(s, { value_type: 'minutes' });
  s.complete(id, '2026-10-02', 45);
  const [row, ...rest] = s.listLog();
  assert.equal(rest.length, 0);
  assert.equal(row.node_id, 'iaido.mae');
  assert.equal(row.event_id, id);
  assert.equal(row.value, 45);
  assert.equal(row.minutes, 45);
  assert.equal(row.kind, 'done');
  assert.equal(row.source, 'event');
});

test('минуты пишутся только у события с минутами', () => {
  const { s } = mk();
  const id = ev(s, { value_type: 'count' });
  s.complete(id, '2026-10-02', 10);
  assert.equal(s.listLog()[0].minutes, null);
});

test('повторное выполнение того же дня не дублирует запись', () => {
  const { s, clock } = mk();
  const id = ev(s, { value_type: 'count' });
  s.complete(id, '2026-10-02', 5);
  clock.now = 2000;
  s.complete(id, '2026-10-02', 8);
  const log = s.listLog();
  assert.equal(log.length, 1);
  assert.equal(log[0].value, 8);
  assert.equal(log[0].ts, 2000);
});

test('разные дни одного события — разные записи', () => {
  const { s } = mk();
  const id = ev(s);
  s.complete(id, '2026-10-02');
  s.complete(id, '2026-10-03');
  assert.equal(s.listLog().length, 2);
});

test('пропуск, отложка и переоткрытие снимают выполнение из журнала', () => {
  for (const undo of [(s, id) => s.skip(id, '2026-10-02'), (s, id) => s.snooze(id, '2026-10-02', 5), (s, id) => s.reopen(id, '2026-10-02')]) {
    const { s } = mk();
    const id = ev(s);
    s.complete(id, '2026-10-02');
    assert.equal(s.listLog().length, 1);
    undo(s, id);
    assert.equal(s.listLog().length, 0);
  }
});

test('снятие выполнения одного дня не трогает другой день и другое событие', () => {
  const { s } = mk();
  const a = ev(s), b = ev(s, { node_id: 'x.y' });
  s.complete(a, '2026-10-02'); s.complete(a, '2026-10-03'); s.complete(b, '2026-10-02');
  s.reopen(a, '2026-10-02');
  assert.deepEqual(s.listLog().map((r) => `${r.event_id}|${r.node_id}`).sort(), [`${a}|iaido.mae`, `${b}|x.y`].sort());
});

test('reopen возвращает экземпляр в «не отмечено»', () => {
  const { s } = mk();
  const id = ev(s);
  s.complete(id, '2026-10-02');
  s.reopen(id, '2026-10-02');
  const o = s.occurrencesInRange('2026-10-02', '2026-10-02').find((x) => x.event_id === id);
  assert.equal(o.status, 'pending');
});

test('событие без узла тоже попадает в журнал (для колеса баланса)', () => {
  const { s } = mk();
  const id = ev(s, { node_id: null });
  s.complete(id, '2026-10-02');
  assert.equal(s.listLog()[0].node_id, null);
});

test('удаление события из календаря не стирает историю в журнале', () => {
  const { s } = mk();
  const id = ev(s);
  s.complete(id, '2026-10-02');
  s.deleteEvent(id);
  assert.equal(s.listLog().length, 1);
});

test('сбой записи журнала откатывает и отметку выполнения (одна транзакция)', () => {
  const { db, s } = mk();
  const id = ev(s);
  const orig = db.prepare.bind(db);
  db.prepare = (sql) => {
    const st = orig(sql);
    if (!/INSERT INTO activity_log/.test(sql)) return st;
    return { run: () => { throw new Error('сбой диска'); } };
  };
  assert.throws(() => s.complete(id, '2026-10-02'), /сбой диска/);
  db.prepare = orig;
  const o = s.occurrencesInRange('2026-10-02', '2026-10-02').find((x) => x.event_id === id);
  assert.equal(o.status, 'pending');
  assert.equal(s.listLog().length, 0);
});

test('listLog фильтрует по времени, узлу и виду', () => {
  const { s, clock } = mk();
  clock.now = 100; s.addLog({ node_id: 'a', source: 'manual' });
  clock.now = 200; s.addLog({ node_id: 'b', source: 'manual' });
  clock.now = 300; s.addLog({ node_id: 'a', source: 'manual', kind: 'penalty', xp: -5, ref: 'r1' });
  assert.equal(s.listLog({ from: 150 }).length, 2);
  assert.equal(s.listLog({ to: 150 }).length, 1);
  assert.equal(s.listLog({ node_id: 'a' }).length, 2);
  assert.equal(s.listLog({ kind: 'penalty' }).length, 1);
});

test('валидатор журнала: отвергает мусор', () => {
  const ok = { ts: 1, source: 's', kind: 'done' };
  assert.doesNotThrow(() => validateLog(ok));
  const bad = {
    'время дробное': { ...ok, ts: 1.5 },
    'время отрицательное': { ...ok, ts: -1 },
    'нет источника': { ...ok, source: '' },
    'вид неизвестный': { ...ok, kind: 'bonus' },
    'value строка': { ...ok, value: '5' },
    'minutes NaN': { ...ok, minutes: NaN },
    'minutes < 0': { ...ok, minutes: -1 },
    'штраф с плюсовым XP': { ...ok, kind: 'penalty', xp: 5, ref: 'r' },
    'штраф без XP': { ...ok, kind: 'penalty', ref: 'r' },
    'штраф без ссылки': { ...ok, kind: 'penalty', xp: -5 },
    'прощение без ссылки': { ...ok, kind: 'forgive' },
    'минусовой XP у done': { ...ok, xp: -3 },
  };
  for (const [name, a] of Object.entries(bad)) assert.throws(() => validateLog(a), /Журнал/, name);
});

test('addLog: штраф и прощение с одной ссылкой сосуществуют, повтор штрафа заменяется', () => {
  const { s } = mk();
  s.addLog({ source: 'regress', kind: 'penalty', xp: -60, ref: 'ev:1|2026-10-02' });
  s.addLog({ source: 'regress', kind: 'forgive', ref: 'ev:1|2026-10-02' });
  s.addLog({ source: 'regress', kind: 'penalty', xp: -45, ref: 'ev:1|2026-10-02' });
  const log = s.listLog();
  assert.equal(log.length, 2);
  assert.equal(log.find((r) => r.kind === 'penalty').xp, -45);
});

test('addLog: мусор не попадает в таблицу', () => {
  const { s } = mk();
  assert.throws(() => s.addLog({ source: 'x', value: 'abc' }), /Журнал/);
  assert.equal(s.listLog().length, 0);
});

test('экспорт → импорт сохраняет новые поля журнала', () => {
  const { db, s } = mk();
  s.addLog({ node_id: 'n', source: 'regress', kind: 'penalty', xp: -30, ref: 'ev:1|2026-10-02', sphere: 'body', minutes: 20 });
  const json = JSON.parse(JSON.stringify(exportData(db, 0)));
  const db2 = openDb(':memory:');
  importData(db2, json);
  assert.deepEqual(createStore(db2).listLog().map((r) => ({ ...r })), s.listLog().map((r) => ({ ...r })));
});

test('импорт файла версии 1 (без новых полей) читается: kind = done', () => {
  const { db } = mk();
  const v1 = { format: 'dzyukuren', version: 1, exported_at: 0, events: [], occurrences: [], activity_log: [{ id: 1, ts: 5, node_id: 'n', event_id: null, value: 2, source: 'event' }] };
  importData(db, v1);
  const row = createStore(db).listLog()[0];
  assert.equal(row.kind, 'done');
  assert.equal(row.xp, null);
});

test('импорт отвергает штраф с плюсовым XP и файл новее версии', () => {
  const { db } = mk();
  const base = { format: 'dzyukuren', version: 3, exported_at: 0, events: [], occurrences: [] };
  assert.throws(() => importData(db, { ...base, activity_log: [{ ts: 1, source: 's', kind: 'penalty', xp: 5, ref: 'r' }] }), /Файл не подходит/);
  assert.throws(() => importData(db, { ...base, version: 10, activity_log: [] }), /Файл не подходит/);
});
