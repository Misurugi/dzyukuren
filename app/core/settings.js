'use strict';
// Настройки экспертного режима (REQ-13.x) и недельные цели. Чистая логика: проверка и чтение с запасными значениями.

const EXPERT_DEFAULT = Object.freeze({
  on: false,          // главный выключатель; без него остальное не действует
  regress: false,     // невыполненное снижает опыт (REQ-13.1)
  weekly: false,      // цели «N раз в неделю» (REQ-13.6)
  penaltyPct: 50,     // доля опыта за выполнение, 10–100 (REQ-13.3)
  graceDays: 1,       // льгота на отметку, 0–3 (REQ-13.2)
  capPct: 30,         // потолок потерь в день от опыта за 7 дней, 10–50 (REQ-13.5)
  vacation: Object.freeze({ on: false, from: null, to: null }),
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isBool = (v) => typeof v === 'boolean';
const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// Строгая проверка при записи: мусор отвергается, а не молча правится.
function validateExpert(x) {
  const bad = (m) => { throw new Error(`Экспертный режим: ${m}`); };
  if (!x || typeof x !== 'object') bad('ожидался объект');
  for (const k of ['on', 'regress', 'weekly']) if (!isBool(x[k])) bad(`«${k}» должно быть true или false`);
  if (!inRange(x.penaltyPct, 10, 100) || x.penaltyPct % 10 !== 0) bad('штраф 10–100% шагом 10');
  if (!inRange(x.graceDays, 0, 3)) bad('льгота 0–3 дня');
  if (!inRange(x.capPct, 10, 50) || x.capPct % 5 !== 0) bad('потолок потерь 10–50% шагом 5');
  const v = x.vacation;
  if (!v || typeof v !== 'object' || !isBool(v.on)) bad('нет блока паузы');
  for (const k of ['from', 'to']) if (v[k] != null && !DATE_RE.test(v[k])) bad('дата паузы ГГГГ-ММ-ДД');
  if (v.on && (!v.from || !v.to)) bad('пауза включена, но даты не заданы');
  if (v.from && v.to && v.from > v.to) bad('пауза: начало позже конца');
  return true;
}

// Мягкое чтение сохранённого: каждое битое поле заменяется значением по умолчанию, остальные сохраняются.
function readExpert(raw) {
  let o = null;
  try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { o = null; }
  const d = EXPERT_DEFAULT;
  if (!o || typeof o !== 'object') return { ...d, vacation: { ...d.vacation } };
  const pick = (k, ok) => (ok(o[k]) ? o[k] : d[k]);
  const out = {
    on: pick('on', isBool), regress: pick('regress', isBool), weekly: pick('weekly', isBool),
    penaltyPct: pick('penaltyPct', (v) => inRange(v, 10, 100) && v % 10 === 0),
    graceDays: pick('graceDays', (v) => inRange(v, 0, 3)),
    capPct: pick('capPct', (v) => inRange(v, 10, 50) && v % 5 === 0),
    vacation: { ...d.vacation },
  };
  const v = o.vacation;
  if (v && typeof v === 'object') {
    const from = DATE_RE.test(v.from || '') ? v.from : null, to = DATE_RE.test(v.to || '') ? v.to : null;
    const okRange = !(from && to) || from <= to;
    out.vacation = { on: isBool(v.on) && v.on && from && to && okRange ? true : false, from: okRange ? from : null, to: okRange ? to : null };
  }
  return out;
}

// Режимы действуют только под главным выключателем.
const regressOn = (x) => !!(x.on && x.regress);
const weeklyOn = (x) => !!(x.on && x.weekly);

// День на паузе «Отпуск / болезнь»: штрафы не копятся.
function onVacation(x, day) {
  const v = x.vacation;
  return !!(x.on && v && v.on && v.from && v.to && day >= v.from && day <= v.to);
}

module.exports = { EXPERT_DEFAULT, validateExpert, readExpert, regressOn, weeklyOn, onVacation };
