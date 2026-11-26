'use strict';
// Автопланирование (решение Athos 29.10.2026): приложение само ставит в календарь события-квесты для доступных узлов дерева
// на неделю вперёд и подстраивается под прогресс. Освоил узел — его будущие события снимаются, слоты освобождаются.
// Настройки: предпочтение утро/вечер/в любое время (равномерно по дню), границы дня (по умолчанию 8–23), минимум и максимум событий в день, длительность (шаг 15 минут).
// Планировщик не трогает: уже отмеченные события, события, которые человек поставил или изменил сам, узлы, для которых у человека
// есть собственное событие, и слоты, которые человек удалил. Узлы пака с флагом no_auto в план не попадают вовсе
// (решает сам человек, когда их делать). Автособытие, на которое человек поставил или перенёс своё событие,
// сдвигается на следующий свободный слот (того же дня, иначе следующего дня с квотой, иначе снимается). Событие, поставленное планировщиком, помечено auto.

const { fmtDate } = require('./scheduler');

const HORIZON_DAYS = 7;
const STEP = 15;
const PREFS = ['morning', 'evening', 'any'];
const DEFAULT = Object.freeze({ on: false, pref: 'evening', from: '08:00', to: '23:00', min: 1, max: 3, duration: 30 });
const SKIP_CAP = 300;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 86400000;

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const fail = (m) => { throw new Error(m); };

// Строгая проверка при записи: мусор отвергается, а не молча правится.
function validateAutoplan(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) fail('Автопланирование: ожидался объект');
  if (typeof x.on !== 'boolean') fail('Автопланирование: «включено» — да или нет');
  if (!PREFS.includes(x.pref)) fail('Автопланирование: предпочтение — утром, вечером или в любое время');
  for (const k of ['from', 'to']) {
    if (typeof x[k] !== 'string' || !TIME_RE.test(x[k]) || toMin(x[k]) % STEP !== 0) fail(`Автопланирование: время «${k === 'from' ? 'начала' : 'конца'}» дня — ЧЧ:ММ с шагом ${STEP} минут`);
  }
  if (!inRange(x.duration, STEP, 240) || x.duration % STEP !== 0) fail(`Автопланирование: длительность от ${STEP} до 240 минут шагом ${STEP}`);
  if (toMin(x.from) >= toMin(x.to)) fail('Автопланирование: начало дня должно быть раньше конца');
  if (toMin(x.to) - toMin(x.from) < x.duration) fail('Автопланирование: в границах дня не помещается одно событие такой длительности');
  if (!inRange(x.min, 1, 10) || !inRange(x.max, 1, 10)) fail('Автопланирование: событий в день от 1 до 10');
  if (x.min > x.max) fail('Автопланирование: минимум не может быть больше максимума');
  for (const k of Object.keys(x)) if (!(k in DEFAULT)) fail(`Автопланирование: лишнее поле «${k}»`);
  return { on: x.on, pref: x.pref, from: x.from, to: x.to, min: x.min, max: x.max, duration: x.duration };
}

// Чтение терпимое: битое сочетание заменяется значениями по умолчанию, выключатель сохраняется.
function readAutoplan(raw) {
  let o = raw;
  try { if (typeof raw === 'string') o = JSON.parse(raw); } catch (e) { o = null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { ...DEFAULT };
  const merged = { ...DEFAULT, ...Object.fromEntries(Object.keys(DEFAULT).filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) };
  try { return validateAutoplan(merged); } catch (e) { return { ...DEFAULT, on: o.on === true }; }
}

// Все допустимые начала события в границах дня (событие целиком до конца дня), не раньше notBefore, с шагом 15 минут
function slotStarts(cfg, notBefore) {
  const a = toMin(cfg.from), b = toMin(cfg.to) - cfg.duration;
  const out = [];
  for (let m = a; m <= b; m += STEP) if (m >= notBefore) out.push(m);
  return out;
}

// Слот [m, m+dur) не пересекается ни с одним занятым интервалом [начало, конец)
const fits = (busy, m, dur) => busy.every(([s, e]) => m + dur <= s || m >= e);

// Первый свободный слот в границах дня; порядок обхода зависит от предпочтения. busy — интервалы [начало, конец) в минутах.
// ideal — желаемое начало для режима «в любое время»: события равномерно расходятся по дню (не прижимаются к утру).
function pickSlot(cfg, busy, notBefore = 0, ideal = null) {
  const starts = slotStarts(cfg, notBefore);
  let order = starts; // «утром»: самый ранний свободный слот
  if (cfg.pref === 'any' && ideal !== null) order = starts.slice().sort((x, y) => Math.abs(x - ideal) - Math.abs(y - ideal) || x - y);
  else if (cfg.pref === 'evening') order = starts.filter((m) => m >= 1080).concat(starts.filter((m) => m < 1080).reverse());
  const hit = order.find((m) => fits(busy, m, cfg.duration));
  return hit === undefined ? null : hit;
}

// Ближайший свободный слот к желаемому началу: сначала не раньше его, потом ближайший перед ним (для сдвига события, на которое налезло чужое)
function pickNext(cfg, busy, notBefore, orig) {
  const starts = slotStarts(cfg, notBefore);
  const order = starts.filter((m) => m >= orig).concat(starts.filter((m) => m < orig).reverse());
  const hit = order.find((m) => fits(busy, m, cfg.duration));
  return hit === undefined ? null : hit;
}

const fmtMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function horizonDays(nowTs) {
  const d0 = new Date(nowTs);
  return Array.from({ length: HORIZON_DAYS }, (_, i) => fmtDate(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i)));
}

