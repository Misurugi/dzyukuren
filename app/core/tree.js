'use strict';
// Дерево умений: чистая логика без БД, таймеров и Electron.
// Пак (dzy-pack/1) -> validatePack -> loadPack (id получают префикс пака) -> evaluate(pack, log, mastered, now, ctx).
// Прогресс считается только из журнала (REQ-3.2); статус «освоено» липкий и хранится отдельно (REQ-3.5).

const PACK_FORMAT = 'dzy-pack/1';
const KINDS = ['root', 'node', 'refresh'];
const COND_TYPES = ['once', 'sum', 'streak', 'record', 'habit_streak', 'balance'];
const STREAK_UNITS = ['day', 'week', 'month'];
const WINDOW_UNITS = ['day', 'month'];
const ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const MAX_NODES = 300;
const MAX_TEXT = 400;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v, max = MAX_TEXT) => typeof v === 'string' && v.length > 0 && v.length <= max;

function fail(msg) { throw new Error(`Пак не подходит: ${msg}`); }

function validateCond(c, where) {
  if (!c || typeof c !== 'object' || !COND_TYPES.includes(c.type)) fail(`${where}: неизвестный тип условия`);
  if (!isStr(c.text)) fail(`${where}: у условия нет текста (до ${MAX_TEXT} символов)`);
  if (c.type === 'sum' || c.type === 'record') {
    if (!isNum(c.need) || c.need <= 0) fail(`${where}: «need» должно быть положительным числом`);
    if (!isStr(c.unit, 16)) fail(`${where}: не указана единица`);
  }
  if (c.type === 'sum' && c.window != null) {
    if (!c.window || !WINDOW_UNITS.includes(c.window.unit) || !Number.isInteger(c.window.n) || c.window.n < 1 || c.window.n > 120) fail(`${where}: неверное окно накопления`);
  }
  if (c.type === 'streak') {
    if (!Number.isInteger(c.n) || c.n < 2 || c.n > 3650) fail(`${where}: длина серии 2–3650`);
    if (!STREAK_UNITS.includes(c.unit)) fail(`${where}: единица серии day / week / month`);
  }
  if (c.type === 'habit_streak') {
    if (!Number.isInteger(c.n) || c.n < 1 || c.n > 3650) fail(`${where}: длина серии привычки 1–3650`);
    if (!Array.isArray(c.habits) || !c.habits.length || !c.habits.every((h) => ID_RE.test(h))) fail(`${where}: список привычек пуст или с неверными id`);
  }
  if (c.type === 'balance') {
    if (!ID_RE.test(c.sphere || '') || !isNum(c.min) || c.min < 0 || c.min > 100 || !Number.isInteger(c.months) || c.months < 1) fail(`${where}: неверное условие баланса`);
  }
}

