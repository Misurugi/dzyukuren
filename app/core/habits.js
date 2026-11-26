'use strict';
// Привычки: цель дня или недели, XP, серия. Чистая логика без БД; всё вычисляется из журнала (REQ-6.5).
// Запись журнала привычки: node_id = 'habit:<id>', source = 'habit', value — число за день.
// День засчитан, если хоть одна запись за день достигла цели: исправление числа задним числом XP не отбирает (REQ-6.2).
const { dayIdx, weekIdx } = require('./tree');
const { weeklyOn } = require('./settings');

const HABITS_FORMAT = 'dzy-habits/1';
const ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const CUSTOM_ID_RE = /^u_[a-z0-9]{1,12}$/;
const WEEK_BONUS_EVERY = 4; // REQ-13.7: +бонус за 4 недели подряд
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const habitNode = (id) => `habit:${id}`;

function validateHabit(h, { custom = false } = {}) {
  const bad = (m) => { throw new Error(`Привычка${h && h.id ? ` «${h.id}»` : ''}: ${m}`); };
  if (!h || typeof h !== 'object') bad('ожидался объект');
  if (!(custom ? CUSTOM_ID_RE : ID_RE).test(h.id || '')) bad('неверный id');
  if (typeof h.title !== 'string' || !h.title.trim() || h.title.length > 60) bad('название 1–60 символов');
  if (typeof h.unit !== 'string' || !h.unit || h.unit.length > 16) bad('единица до 16 символов');
  if (h.goal != null && (!isNum(h.goal) || h.goal <= 0 || h.goal > 1e6)) bad('цель должна быть положительным числом или пустой');
  if (!isNum(h.xp) || h.xp < 0 || h.xp > 1000) bad('XP 0–1000');
  if (!Number.isInteger(h.bonusEvery) || h.bonusEvery < 2 || h.bonusEvery > 365) bad('серия для бонуса 2–365');
  if (!isNum(h.bonus) || h.bonus < 0 || h.bonus > 1000) bad('бонус 0–1000');
  if (!isNum(h.max) || h.max <= 0 || h.max > 1e7) bad('верхняя граница значения');
  if (h.goal != null && h.goal > h.max) bad('цель выше верхней границы');
  if (h.perWeek != null && (!Number.isInteger(h.perWeek) || h.perWeek < 1 || h.perWeek > 6)) bad('раз в неделю 1–6');
  if (h.sphere != null && !ID_RE.test(h.sphere)) bad('неверная сфера');
  return true;
}

function validateHabitList(pack) {
  if (!pack || pack.format !== HABITS_FORMAT || !Array.isArray(pack.habits) || !pack.habits.length) throw new Error('Привычки: это не набор dzy-habits/1');
  const ids = new Set();
  for (const h of pack.habits) {
    validateHabit(h);
    if (ids.has(h.id)) throw new Error(`Привычка «${h.id}»: повторный id`);
    ids.add(h.id);
  }
  return true;
}

// ---------- даты (канон — scheduler.js; fmtDay/idxOfDay реэкспортируются ниже для совместимости) ----------
const { fmtDay, idxOfDay, weekOfDayIdx } = require('./scheduler');

// Длины серий подряд идущих значений отсортированного списка.
function runLengths(sorted) {
  const out = [];
  let n = 0;
  for (let i = 0; i < sorted.length; i++) {
    n = i > 0 && sorted[i] === sorted[i - 1] + 1 ? n + 1 : 1;
    if (i === sorted.length - 1 || sorted[i + 1] !== sorted[i] + 1) out.push(n);
  }
  return out;
}

// Серия, заканчивающаяся в cur или в cur-1 (текущий период серию не рвёт, пока не закончился).
function currentRun(set, cur) {
  let p = set.has(cur) ? cur : cur - 1;
  let n = 0;
  while (set.has(p)) { n++; p--; }
  return n;
}

