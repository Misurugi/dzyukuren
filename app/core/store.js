'use strict';
const { DatabaseSync } = require('node:sqlite');
const { fmtDate, expandDates, occurrenceTs, snoozeTarget } = require('./scheduler');

const MIGRATIONS = [
  `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    start_date TEXT NOT NULL,
    time TEXT NOT NULL,
    repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none','daily','weekly')),
    repeat_days TEXT NOT NULL DEFAULT '[]',
    until TEXT,
    node_id TEXT,
    value_type TEXT NOT NULL DEFAULT 'mark' CHECK (value_type IN ('mark','count','minutes')),
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE occurrences (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('done','snoozed','skipped')),
    snooze_until INTEGER,
    done_at INTEGER,
    value REAL,
    UNIQUE (event_id, date)
  );
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Журнал активности (источник правды для фазы 2); в фазе 1 только схема.
  CREATE TABLE activity_log (
    id INTEGER PRIMARY KEY,
    ts INTEGER NOT NULL,
    node_id TEXT,
    event_id INTEGER,
    value REAL,
    source TEXT NOT NULL
  );
  `,
  // Фаза 2 (журнал — источник правды): сфера и минуты для колеса, вид записи, XP для штрафов, ключ-ссылка на выполнение.
  // kind: done — выполнено; penalty — штраф регресса (xp < 0); forgive — «Простить» (снимает штраф по ref).
  `
  ALTER TABLE activity_log ADD COLUMN sphere TEXT;
  ALTER TABLE activity_log ADD COLUMN minutes REAL;
  ALTER TABLE activity_log ADD COLUMN kind TEXT NOT NULL DEFAULT 'done' CHECK (kind IN ('done','penalty','forgive'));
  ALTER TABLE activity_log ADD COLUMN xp REAL;
  ALTER TABLE activity_log ADD COLUMN ref TEXT;
  CREATE UNIQUE INDEX activity_log_ref ON activity_log (ref, kind) WHERE ref IS NOT NULL;
  CREATE INDEX activity_log_node ON activity_log (node_id, ts);
  `,
  // Статус «освоено» липкий (REQ-3.5): хранится отдельно от журнала, откатом журнала не снимается.
  // source: auto — условия выполнены; calibration — отмечено при калибровке; manual — вручную.
  `
  CREATE TABLE node_state (
    node_id TEXT PRIMARY KEY,
    mastered_at INTEGER NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('auto','calibration','manual'))
  );
  `,
  // Вариант A (решение Athos 24.10.2026): выполненное событие, привязанное к узлу, даёт XP (по умолчанию 10).
  `
  ALTER TABLE events ADD COLUMN xp INTEGER NOT NULL DEFAULT 10 CHECK (xp BETWEEN 0 AND 1000);
  `,
  // 29.10.2026: длительность события (шаг 15 минут; планировщик не ставит события внахлёст) и признак «поставлено автопланированием».
  `
  ALTER TABLE events ADD COLUMN duration INTEGER NOT NULL DEFAULT 30 CHECK (duration BETWEEN 15 AND 480 AND duration % 15 = 0);
  ALTER TABLE events ADD COLUMN auto INTEGER NOT NULL DEFAULT 0 CHECK (auto IN (0, 1));
  `,
];

const EVENT_XP_DEFAULT = 10;
const EVENT_DURATION_DEFAULT = 30;

const MASTER_SOURCES = ['auto', 'calibration', 'manual'];

const LOG_KINDS = ['done', 'penalty', 'forgive'];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Запись журнала проверяется до вставки: журнал — источник правды, мусор в нём ломает все расчёты.
function validateLog(a) {
  if (!Number.isInteger(a.ts) || a.ts < 0) throw new Error('Журнал: неверное время');
  if (typeof a.source !== 'string' || !a.source) throw new Error('Журнал: не указан источник');
  if (!LOG_KINDS.includes(a.kind)) throw new Error('Журнал: неизвестный вид записи');
  for (const k of ['value', 'minutes', 'xp']) if (a[k] != null && !isNum(a[k])) throw new Error(`Журнал: «${k}» не число`);
  if (a.minutes != null && a.minutes < 0) throw new Error('Журнал: минуты не могут быть отрицательными');
  if (a.kind === 'penalty' && !(a.xp < 0)) throw new Error('Журнал: у штрафа XP должен быть отрицательным');
  if (a.kind !== 'penalty' && a.xp != null && a.xp < 0) throw new Error('Журнал: отрицательный XP только у штрафа');
  if ((a.kind === 'penalty' || a.kind === 'forgive') && !a.ref) throw new Error('Журнал: штраф и прощение несут ссылку');
}

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  const v = db.prepare('PRAGMA user_version').get().user_version;
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}