// Структура пака: уникальные id, родители существуют, цикла нет, у корня XP 0.
function validatePack(pack) {
  if (!pack || typeof pack !== 'object' || pack.format !== PACK_FORMAT) fail('это не пак dzy-pack/1');
  if (!ID_RE.test(pack.id || '')) fail('неверный id пака');
  if (!isStr(pack.name, 60)) fail('нет названия пака');
  if (!Number.isInteger(pack.version) || pack.version < 1) fail('неверная версия пака');
  if (!Array.isArray(pack.branches) || !pack.branches.length) fail('нет веток');
  if (!Array.isArray(pack.nodes) || !pack.nodes.length) fail('нет узлов');
  if (pack.nodes.length > MAX_NODES) fail(`узлов больше ${MAX_NODES}`);
  const branches = new Set();
  for (const b of pack.branches) {
    if (!b || !ID_RE.test(b.id || '') || branches.has(b.id)) fail('у ветки неверный или повторный id');
    branches.add(b.id);
    if (!isStr(b.name, 40)) fail(`ветка ${b.id}: нет названия`);
    if (!/^#[0-9a-fA-F]{6}$/.test(b.color || '')) fail(`ветка ${b.id}: цвет #rrggbb`);
  }
  // Шаблоны: необязательные наборы узлов, которые человек включает сам (узлы помечены полем tpl)
  const tpls = new Set();
  for (const t of pack.templates || []) {
    if (!t || !ID_RE.test(t.id || '') || tpls.has(t.id)) fail('у шаблона неверный или повторный id');
    if (!isStr(t.name, 60) || (t.sub != null && !isStr(t.sub, 200))) fail(`шаблон ${t.id}: нужны название и описание`);
    tpls.add(t.id);
  }
  const ids = new Set();
  for (const n of pack.nodes) {
    if (!n || !ID_RE.test(n.id || '') || ids.has(n.id)) fail('у узла неверный или повторный id');
    ids.add(n.id);
  }
  for (const n of pack.nodes) {
    const w = `узел ${n.id}`;
    if (!branches.has(n.branch)) fail(`${w}: неизвестная ветка`);
    if (n.tpl != null && !tpls.has(n.tpl)) fail(`${w}: неизвестный шаблон «${n.tpl}»`);
    if (n.no_auto != null && typeof n.no_auto !== 'boolean') fail(`${w}: «не автопланировать» — да или нет`);
    if (!KINDS.includes(n.kind)) fail(`${w}: неизвестный вид`);
    if (!isStr(n.title, 80)) fail(`${w}: нет названия (до 80 символов)`);
    if (!isNum(n.xp) || n.xp < 0 || n.xp > 1000) fail(`${w}: XP 0–1000`);
    if (n.kind === 'root' && n.xp !== 0) fail(`${w}: у корня XP должен быть 0`);
    if (!Array.isArray(n.parents) || n.parents.some((p) => !ids.has(p) || p === n.id)) fail(`${w}: родитель не найден`);
    if (!Array.isArray(n.conds) || !n.conds.length) fail(`${w}: нет условий`);
    n.conds.forEach((c, i) => validateCond(c, `${w}, условие ${i + 1}`));
  }
  // Цикл: обход в глубину по родителям.
  const state = new Map();
  const byId = new Map(pack.nodes.map((n) => [n.id, n]));
  const visit = (id) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) fail(`цикл в родителях узла ${id}`);
    state.set(id, 1);
    for (const p of byId.get(id).parents) visit(p);
    state.set(id, 2);
  };
  for (const n of pack.nodes) visit(n.id);
  return true;
}

// Узлы получают id «пак.узел»: пак можно переустановить или добавить второй, не столкнувшись по id.
function loadPack(pack) {
  validatePack(pack);
  const q = (id) => `${pack.id}.${id}`;
  return {
    id: pack.id, name: pack.name, version: pack.version,
    branches: pack.branches.map((b) => ({ ...b })),
    templates: (pack.templates || []).map((t) => ({ ...t })),
    nodes: pack.nodes.map((n) => ({ ...n, id: q(n.id), parents: n.parents.map(q), pack: pack.id })),
  };
}

// Рабочий пак: узлы выключенных шаблонов в расчёт не идут. Освоенное в них хранится и вернётся при включении.
function activePack(pack, enabled) {
  const on = new Set(enabled);
  return { ...pack, nodes: pack.nodes.filter((n) => !n.tpl || on.has(n.tpl)) };
}

// ---------- даты: индексы периодов по локальному календарю (канон — scheduler.js) ----------
const { fmtDay, idxOfDay, weekOfDayIdx, DAY } = require('./scheduler');
const dayIdx = (ts) => idxOfDay(fmtDay(ts));
const weekIdx = (ts) => weekOfDayIdx(dayIdx(ts));
const monthIdx = (ts) => { const d = new Date(ts); return d.getFullYear() * 12 + d.getMonth(); };
const PERIOD = { day: dayIdx, week: weekIdx, month: monthIdx };

function startOfDay(ts) { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }

// Начало скользящего окна: n=1 день — только сегодня; n месяцев — от того же числа n месяцев назад.
function windowStart(win, now) {
  if (!win) return 0;
  const d = new Date(now);
  if (win.unit === 'day') return startOfDay(now) - (win.n - 1) * DAY;
  return new Date(d.getFullYear(), d.getMonth() - win.n, d.getDate()).getTime();
}

// Длина серии подряд идущих периодов с записью. Текущий период, пока в нём нет записи, серию не обрывает.
function streakLength(timestamps, unit, now) {
  const f = PERIOD[unit];
  const set = new Set(timestamps.map(f));
  const cur = f(now);
  let p = set.has(cur) ? cur : cur - 1;
  let n = 0;
  while (set.has(p)) { n++; p--; }
  return n;
}

