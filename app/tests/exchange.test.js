'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb, createStore } = require('../core/store');
const { exportData, importData } = require('../core/exchange');

function filled() {
  const db = openDb(':memory:');
  const s = createStore(db, () => 1000);
  const a = s.addEvent({ title: 'Иайдо: «Мае»', note: 'бокэн', start_date: '2026-10-01', time: '19:00', repeat: 'weekly', repeat_days: [2, 4, 6], until: '2026-12-31', value_type: 'minutes', node_id: 'iaido.mae' });
  const b = s.addEvent({ title: 'Duolingo', start_date: '2026-10-01', time: '21:00', repeat: 'daily' });
  s.updateEvent(b, { active: false });
  s.complete(a, '2026-10-01', 45);
  s.skip(b, '2026-10-02');
  s.snooze(a, '2026-10-03', 10);
  db.prepare('INSERT INTO activity_log (ts, node_id, event_id, value, source) VALUES (?,?,?,?,?)').run(5, 'iaido.mae', a, 45, 'event');
  return { db, s };
}

const dump = (db) => JSON.stringify(exportData(db, 0));

test('круг экспорт → импорт в пустую БД даёт идентичный дамп', () => {
  const { db } = filled();
  const json = JSON.parse(JSON.stringify(exportData(db, 0))); // как после записи в файл
  const empty = openDb(':memory:');
  const res = importData(empty, json);
  assert.deepEqual(res, { events: 2, occurrences: 3, activity_log: 2, node_state: 0 });
  assert.equal(dump(empty), dump(db));
});

test('импорт заменяет данные целиком, а не дописывает', () => {
  const { db } = filled();
  const snapshot = JSON.parse(JSON.stringify(exportData(db, 0)));
  const target = openDb(':memory:');
  createStore(target, () => 1).addEvent({ title: 'Лишнее', start_date: '2026-10-05', time: '10:00' });
  importData(target, snapshot);
  assert.deepEqual(createStore(target).listEvents().map((e) => e.title), ['Иайдо: «Мае»', 'Duolingo']);
});

test('мусорные файлы отвергаются, БД остаётся как была', () => {
  const { db } = filled();
  const before = dump(db);
  const good = JSON.parse(JSON.stringify(exportData(db, 0)));
  const clone = () => JSON.parse(JSON.stringify(good));
  const bad = {
    'не наш формат': { ...clone(), format: 'other' },
    'версия новее': { ...clone(), version: 99 },
    'нет списка событий': { ...clone(), events: undefined },
    'повторный id': (() => { const d = clone(); d.events[1].id = d.events[0].id; return d; })(),
    'пустое название': (() => { const d = clone(); d.events[0].title = ' '; return d; })(),
    'кривое время': (() => { const d = clone(); d.events[0].time = '99:99'; return d; })(),
    'неизвестный повтор': (() => { const d = clone(); d.events[0].repeat = 'yearly'; return d; })(),
    'выполнение без события': (() => { const d = clone(); d.occurrences[0].event_id = 777; return d; })(),
    'неизвестный статус': (() => { const d = clone(); d.occurrences[0].status = 'weird'; return d; })(),
    'дубль выполнения': (() => { const d = clone(); d.occurrences.push({ ...d.occurrences[0] }); return d; })(),
    'значение — строка': (() => { const d = clone(); d.occurrences[0].value = 'много'; return d; })(),
    'не объект': null,
  };
  for (const [name, data] of Object.entries(bad)) {
    assert.throws(() => importData(db, data), /Файл не подходит/, name);
    assert.equal(dump(db), before, `БД изменилась после «${name}»`);
  }
});

test('сбой посреди вставки откатывает всё (транзакция)', () => {
  const { db } = filled();
  const before = dump(db);
  const d = JSON.parse(JSON.stringify(exportData(db, 0)));
  d.activity_log.push({ ts: 1, node_id: null, event_id: null, value: null, source: 'x' });
  // файл валидный, поэтому сбой имитируем: первый INSERT в журнал падает, когда события и выполнения уже вставлены,
  // а журнал после DELETE пуст — частичное состояние обязано отличаться от исходного, иначе тест не отличит откат от его отсутствия
  const orig = db.prepare.bind(db);
  let n = 0;
  db.prepare = (sql) => {
    const st = orig(sql);
    if (!/INSERT INTO activity_log/.test(sql)) return st;
    return { run: (...a) => { if (++n === 1) throw new Error('сбой диска'); return st.run(...a); } };
  };
  assert.throws(() => importData(db, d), /сбой диска/);
  db.prepare = orig;
  assert.equal(dump(db), before);
});