const rowToEvent = (r) => (r ? { ...r, repeat_days: JSON.parse(r.repeat_days), active: !!r.active, auto: !!r.auto } : null);

function validateEvent(e) {
  if (!e.title || !String(e.title).trim()) throw new Error('Название обязательно');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.start_date || '')) throw new Error('Неверная дата');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(e.time || '')) throw new Error('Неверное время');
  if (e.xp !== undefined && !(Number.isInteger(e.xp) && e.xp >= 0 && e.xp <= 1000)) throw new Error('XP события: целое 0–1000');
  if (e.duration !== undefined && !(Number.isInteger(e.duration) && e.duration >= 15 && e.duration <= 480 && e.duration % 15 === 0)) throw new Error('Длительность: от 15 до 480 минут шагом 15');
  if (e.auto !== undefined && typeof e.auto !== 'boolean' && e.auto !== 0 && e.auto !== 1) throw new Error('Признак автопланирования: да или нет');
  if (e.repeat === 'weekly' && e.repeat_days && !e.repeat_days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) {
    throw new Error('Дни недели: 1–7');
  }
}

function createStore(db, clock = () => Date.now()) {
  const occRef = (eventId, date) => `ev:${eventId}|${date}`;
  const LOG_COLS = 'ts, node_id, event_id, value, source, sphere, minutes, kind, xp, ref';
  const normLog = (a) => ({ node_id: null, event_id: null, value: null, sphere: null, minutes: null, kind: 'done', xp: null, ref: null, ...a });

  // Запись с ключом (ref, kind) заменяется, без ключа — просто добавляется.
  function addLog(a) {
    const r = normLog({ ts: clock(), ...a });
    validateLog(r);
    const vals = [r.ts, r.node_id, r.event_id, r.value, r.source, r.sphere, r.minutes, r.kind, r.xp, r.ref];
    const sql = r.ref
      ? `INSERT INTO activity_log (${LOG_COLS}) VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT (ref, kind) WHERE ref IS NOT NULL DO UPDATE SET ts=excluded.ts, node_id=excluded.node_id, event_id=excluded.event_id,
           value=excluded.value, source=excluded.source, sphere=excluded.sphere, minutes=excluded.minutes, xp=excluded.xp`
      : `INSERT INTO activity_log (${LOG_COLS}) VALUES (?,?,?,?,?,?,?,?,?,?)`;
    db.prepare(sql).run(...vals);
  }

  function listLog({ from = 0, to = Number.MAX_SAFE_INTEGER, node_id = null, kind = null } = {}) {
    let sql = 'SELECT * FROM activity_log WHERE ts BETWEEN ? AND ?';
    const p = [from, to];
    if (node_id) { sql += ' AND node_id = ?'; p.push(node_id); }
    if (kind) { sql += ' AND kind = ?'; p.push(kind); }
    return db.prepare(sql + ' ORDER BY ts, id').all(...p);
  }

  // ---------- статус узлов ----------
  const getMastered = () => new Map(db.prepare('SELECT node_id, mastered_at, source FROM node_state').all().map((r) => [r.node_id, { at: r.mastered_at, source: r.source }]));

  // Освоенное не перезаписывается: повторный вызов ничего не меняет (липкость).
  function setMastered(nodeId, source = 'auto', at = clock()) {
    if (!nodeId || typeof nodeId !== 'string') throw new Error('Узел: не указан id');
    if (!MASTER_SOURCES.includes(source)) throw new Error('Узел: неизвестный источник освоения');
    if (!Number.isInteger(at) || at < 0) throw new Error('Узел: неверное время');
    db.prepare('INSERT OR IGNORE INTO node_state (node_id, mastered_at, source) VALUES (?,?,?)').run(nodeId, at, source);
  }

  // Откатить можно только калибровку (ошибся при отметке «уже освоено»); освоенное в игре не снимается.
  function clearCalibration(nodeId) {
    return Number(db.prepare(`DELETE FROM node_state WHERE node_id = ? AND source = 'calibration'`).run(nodeId).changes) > 0;
  }

  // REQ-3.3: прогресс без события — отметка из карточки узла.
  const markNode = (nodeId, value = null) => addLog({ node_id: nodeId, value, source: 'mark' });

  // Снять запись журнала по ключу (ref, kind): штрафы и прощения, потерявшие основание.
  const removeLog = (ref, kind) => Number(db.prepare('DELETE FROM activity_log WHERE ref = ? AND kind = ?').run(ref, kind).changes);

  const dropDoneLog = (eventId, date) => db.prepare(`DELETE FROM activity_log WHERE ref = ? AND kind = 'done'`).run(occRef(eventId, date));

  const getEvent = (id) => rowToEvent(db.prepare('SELECT * FROM events WHERE id = ?').get(id));

  function addEvent(e) {
    const ev = { note: '', repeat: 'none', repeat_days: [], until: null, node_id: null, value_type: 'mark', xp: EVENT_XP_DEFAULT, duration: EVENT_DURATION_DEFAULT, auto: false, ...e };
    validateEvent(ev);
    const r = db
      .prepare(
        `INSERT INTO events (title, note, start_date, time, repeat, repeat_days, until, node_id, value_type, xp, duration, auto, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(ev.title.trim(), ev.note, ev.start_date, ev.time, ev.repeat, JSON.stringify(ev.repeat_days), ev.until, ev.node_id, ev.value_type, ev.xp, ev.duration, ev.auto ? 1 : 0, clock());
    return Number(r.lastInsertRowid);
  }

  function updateEvent(id, patch) {
    const ev = { ...getEvent(id), ...patch };
    validateEvent(ev);
    db.prepare(
      `UPDATE events SET title=?, note=?, start_date=?, time=?, repeat=?, repeat_days=?, until=?, node_id=?, value_type=?, xp=?, duration=?, auto=?, active=? WHERE id=?`
    ).run(ev.title.trim(), ev.note, ev.start_date, ev.time, ev.repeat, JSON.stringify(ev.repeat_days), ev.until, ev.node_id, ev.value_type, ev.xp, ev.duration, ev.auto ? 1 : 0, ev.active ? 1 : 0, id);
  }

  const deleteEvent = (id) => db.prepare('DELETE FROM events WHERE id = ?').run(id);
  const listEvents = () => db.prepare('SELECT * FROM events ORDER BY start_date, time').all().map(rowToEvent);

  // Экземпляры событий в диапазоне дат вместе со статусом (для календаря).
  function occurrencesInRange(from, to) {
    const out = [];
    const rows = db.prepare('SELECT * FROM occurrences WHERE date BETWEEN ? AND ?').all(from, to);
    const byKey = new Map(rows.map((r) => [`${r.event_id}|${r.date}`, r]));
    for (const ev of listEvents().filter((e) => e.active)) {
      for (const date of expandDates(ev, from, to)) {
        const o = byKey.get(`${ev.id}|${date}`);
        out.push({ event_id: ev.id, title: ev.title, date, time: ev.time, duration: ev.duration, auto: ev.auto, node_id: ev.node_id, value_type: ev.value_type, status: o ? o.status : 'pending', value: o ? o.value : null });
      }
    }
    return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  function upsertOcc(eventId, date, fields) {
    const cur = db.prepare('SELECT * FROM occurrences WHERE event_id=? AND date=?').get(eventId, date);
    const next = { status: null, snooze_until: null, done_at: null, value: null, ...cur, ...fields };
    db.prepare(
      `INSERT INTO occurrences (event_id, date, status, snooze_until, done_at, value) VALUES (?,?,?,?,?,?)
       ON CONFLICT(event_id, date) DO UPDATE SET status=excluded.status, snooze_until=excluded.snooze_until, done_at=excluded.done_at, value=excluded.value`
    ).run(eventId, date, next.status, next.snooze_until, next.done_at, next.value);
  }

  // Выполнение и запись журнала — в одной транзакции: журнал не должен расходиться с отметкой в календаре.
  function atomically(fn) {
    db.exec('BEGIN');
    try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  function complete(eventId, date, value = null) {
    const ev = getEvent(eventId);
    atomically(() => {
      const now = clock();
      upsertOcc(eventId, date, { status: 'done', snooze_until: null, done_at: now, value });
      addLog({
        ts: now, node_id: ev?.node_id ?? null, event_id: eventId, value, source: 'event', ref: occRef(eventId, date),
        xp: ev?.node_id ? ev.xp : null, // XP за квест: только у события, привязанного к узлу
        minutes: ev?.value_type === 'minutes' && value != null ? value : null,
      });
    });
  }
  // Пропуск, отложка и переоткрытие снимают «выполнено» и его запись журнала: прогресс считается только из журнала.
  function skip(eventId, date) {
    atomically(() => { upsertOcc(eventId, date, { status: 'skipped', snooze_until: null }); dropDoneLog(eventId, date); });
  }
  function snooze(eventId, date, kind) {
    const until = snoozeTarget(kind, clock());
    atomically(() => { upsertOcc(eventId, date, { status: 'snoozed', snooze_until: until }); dropDoneLog(eventId, date); });
    return until;
  }
  // REQ-3.5: вернуть экземпляр в «не отмечено».
  function reopen(eventId, date) {
    atomically(() => { db.prepare('DELETE FROM occurrences WHERE event_id=? AND date=?').run(eventId, date); dropDoneLog(eventId, date); });
  }

  // Настройки пользователя: JSON в meta под префиксом cfg:. Битый JSON читается как значение по умолчанию.
  function getSetting(key, fallback = null) {
    const raw = db.prepare('SELECT value FROM meta WHERE key=?').get(`cfg:${key}`)?.value;
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }
  const setSetting = (key, value) => db.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(`cfg:${key}`, JSON.stringify(value));

  const getMeta = (k) => db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value ?? null;
  const setMeta = (k, v) => db.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));

  // То, что пора показать сейчас: сработавшие и не закрытые экземпляры.
  // Просмотр назад — от последнего запуска (REQ-1.4); missed=true, если срок прошёл раньше, чем за минуту до now.
  // since — момент прошлого запуска, зафиксированный на старте сессии: last_run обновляется на каждом тике,
  // и без явного since окно просмотра назад схлопнулось бы до суток сразу после первого скана.
  function getDue(now = clock(), since = Number(getMeta('last_run')) || 0) {
    const lastRun = since;
    // Первый запуск (last_run нет) — смотрим только сегодня, вчерашнее на свежей установке не всплывает.
    const from = fmtDate(new Date(lastRun ? lastRun - 24 * 3600 * 1000 : now));
    const to = fmtDate(new Date(now));
    const rows = db.prepare('SELECT * FROM occurrences WHERE date BETWEEN ? AND ?').all(from, to);
    const byKey = new Map(rows.map((r) => [`${r.event_id}|${r.date}`, r]));
    const due = [];
    for (const ev of listEvents().filter((e) => e.active)) {
      for (const date of expandDates(ev, from, to)) {
        const at = occurrenceTs(date, ev.time);
        if (at > now || at < ev.created_at) continue;
        const o = byKey.get(`${ev.id}|${date}`);
        if (o && (o.status === 'done' || o.status === 'skipped')) continue;
        if (o && o.status === 'snoozed' && o.snooze_until > now) continue;
        const ready = o && o.status === 'snoozed' ? o.snooze_until : at;
        due.push({ event_id: ev.id, title: ev.title, note: ev.note, date, time: ev.time, value_type: ev.value_type, at, ready, missed: now - ready > 60000 });
      }
    }
    return due.sort((a, b) => a.at - b.at);
  }

  return { addEvent, updateEvent, deleteEvent, getEvent, listEvents, occurrencesInRange, complete, skip, snooze, reopen, addLog, listLog, getMastered, setMastered, clearCalibration, markNode, getSetting, setSetting, removeLog, atomically, getMeta, setMeta, getDue };
}

module.exports = { openDb, createStore, validateEvent, validateLog, LOG_KINDS, MASTER_SOURCES, MIGRATIONS, EVENT_XP_DEFAULT, EVENT_DURATION_DEFAULT };