const amountOf = (e, unit) => (unit === 'мин' ? (e.minutes ?? e.value ?? 0) : (e.value ?? 1));

// ---------- условия ----------
// Считаются только записи вида done по этому узлу. once закрывается явной отметкой (source 'mark');
// у узла, где одни once-условия, ещё и выполнением привязанного события.
function evalCond(c, node, entries, now, ctx) {
  const list = entries.filter((e) => e.node_id === node.id && (e.kind || 'done') === 'done');
  switch (c.type) {
    case 'once': {
      const onlyOnce = node.conds.every((x) => x.type === 'once');
      const ok = list.some((e) => e.source === 'mark' || (onlyOnce && e.source === 'event'));
      return { met: ok, have: ok ? 1 : 0, need: 1 };
    }
    case 'sum': {
      const from = windowStart(c.window, now);
      const have = list.filter((e) => e.ts >= from && e.ts <= now).reduce((a, e) => a + amountOf(e, c.unit), 0);
      return { met: have >= c.need, have, need: c.need };
    }
    case 'record': {
      const have = list.reduce((a, e) => Math.max(a, amountOf(e, c.unit)), 0);
      return { met: have >= c.need, have, need: c.need };
    }
    case 'streak': {
      const have = streakLength(list.filter((e) => e.ts <= now).map((e) => e.ts), c.unit, now);
      return { met: have >= c.n, have, need: c.n };
    }
    case 'habit_streak': {
      if (!ctx || typeof ctx.habitStreak !== 'function') return { met: false, have: 0, need: c.n, pending: true };
      const have = Math.min(...c.habits.map((h) => ctx.habitStreak(h, now)));
      return { met: have >= c.n, have, need: c.n };
    }
    case 'balance': {
      if (!ctx || typeof ctx.balanceHeld !== 'function') return { met: false, have: 0, need: c.months, pending: true };
      const have = ctx.balanceHeld(c.sphere, c.min, now);
      return { met: have >= c.months, have, need: c.months };
    }
    default: return { met: false, have: 0, need: 1 };
  }
}

// mastered: Map id -> { at, source }. Возвращает статусы всех узлов и список освоенных при этом расчёте.
// Освоение каскадом: освоенный родитель может открыть ребёнка, чьи условия уже выполнены по старому журналу.
function evaluate(pack, log, mastered, now, ctx = {}) {
  const byId = new Map(pack.nodes.map((n) => [n.id, n]));
  const done = new Map(mastered);
  const newly = [];
  const calc = (n) => n.conds.map((c) => evalCond(c, n, log, now, ctx));
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of pack.nodes) {
      if (done.has(n.id)) continue;
      if (!n.parents.every((p) => done.has(p))) continue;
      if (calc(n).every((r) => r.met)) {
        done.set(n.id, { at: now, source: 'auto' });
        newly.push(n.id);
        changed = true;
      }
    }
  }
  const status = new Map();
  for (const n of pack.nodes) {
    const open = n.parents.every((p) => done.has(p));
    const conds = calc(n);
    status.set(n.id, {
      status: done.has(n.id) ? 'mastered' : open ? 'available' : 'locked',
      conds,
      progress: conds.length ? conds.reduce((a, r) => a + Math.min(1, r.need ? r.have / r.need : 0), 0) / conds.length : 0,
    });
  }
  return { status, newly, mastered: done, byId };
}

// ---------- XP и уровень ----------
const XP_PER_LEVEL = 1500;

// XP — только за освоенные узлы (награда узла). Уровень начинается с 1.
function totalXp(pack, mastered) {
  const xp = new Map(pack.nodes.map((n) => [n.id, n.xp]));
  let sum = 0;
  for (const id of mastered.keys()) sum += xp.get(id) ?? 0;
  return sum;
}

function levelOf(xp) {
  const total = Math.max(0, xp);
  return { level: 1 + Math.floor(total / XP_PER_LEVEL), into: total % XP_PER_LEVEL, size: XP_PER_LEVEL };
}

module.exports = { PACK_FORMAT, validatePack, loadPack, activePack, evaluate, evalCond, streakLength, windowStart, totalXp, levelOf, XP_PER_LEVEL, dayIdx, weekIdx, monthIdx };
