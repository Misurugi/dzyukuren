'use strict';
// Чистая логика расписания: без БД, таймеров и Electron.
// Даты — локальные строки 'YYYY-MM-DD', время — 'HH:MM'. Дни недели ISO: 1=пн … 7=вс.

const pad = (n) => String(n).padStart(2, '0');

function fmtDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// ---------- индексы дней и недель (единственная копия; habits/regress/tree берут отсюда) ----------
const DAY = 86400000;
const fmtDay = (ts) => fmtDate(new Date(ts)); // timestamp → 'YYYY-MM-DD' по локальному календарю
const idxOfDay = (s) => { const [y, m, d] = s.split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / DAY); }; // обратное
const dayOfIdx = (i) => new Date(i * DAY).toISOString().slice(0, 10);
const weekOfDayIdx = (i) => Math.floor((i + 3) / 7); // 01.01.1970 — четверг; неделя с понедельника
const mondayIdx = (w) => 7 * w - 3;
const sundayIdx = (w) => 7 * w + 3;

function isoWeekday(d) {
  return d.getDay() === 0 ? 7 : d.getDay();
}

// Момент срабатывания (мс) для локальных даты и времени.
function occurrenceTs(date, time) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, mi, 0, 0).getTime();
}

// Все даты события в [from, to] включительно.
function expandDates(ev, from, to) {
  const start = ev.start_date;
  const out = [];
  const last = parseDate(to);
  const first = parseDate(from > start ? from : start);
  for (let d = first; d <= last; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const ds = fmtDate(d);
    if (ev.until && ds > ev.until) break;
    if (ev.repeat === 'none') {
      if (ds === start) out.push(ds);
    } else if (ev.repeat === 'daily') {
      out.push(ds);
    } else if (ev.repeat === 'weekly') {
      const days = ev.repeat_days && ev.repeat_days.length ? ev.repeat_days : [isoWeekday(parseDate(start))];
      if (days.includes(isoWeekday(d))) out.push(ds);
    }
  }
  return out;
}

// Цель кнопки «Отложить»: 5/10/30 минут либо адаптивная.
// До 18:00 «Вечером» → сегодня 20:00; с 18:00 «Завтра» → завтра 09:00 (время «завтра» — допущение, в ТЗ не задано).
function snoozeTarget(kind, now) {
  const n = new Date(now);
  if (kind === 5 || kind === 10 || kind === 30) return now + kind * 60000;
  if (kind === 'adaptive') {
    if (n.getHours() < 18) return new Date(n.getFullYear(), n.getMonth(), n.getDate(), 20, 0).getTime();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 9, 0).getTime();
  }
  throw new Error(`Неизвестный интервал отложения: ${kind}`);
}

function snoozeLabel(now) {
  return new Date(now).getHours() < 18 ? 'Вечером' : 'Завтра';
}

module.exports = { fmtDate, parseDate, isoWeekday, occurrenceTs, expandDates, snoozeTarget, snoozeLabel, fmtDay, idxOfDay, dayOfIdx, weekOfDayIdx, mondayIdx, sundayIdx, DAY };