// Что считается цель: суточная или «N раз в неделю». Недельная работает только в экспертном режиме.
function cadenceOf(habit, expert, cadenceMap = {}) {
  const n = cadenceMap[habit.id] ?? habit.perWeek ?? null;
  if (weeklyOn(expert) && Number.isInteger(n) && n >= 1 && n <= 6) return { type: 'week', times: n };
  return { type: 'day' };
}

// Записи за дни: day -> { last, best }.
function daysOf(entries, habitId, now) {
  const days = new Map();
  const ordered = [...entries].sort((a, b) => a.ts - b.ts || (a.id ?? 0) - (b.id ?? 0));
  for (const e of ordered) {
    if (e.node_id !== habitNode(habitId) || (e.kind || 'done') !== 'done' || e.ts > now) continue;
    const day = fmtDay(e.ts);
    const v = e.value ?? 1;
    const cur = days.get(day);
    // «последнее» — по времени записи (журнал отсортирован по ts, id), «лучшее» — максимум
    days.set(day, cur ? { last: v, best: Math.max(cur.best, v) } : { last: v, best: v });
  }
  return days;
}

// Без цели достаточно отметки с положительным значением; ноль — «сегодня не делал».
const isMet = (habit, rec) => (habit.goal == null ? !!rec && rec.best > 0 : !!rec && rec.best >= habit.goal);

// Итог по одной привычке на момент now.
function summarize(habit, entries, now, cadence = { type: 'day' }) {
  const days = daysOf(entries, habit.id, now);
  const metDays = [...days].filter(([, r]) => isMet(habit, r)).map(([d]) => d).sort();
  const today = fmtDay(now);
  const todayRec = days.get(today) || null;
  const out = { today: { value: todayRec ? todayRec.last : null, met: isMet(habit, todayRec) } };

  if (cadence.type === 'day') {
    const idx = [...new Set(metDays.map(idxOfDay))].sort((a, b) => a - b);
    const bonus = runLengths(idx).reduce((a, L) => a + Math.floor(L / habit.bonusEvery) * habit.bonus, 0);
    out.cadence = cadence;
    out.periods = idx.length;
    out.streak = currentRun(new Set(idx), dayIdx(now));
    out.streakDays = out.streak;
    out.xp = idx.length * habit.xp + bonus;
    return out;
  }

  // Неделя засчитана, когда набрано N разных дней с достигнутой целью.
  const perWeek = new Map();
  for (const d of metDays) {
    const w = weekOfDayIdx(idxOfDay(d));
    perWeek.set(w, (perWeek.get(w) || 0) + 1);
  }
  const weeks = [...perWeek].filter(([, c]) => c >= cadence.times).map(([w]) => w).sort((a, b) => a - b);
  const curWeek = weekIdx(now);
  const bonus = runLengths(weeks).reduce((a, L) => a + Math.floor(L / (habit.bonusEveryWeeks ?? WEEK_BONUS_EVERY)) * habit.bonus, 0);
  out.cadence = cadence;
  out.periods = weeks.length;
  out.weekCount = perWeek.get(curWeek) || 0;
  out.streak = currentRun(new Set(weeks), curWeek);
  out.streakDays = out.streak * 7; // для условий дерева «серия N дней»: неделя засчитана — семь дней серии
  out.xp = weeks.length * habit.xp + bonus;
  return out;
}

// Все привычки сразу: список, суммарный XP, поставщик серий для условий дерева.
function summarizeAll(habits, entries, now, expert, cadenceMap = {}) {
  const items = habits.map((h) => ({ habit: h, ...summarize(h, entries, now, cadenceOf(h, expert, cadenceMap)) }));
  const byId = new Map(items.map((i) => [i.habit.id, i]));
  return {
    items,
    xp: items.reduce((a, i) => a + i.xp, 0),
    habitStreak: (id) => byId.get(id)?.streakDays ?? 0,
  };
}

module.exports = {
  HABITS_FORMAT, WEEK_BONUS_EVERY, validateHabit, validateHabitList, cadenceOf, daysOf, isMet, summarize, summarizeAll,
  runLengths, currentRun, fmtDay, idxOfDay, habitNode,
};
