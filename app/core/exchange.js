'use strict';
// Экспорт/импорт всех данных в JSON (REQ-1.5). Импорт — полная замена, в одной транзакции:
// сначала валидация всего файла, БД не трогается, пока файл не признан целым.
const { validateEvent, validateLog, MASTER_SOURCES, EVENT_XP_DEFAULT, EVENT_DURATION_DEFAULT } = require('./store');
const { validateExpert } = require('./settings');
const { validateHabit } = require('./habits');
const { validateProfile, validateBranchPrefsShape } = require('./onboarding');
const { validateList: validateCustomRoots } = require('./achievements');
const { validateIds: validateTemplateIds } = require('./templates');
const { validateList: validatePresets } = require('./presets');
const { validateList: validatePaths } = require('./paths');
const { validateAutoplan } = require('./autoplan');

const FORMAT = 'dzyukuren';
const VERSION = 9; // 9: события несут duration и auto, настройка autoplan; 8: settings Пути (paths, path_seq); 7: settings пресеты (presets, preset_seq); 6: settings шаблоны (templates_on); 5: settings профиль, ветки, мастер; 2: журнал несёт sphere, minutes, kind, xp, ref; 3: node_state; 4: settings (экспертный режим, свои привычки, недельные цели). Файлы версий 1–3 читаются
const OCC_STATUS = ['done', 'snoozed', 'skipped'];
const REPEAT = ['none', 'daily', 'weekly'];
const VALUE_TYPE = ['mark', 'count', 'minutes'];

// Настройки лежат в meta под префиксом cfg:. В файл идут по белому списку, остальное содержимое meta (звуки, last_run) не экспортируется.
const SETTING_KEYS = ['expert', 'habits_custom', 'cadence', 'habit_seq', 'regress_since', 'profile', 'branch_prefs', 'wizard_done', 'custom_roots', 'custom_root_seq', 'templates_on', 'presets', 'preset_seq', 'paths', 'path_seq', 'autoplan'];

function readSettings(db) {
  const out = {};
  for (const k of SETTING_KEYS) {
    const raw = db.prepare('SELECT value FROM meta WHERE key=?').get(`cfg:${k}`)?.value;
    if (raw == null) continue;
    try { out[k] = JSON.parse(raw); } catch (e) { /* битое значение в файл не пишем */ }
  }
  return out;
}

function exportData(db, now = Date.now()) {
  const events = db.prepare('SELECT * FROM events ORDER BY id').all().map((e) => ({ ...e, repeat_days: JSON.parse(e.repeat_days), active: !!e.active }));
  return {
    format: FORMAT,
    version: VERSION,
    exported_at: now,
    events,
    occurrences: db.prepare('SELECT * FROM occurrences ORDER BY id').all(),
    activity_log: db.prepare('SELECT * FROM activity_log ORDER BY id').all(),
    node_state: db.prepare('SELECT * FROM node_state ORDER BY node_id').all(),
    settings: readSettings(db),
  };
}

