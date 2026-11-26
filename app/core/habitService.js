'use strict';
// Привычки поверх хранилища: запись значений, свои привычки, недельные цели, настройки экспертного режима.
// Вся арифметика — в habits.js и settings.js; здесь ввод-вывод и проверка входа.
const { validateHabit, summarizeAll, habitNode, fmtDay } = require('./habits');
const { validateExpert, readExpert, regressOn, EXPERT_DEFAULT } = require('./settings');

const MAX_CUSTOM = 30;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function createHabitService(store, builtin, clock = () => Date.now()) {
  const getExpert = () => readExpert(store.getSetting('expert', null));
  function setExpert(x) {
    const prev = getExpert();
    const next = { ...prev, ...x, vacation: { ...prev.vacation, ...(x && x.vacation) } };
    validateExpert(next);
    store.setSetting('expert', next);
    // Регресс считает со дня включения: прошлое не штрафуется.
    if (regressOn(next) && !regressOn(prev)) store.setSetting('regress_since', fmtDay(clock()));
    return next;
  }

  const customHabits = () => {
    const raw = store.getSetting('habits_custom', []);
    return Array.isArray(raw) ? raw : [];
  };
  const cadenceMap = () => {
    const raw = store.getSetting('cadence', {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };
  const allHabits = () => builtin.concat(customHabits());

  // Своя привычка: например, «Плавание, 3 раза в неделю». Название и число раз задаёт пользователь.
  function addCustom({ title, unit = 'раз', goal = null, perWeek = null, sphere = null, xp = 15 }) {
    const list = customHabits();
    if (list.length >= MAX_CUSTOM) throw new Error(`Привычек своих не больше ${MAX_CUSTOM}`);
    const name = String(title || '').trim();
    if (list.concat(builtin).some((h) => h.title.toLowerCase() === name.toLowerCase())) throw new Error('Привычка с таким названием уже есть');
    const seq = Number(store.getSetting('habit_seq', 0)) + 1;
    const h = {
      id: `u_${seq.toString(36)}`, title: name, unit, goal, xp, bonusEvery: 7, bonus: 50, sphere, minutes: 0,
      max: 100000, dec: false, perWeek, custom: true,
    };
    validateHabit(h, { custom: true });
    store.setSetting('habit_seq', seq);
    store.setSetting('habits_custom', list.concat(h));
    return h.id;
  }

  function removeCustom(id) {
    const list = customHabits();
    if (!list.some((h) => h.id === id)) return false;
    store.setSetting('habits_custom', list.filter((h) => h.id !== id));
    const map = cadenceMap();
    delete map[id];
    store.setSetting('cadence', map);
    return true;
  }

  // n: 1–6 раз в неделю, 0 — каждый день, null — вернуть как у привычки по умолчанию.
  function setCadence(id, n) {
    if (!allHabits().some((h) => h.id === id)) throw new Error('Привычки с таким id нет');
    if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 6)) throw new Error('Раз в неделю: 1–6, 0 — каждый день');
    const map = cadenceMap();
    if (n === null) delete map[id]; else map[id] = n;
    store.setSetting('cadence', map);
  }

  // Значение за день. day не задан — сегодня; прошлый день ставится на полдень, будущий отвергается.
  function record(id, value, { day = null } = {}) {
    const h = allHabits().find((x) => x.id === id);
    if (!h) throw new Error('Привычки с таким id нет');
    const now = clock();
    if (day != null && !DAY_RE.test(day)) throw new Error('Дата ГГГГ-ММ-ДД');
    if (day != null && day > fmtDay(now)) throw new Error('Нельзя записать в будущее');
    const v = value == null && h.goal == null ? 1 : value;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > h.max) throw new Error(`Значение: число от 0 до ${h.max}`);
    const val = h.dec ? Math.round(v * 10) / 10 : Math.round(v);
    let ts = now;
    if (day != null && day !== fmtDay(now)) { const [y, m, d] = day.split('-').map(Number); ts = new Date(y, m - 1, d, 12).getTime(); }
    store.addLog({ ts, node_id: habitNode(id), value: val, source: 'habit', sphere: h.sphere ?? null, minutes: h.minutes ? val : null });
  }

  const summary = (now = clock()) => summarizeAll(allHabits(), store.listLog({ to: now }), now, getExpert(), cadenceMap());

  return { getExpert, setExpert, customHabits, allHabits, addCustom, removeCustom, setCadence, cadenceMap, record, summary, EXPERT_DEFAULT };
}

module.exports = { createHabitService, MAX_CUSTOM };
