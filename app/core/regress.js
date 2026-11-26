'use strict';
// Регресс (REQ-13.x, экспертный режим): невыполненное запланированное снижает опыт. Чистая логика без БД.
// Штраф — запись журнала kind = 'penalty' (xp < 0) со ссылкой ref; «Простить» — запись kind = 'forgive' с той же ссылкой.
// Что считается пропуском вычисляется заново из событий, привычек и журнала, поэтому опоздавшая отметка штраф снимает.
const { dayIdx, weekIdx } = require('./tree');
const { onVacation } = require('./settings');
const { daysOf, isMet } = require('./habits');
const { fmtDay, idxOfDay, dayOfIdx, mondayIdx, sundayIdx } = require('./scheduler');

const MAX_SCAN_DAYS = 3660;

// Размер штрафа: доля pct% от опыта за выполнение; хоть что-то снять обязан, если было что давать.
function penaltyAmount(base, pct, share = 1) {
  if (!(base > 0) || !(share > 0)) return 0;
  return Math.max(1, Math.round(base * pct / 100 * share));
}

// XP за выполненные квесты (события с узлом): берётся из журнала, переоткрытие события его снимает (REQ-3.5).
function questXp(log) {
  let sum = 0;
  for (const e of log) if ((e.kind || 'done') === 'done' && e.source === 'event' && e.xp != null) sum += e.xp;
  return sum;
}

// Сумма действующих штрафов (отрицательное число): простить можно любой.
function penaltyTotal(log) {
  const forgiven = new Set(log.filter((e) => e.kind === 'forgive').map((e) => e.ref));
  let sum = 0;
  for (const e of log) if (e.kind === 'penalty' && !forgiven.has(e.ref)) sum += e.xp;
  return sum;
}

// Пропущенные вхождения событий с узлом. Пропуск — отметка «пропустил» (сразу) или отсутствие отметки к концу льготы.
function eventMisses({ expert, since, events, occurrences, now }) {
  const byId = new Map(events.map((e) => [e.id, e]));
  const todayIdx = dayIdx(now), today = fmtDay(now);
  const out = [];
  for (const o of occurrences) {
    const ev = byId.get(o.event_id);
    if (!ev || !ev.node_id || !(ev.xp > 0)) continue; // события без узла ни XP, ни штрафа не имеют
    if (o.date < since || o.date > today || o.status === 'done') continue;
    if (onVacation(expert, o.date)) continue;
    const overdue = todayIdx >= idxOfDay(o.date) + expert.graceDays + 1;
    if (o.status !== 'skipped' && !overdue) continue;
    out.push({ ref: `ev:${ev.id}|${o.date}`, kind: 'event', day: o.date, title: ev.title, event_id: ev.id, node_id: ev.node_id, amount: penaltyAmount(ev.xp, expert.penaltyPct) });
  }
  return out;
}

// Пропуски привычек. Привычка «в учёте» с первой записи: не пользовавшегося ею штрафовать не за что.
function habitMisses({ expert, since, habits, entries, cadences, now }) {
  const todayIdx = dayIdx(now);
  const out = [];
  for (const h of habits) {
    const days = daysOf(entries, h.id, now);
    if (!days.size) continue;
    const start = [...days.keys()].sort()[0];
    const from = idxOfDay(start > since ? start : since);
    const cad = cadences[h.id] || { type: 'day' };
    if (cad.type === 'day') {
      const last = todayIdx - expert.graceDays - 1;
      for (let i = from; i <= last && i - from < MAX_SCAN_DAYS; i++) {
        const d = dayOfIdx(i);
        if (onVacation(expert, d) || isMet(h, days.get(d))) continue;
        out.push({ ref: `hd:${h.id}|${d}`, kind: 'habit_day', day: d, title: h.title, habit_id: h.id, amount: penaltyAmount(h.xp, expert.penaltyPct) });
      }
      continue;
    }
    // Недельная цель: считаются только недели, целиком лежащие после начала учёта, и только закончившиеся с учётом льготы.
    const perWeek = new Map();
    for (const [d, r] of days) if (isMet(h, r)) { const w = weekIdx(new Date(`${d}T12:00:00`).getTime()); perWeek.set(w, (perWeek.get(w) || 0) + 1); }
    let w = weekIdx(new Date(`${dayOfIdx(from)}T12:00:00`).getTime());
    if (mondayIdx(w) < from) w++;
    for (let n = 0; sundayIdx(w) + expert.graceDays + 1 <= todayIdx && n < 600; w++, n++) {
      let vac = false;
      for (let i = mondayIdx(w); i <= sundayIdx(w); i++) if (onVacation(expert, dayOfIdx(i))) { vac = true; break; }
      if (vac) continue;
      const got = perWeek.get(w) || 0;
      if (got >= cad.times) continue;
      out.push({ ref: `hw:${h.id}|${w}`, kind: 'habit_week', day: dayOfIdx(sundayIdx(w)), title: h.title, habit_id: h.id, amount: penaltyAmount(h.xp, expert.penaltyPct, (cad.times - got) / cad.times) });
    }
  }
  return out;
}

// XP по дням для потолка потерь: выполненные квесты и засчитанные суточные привычки.
function earnedByDay(log, habits, cadences, now) {
  const m = new Map();
  const add = (d, v) => m.set(d, (m.get(d) || 0) + v);
  for (const e of log) if ((e.kind || 'done') === 'done' && e.source === 'event' && e.xp != null) add(fmtDay(e.ts), e.xp);
  for (const h of habits) {
    if ((cadences[h.id] || { type: 'day' }).type !== 'day') continue;
    for (const [d, r] of daysOf(log, h.id, now)) if (isMet(h, r)) add(d, h.xp);
  }
  return m;
}

// Потолок потерь в день: не больше capPct% от опыта за предыдущие 7 дней. Лишнее срезается, порядок детерминирован.
function applyCap(misses, expert, earned) {
  const byDay = new Map();
  for (const m of misses) { if (!byDay.has(m.day)) byDay.set(m.day, []); byDay.get(m.day).push(m); }
  const out = [];
  for (const [day, list] of [...byDay].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const i = idxOfDay(day);
    let pool = 0;
    for (let k = 1; k <= 7; k++) pool += earned.get(dayOfIdx(i - k)) || 0;
    let left = Math.floor(pool * expert.capPct / 100);
    for (const m of list.sort((a, b) => (a.ref < b.ref ? -1 : 1))) {
      const take = Math.min(m.amount, left);
      left -= take;
      if (take > 0) out.push({ ...m, amount: take, cut: take < m.amount });
    }
  }
  return out;
}

// Итоговый XP: освоенное в игре не откатывается — опыт не падает ниже суммы наград освоенных узлов.
function effectiveXp({ nodesXp, questXp: q, habitsXp, penalties }) {
  return Math.max(nodesXp, nodesXp + q + habitsXp + penalties);
}

module.exports = { penaltyAmount, questXp, penaltyTotal, eventMisses, habitMisses, earnedByDay, applyCap, effectiveXp, dayOfIdx };