const fail = (msg) => { throw new Error(`Файл не подходит: ${msg}`); };
const isInt = (v) => Number.isInteger(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function validateSettings(st) {
  if (st == null) return;
  if (typeof st !== 'object' || Array.isArray(st)) fail('«settings» не объект');
  for (const k of Object.keys(st)) if (!SETTING_KEYS.includes(k)) fail(`неизвестная настройка «${k}»`);
  try {
    if (st.expert !== undefined) validateExpert(st.expert);
    if (st.habits_custom !== undefined) {
      if (!Array.isArray(st.habits_custom) || st.habits_custom.length > 30) fail('свои привычки: список до 30');
      const ids = new Set();
      for (const h of st.habits_custom) {
        validateHabit(h, { custom: true });
        if (ids.has(h.id)) fail(`свои привычки: повторный id ${h.id}`);
        ids.add(h.id);
      }
    }
    if (st.cadence !== undefined) {
      if (!st.cadence || typeof st.cadence !== 'object' || Array.isArray(st.cadence)) fail('недельные цели: ожидался объект');
      for (const [id, n] of Object.entries(st.cadence)) if (!/^[a-z][a-z0-9_]{0,31}$/.test(id) || !isInt(n) || n < 0 || n > 6) fail(`недельная цель «${id}»: 0–6`);
    }
    if (st.habit_seq !== undefined && (!isInt(st.habit_seq) || st.habit_seq < 0)) fail('счётчик привычек: неотрицательное целое');
    if (st.regress_since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(st.regress_since)) fail('начало регресса: дата ГГГГ-ММ-ДД');
    if (st.profile !== undefined) validateProfile(st.profile);
    if (st.branch_prefs !== undefined) validateBranchPrefsShape(st.branch_prefs);
    if (st.custom_roots !== undefined) validateCustomRoots(st.custom_roots);
    if (st.custom_root_seq !== undefined && (!isInt(st.custom_root_seq) || st.custom_root_seq < 0)) fail('счётчик достижений: неотрицательное целое');
    if (st.autoplan !== undefined) validateAutoplan(st.autoplan);
    if (st.paths !== undefined) validatePaths(st.paths);
    if (st.path_seq !== undefined && (!isInt(st.path_seq) || st.path_seq < 0)) fail('счётчик Путей: неотрицательное целое');
    if (st.presets !== undefined) validatePresets(st.presets);
    if (st.preset_seq !== undefined && (!isInt(st.preset_seq) || st.preset_seq < 0)) fail('счётчик пресетов: неотрицательное целое');
    if (st.templates_on !== undefined) validateTemplateIds(st.templates_on);
    if (st.wizard_done !== undefined && typeof st.wizard_done !== 'boolean') fail('«мастер пройден»: да или нет');
  } catch (err) {
    if (/^Файл не подходит/.test(err.message)) throw err;
    fail(err.message);
  }
}

function validate(data) {
  if (!data || typeof data !== 'object' || data.format !== FORMAT) fail('это не экспорт Дзюкурэн');
  if (!isInt(data.version) || data.version > VERSION) fail(`версия формата ${data.version} новее, чем умеет приложение`);
  for (const k of ['events', 'occurrences', 'activity_log']) if (!Array.isArray(data[k])) fail(`нет списка «${k}»`);
  if (data.node_state != null && !Array.isArray(data.node_state)) fail('«node_state» не список');
  validateSettings(data.settings);
  const nodes = new Set();
  for (const s of data.node_state || []) {
    if (!s || typeof s.node_id !== 'string' || !s.node_id || nodes.has(s.node_id)) fail('у освоенного узла неверный или повторный id');
    nodes.add(s.node_id);
    if (!isInt(s.mastered_at) || s.mastered_at < 0) fail(`узел ${s.node_id}: неверное время освоения`);
    if (!MASTER_SOURCES.includes(s.source)) fail(`узел ${s.node_id}: неизвестный источник освоения`);
  }
  const ids = new Set();
  for (const e of data.events) {
    if (!isInt(e.id) || e.id < 1 || ids.has(e.id)) fail('у события неверный или повторный id');
    ids.add(e.id);
    try { validateEvent(e); } catch (err) { fail(`событие #${e.id}: ${err.message}`); }
    if (!REPEAT.includes(e.repeat)) fail(`событие #${e.id}: неизвестный повтор`);
    if (!VALUE_TYPE.includes(e.value_type)) fail(`событие #${e.id}: неизвестный тип значения`);
    if (!Array.isArray(e.repeat_days)) fail(`событие #${e.id}: дни недели не список`);
    if (!isInt(e.created_at)) fail(`событие #${e.id}: нет времени создания`);
  }
  const seen = new Set();
  for (const o of data.occurrences) {
    if (!ids.has(o.event_id)) fail('запись выполнения ссылается на несуществующее событие');
    if (!OCC_STATUS.includes(o.status)) fail(`неизвестный статус «${o.status}»`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date || '')) fail('у записи выполнения неверная дата');
    const k = `${o.event_id}|${o.date}`;
    if (seen.has(k)) fail('повторная запись выполнения за один день');
    seen.add(k);
    if (o.value != null && !isNum(o.value)) fail('значение выполнения не число');
  }
  for (const a of data.activity_log) {
    if (!isInt(a.ts) || typeof a.source !== 'string') fail('битая запись журнала активности');
    try { validateLog({ kind: 'done', ...a }); } catch (err) { fail(err.message); }
  }
}

function importData(db, data) {
  validate(data);
  db.exec('BEGIN');
  try {
    // ON DELETE CASCADE снесёт occurrences вместе с events; activity_log чистим отдельно.
    db.exec(`DELETE FROM events; DELETE FROM activity_log; DELETE FROM node_state; DELETE FROM meta WHERE key LIKE 'cfg:%';`);
    const insE = db.prepare(`INSERT INTO events (id, title, note, start_date, time, repeat, repeat_days, until, node_id, value_type, xp, duration, auto, active, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const e of data.events) {
      insE.run(e.id, e.title.trim(), e.note ?? '', e.start_date, e.time, e.repeat, JSON.stringify(e.repeat_days), e.until ?? null, e.node_id ?? null, e.value_type, e.xp ?? EVENT_XP_DEFAULT, e.duration ?? EVENT_DURATION_DEFAULT, e.auto ? 1 : 0, e.active === false ? 0 : 1, e.created_at);
    }
    const insO = db.prepare('INSERT INTO occurrences (event_id, date, status, snooze_until, done_at, value) VALUES (?,?,?,?,?,?)');
    for (const o of data.occurrences) insO.run(o.event_id, o.date, o.status, o.snooze_until ?? null, o.done_at ?? null, o.value ?? null);
    const insA = db.prepare('INSERT INTO activity_log (ts, node_id, event_id, value, source, sphere, minutes, kind, xp, ref) VALUES (?,?,?,?,?,?,?,?,?,?)');
    for (const a of data.activity_log) {
      insA.run(a.ts, a.node_id ?? null, a.event_id ?? null, a.value ?? null, a.source, a.sphere ?? null, a.minutes ?? null, a.kind ?? 'done', a.xp ?? null, a.ref ?? null);
    }
    const insM = db.prepare('INSERT INTO meta (key, value) VALUES (?,?)');
    for (const [k, v] of Object.entries(data.settings || {})) insM.run(`cfg:${k}`, JSON.stringify(v));
    const insN = db.prepare('INSERT INTO node_state (node_id, mastered_at, source) VALUES (?,?,?)');
    for (const s of data.node_state || []) insN.run(s.node_id, s.mastered_at, s.source);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { events: data.events.length, occurrences: data.occurrences.length, activity_log: data.activity_log.length, node_state: (data.node_state || []).length };
}

module.exports = { exportData, importData, FORMAT, VERSION };