// Чистый расчёт. candidates — доступные узлы по важности [{id, title, value_type}], occ — вхождения событий за горизонт,
// skip — множество «узел|дата», которые человек убрал сам. Возвращает, что создать, какие события снять и какие сдвинуть:
// автособытие, на которое человек поставил или перенёс своё событие, занимает следующий свободный слот.
function buildPlan({ cfg, nowTs, candidates, occ, skip = new Set(), rebuild = false }) {
  const days = horizonDays(nowTs);
  const today = days[0];
  const now = new Date(nowTs);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const notBeforeToday = Math.ceil((nowMin + 1) / STEP) * STEP;
  const byId = new Map(candidates.map((c, i) => [c.id, { ...c, i }]));
  const create = [], remove = [], move = [];

  // Узлы, у которых человек сам запланировал событие (в горизонте), планировщик не трогает
  const manualNodes = new Set(occ.filter((o) => !o.auto && o.node_id).map((o) => o.node_id));
  const pool = candidates.filter((c) => !manualNodes.has(c.id));
  const poolIds = new Set(pool.map((c) => c.id));

  const busy = new Map(days.map((d) => [d, []]));
  const autosOn = new Map(days.map((d) => [d, new Set()]));
  const load = new Map();
  const bump = (id) => load.set(id, (load.get(id) || 0) + 1);
  const addBusy = (d, time, dur) => { const s = toMin(time); busy.get(d).push([s, s + dur]); };
  const isFree = (d, s, dur) => fits(busy.get(d), s, dur);
  const ideal = (d) => toMin(cfg.from) + Math.round(((toMin(cfg.to) - toMin(cfg.from)) * (autosOn.get(d).size + 0.5)) / cfg.max / STEP) * STEP;

  const kept = [];
  for (const o of occ) {
    if (!busy.has(o.date)) continue;
    if (!o.auto) { addBusy(o.date, o.time, o.duration || 30); continue; }
    const locked = o.status !== 'pending' || o.date < today || (o.date === today && toMin(o.time) <= nowMin);
    if (locked) {
      addBusy(o.date, o.time, o.duration || cfg.duration);
      if (o.node_id) { autosOn.get(o.date).add(o.node_id); bump(o.node_id); }
      continue;
    }
    if (rebuild || !poolIds.has(o.node_id)) { remove.push(o.event_id); continue; }
    kept.push(o);
  }

  // Оставшиеся автособытия: что не пересекается — стоит как есть, что попало под чужое событие — ищет следующий свободный слот
  kept.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const clashing = [];
  for (const o of kept) {
    autosOn.get(o.date).add(o.node_id); bump(o.node_id);
    const dur = o.duration || cfg.duration;
    if (isFree(o.date, toMin(o.time), dur)) addBusy(o.date, o.time, dur); else clashing.push(o);
  }
  for (const o of clashing) {
    const dur = o.duration || cfg.duration;
    const slot = pickNext({ ...cfg, duration: dur }, busy.get(o.date), o.date === today ? notBeforeToday : 0, toMin(o.time));
    if (slot !== null) {
      busy.get(o.date).push([slot, slot + dur]);
      move.push({ event_id: o.event_id, date: o.date, time: fmtMin(slot) });
      continue;
    }
    // в этот день места нет: следующий день, где есть квота и свободный слот, иначе событие снимается
    const to = days.find((d) => d > o.date && autosOn.get(d).size < cfg.max && !autosOn.get(d).has(o.node_id) && !skip.has(`${o.node_id}|${d}`)
      && pickSlot({ ...cfg, duration: dur }, busy.get(d), 0, ideal(d)) !== null);
    if (to === undefined) { remove.push(o.event_id); load.set(o.node_id, (load.get(o.node_id) || 1) - 1); continue; }
    const s2 = pickSlot({ ...cfg, duration: dur }, busy.get(to), 0, ideal(to));
    busy.get(to).push([s2, s2 + dur]);
    autosOn.get(to).add(o.node_id);
    move.push({ event_id: o.event_id, date: to, time: fmtMin(s2) });
  }

  const target = Math.min(cfg.max, pool.length);
  for (const d of days) {
    let need = target - autosOn.get(d).size;
    while (need > 0) {
      const options = pool.filter((c) => !autosOn.get(d).has(c.id) && !skip.has(`${c.id}|${d}`))
        .sort((a, b) => (load.get(a.id) || 0) - (load.get(b.id) || 0) || byId.get(a.id).i - byId.get(b.id).i);
      if (!options.length) break;
      const slot = pickSlot(cfg, busy.get(d), d === today ? notBeforeToday : 0, ideal(d));
      if (slot === null) break;
      const c = options[0];
      create.push({ node_id: c.id, title: c.title, value_type: c.value_type || 'mark', date: d, time: fmtMin(slot), duration: cfg.duration });
      busy.get(d).push([slot, slot + cfg.duration]);
      autosOn.get(d).add(c.id); bump(c.id);
      need--;
    }
  }
  return { create, remove, move, days };
}

function createAutoplan(store, { candidates, clock = () => Date.now() }) {
  const getConfig = () => readAutoplan(store.getSetting('autoplan', null));

  const readSkip = () => { const r = store.getSetting('autoplan_skip', []); return Array.isArray(r) ? r.filter((x) => typeof x === 'string') : []; };
  const writeSkip = (list, today) => store.setSetting('autoplan_skip', list.filter((k) => k.split('|')[1] >= today).slice(-SKIP_CAP));

  // Человек удалил событие, поставленное планировщиком: этот узел в этот день заново не ставим
  function forget(eventId) {
    const ev = store.getEvent(eventId);
    if (!ev || !ev.auto || !ev.node_id) return;
    const key = `${ev.node_id}|${ev.start_date}`;
    const list = readSkip();
    if (!list.includes(key)) writeSkip(list.concat(key), fmtDate(new Date(clock())));
  }

  function futureAutos(now) {
    const days = horizonDays(now);
    const today = days[0];
    const d0 = new Date(now);
    const nowMin = d0.getHours() * 60 + d0.getMinutes();
    return store.occurrencesInRange(today, days[days.length - 1]).filter((o) => o.auto && o.status === 'pending' && (o.date > today || toMin(o.time) > nowMin));
  }

  function sync(now = clock(), { rebuild = false } = {}) {
    const cfg = getConfig();
    if (!cfg.on) {
      const old = futureAutos(now);
      if (old.length) store.atomically(() => old.forEach((o) => store.deleteEvent(o.event_id)));
      return { created: 0, removed: old.length, moved: 0 };
    }
    const days = horizonDays(now);
    const occ = store.occurrencesInRange(days[0], days[days.length - 1]);
    const plan = buildPlan({ cfg, nowTs: now, candidates: candidates(), occ, skip: new Set(readSkip()), rebuild });
    if (plan.create.length || plan.remove.length || plan.move.length) {
      store.atomically(() => {
        plan.remove.forEach((id) => store.deleteEvent(id));
        plan.move.forEach((m) => store.updateEvent(m.event_id, { start_date: m.date, time: m.time }));
        plan.create.forEach((c) => store.addEvent({ title: c.title, start_date: c.date, time: c.time, node_id: c.node_id, value_type: c.value_type, duration: c.duration, auto: true }));
      });
    }
    writeSkip(readSkip(), days[0]);
    return { created: plan.create.length, removed: plan.remove.length, moved: plan.move.length };
  }

  function setConfig(c, now = clock()) {
    const v = validateAutoplan(c);
    store.setSetting('autoplan', v);
    sync(now, { rebuild: true });
    return v;
  }

  const summary = (now = clock()) => ({ cfg: getConfig(), planned: futureAutos(now).length, horizon: HORIZON_DAYS });

  return { getConfig, setConfig, sync, forget, summary };
}

module.exports = { createAutoplan, buildPlan, pickSlot, pickNext, validateAutoplan, readAutoplan, horizonDays, DEFAULT, HORIZON_DAYS, STEP, PREFS, DAY_MS };
