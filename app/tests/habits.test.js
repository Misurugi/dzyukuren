'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, createStore } = require('../core/store');
const H = require('../core/habits');
const S = require('../core/settings');
const { createHabitService } = require('../core/habitService');
const { createProgress } = require('../core/progress');
const { loadPack } = require('../core/tree');

const data = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8'));
const t = (s) => new Date(s.includes('T') ? s : `${s}T12:00:00`).getTime();
const day = (base, n) => { const d = new Date(`${base}T12:00:00`); d.setDate(d.getDate() + n); return H.fmtDay(d.getTime()); };
const HAB = data('habits.json').habits;
const habit = (id) => HAB.find((h) => h.id === id);
const entry = (id, d, value, extra = {}) => ({ node_id: `habit:${id}`, ts: t(d), kind: 'done', source: 'habit', value, ...extra });
const EXP_OFF = S.EXPERT_DEFAULT;
const EXP_WK = { ...S.EXPERT_DEFAULT, on: true, weekly: true };

const DBS = new WeakMap();
const dbOf = (store) => DBS.get(store);
const mk = (now = '2026-10-10') => {
  const clock = { now: t(now) };
  const db = openDb(':memory:');
  const store = createStore(db, () => clock.now);
  DBS.set(store, db);
  const svc = createHabitService(store, HAB, () => clock.now);
  return { clock, store, svc };
};

// ---------- справочник ----------
test('поставляемый habits.json валиден; у «Дыхания» цели нет', () => {
  assert.doesNotThrow(() => H.validateHabitList(data('habits.json')));
  assert.deepEqual(HAB.map((h) => h.id), ['steps', 'sleep', 'exercise', 'breath']);
  assert.equal(habit('breath').goal, null);
  assert.equal(habit('steps').goal, 7000);
  assert.equal(habit('sleep').goal, 7);
  assert.equal(habit('exercise').goal, 10);
  assert.ok(HAB.every((h) => h.xp === (h.id === 'breath' ? 10 : 15) && h.bonusEvery === 7 && h.bonus === 50));
});

test('валидатор привычки отвергает мусор', () => {
  const ok = { ...habit('sleep') };
  const bad = {
    'id с заглавной': { ...ok, id: 'Sleep' },
    'без названия': { ...ok, title: ' ' },
    'название длиннее 60': { ...ok, title: 'я'.repeat(61) },
    'без единицы': { ...ok, unit: '' },
    'цель ноль': { ...ok, goal: 0 },
    'цель строка': { ...ok, goal: '7' },
    'цель выше границы': { ...ok, goal: 999, max: 24 },
    'XP отрицательный': { ...ok, xp: -1 },
    'XP > 1000': { ...ok, xp: 1001 },
    'серия для бонуса 1': { ...ok, bonusEvery: 1 },
    'бонус отрицательный': { ...ok, bonus: -5 },
    'раз в неделю 7': { ...ok, perWeek: 7 },
    'раз в неделю 0': { ...ok, perWeek: 0 },
    'сфера с пробелом': { ...ok, sphere: 'a b' },
  };
  for (const [name, h] of Object.entries(bad)) assert.throws(() => H.validateHabit(h), /Привычка/, name);
  assert.throws(() => H.validateHabit({ ...ok, id: 'sleep' }, { custom: true }), /неверный id/, 'своя привычка обязана быть u_*');
  assert.doesNotThrow(() => H.validateHabit({ ...ok, id: 'u_1' }, { custom: true }));
});

test('набор привычек: чужой формат, пустой список, повтор id', () => {
  assert.throws(() => H.validateHabitList({ format: 'x', habits: HAB }), /dzy-habits/);
  assert.throws(() => H.validateHabitList({ format: 'dzy-habits/1', habits: [] }), /dzy-habits/);
  assert.throws(() => H.validateHabitList({ format: 'dzy-habits/1', habits: [HAB[0], HAB[0]] }), /повторный/);
});

// ---------- настройки экспертного режима ----------
test('настройки по умолчанию валидны, режим выключен', () => {
  assert.doesNotThrow(() => S.validateExpert(S.EXPERT_DEFAULT));
  assert.equal(S.EXPERT_DEFAULT.on, false);
  assert.equal(S.EXPERT_DEFAULT.penaltyPct, 50);
  assert.equal(S.EXPERT_DEFAULT.graceDays, 1);
  assert.equal(S.EXPERT_DEFAULT.capPct, 30);
});

test('валидатор настроек отвергает мусор', () => {
  const ok = { ...S.EXPERT_DEFAULT, vacation: { ...S.EXPERT_DEFAULT.vacation } };
  const v = (o) => ({ ...ok, ...o });
  const bad = {
    'не объект': null,
    'on строкой': v({ on: 'yes' }),
    'штраф 5%': v({ penaltyPct: 5 }),
    'штраф 55%': v({ penaltyPct: 55 }),
    'штраф 110%': v({ penaltyPct: 110 }),
    'льгота 4': v({ graceDays: 4 }),
    'льгота дробная': v({ graceDays: 1.5 }),
    'потолок 5%': v({ capPct: 5 }),
    'потолок 33%': v({ capPct: 33 }),
    'нет блока паузы': v({ vacation: null }),
    'дата паузы кривая': v({ vacation: { on: false, from: '1.10.2026', to: null } }),
    'пауза без дат': v({ vacation: { on: true, from: null, to: null } }),
    'пауза навыворот': v({ vacation: { on: true, from: '2026-10-10', to: '2026-10-01' } }),
  };
  for (const [name, x] of Object.entries(bad)) assert.throws(() => S.validateExpert(x), /Экспертный режим/, name);
});

test('чтение настроек: битые поля заменяются по одному, остальные живут', () => {
  assert.deepEqual(S.readExpert('не json'), S.EXPERT_DEFAULT);
  assert.deepEqual(S.readExpert(null), S.EXPERT_DEFAULT);
  const r = S.readExpert(JSON.stringify({ on: true, regress: 'да', penaltyPct: 70, graceDays: 9, capPct: 25, vacation: { on: true, from: '2026-10-01', to: '2026-10-05' } }));
  assert.equal(r.on, true);
  assert.equal(r.regress, false, 'битое поле — по умолчанию');
  assert.equal(r.penaltyPct, 70);
  assert.equal(r.graceDays, 1, 'вне диапазона — по умолчанию');
  assert.equal(r.capPct, 25);
  assert.deepEqual(r.vacation, { on: true, from: '2026-10-01', to: '2026-10-05' });
  const broken = S.readExpert({ vacation: { on: true, from: '2026-10-09', to: '2026-10-01' } });
  assert.deepEqual(broken.vacation, { on: false, from: null, to: null }, 'пауза навыворот не включается');
  assert.equal(S.readExpert({ vacation: { on: true, from: '2026-10-01', to: null } }).vacation.on, false, 'пауза без конца не включается');
});

test('режимы действуют только под главным выключателем; пауза — только в своих датах', () => {
  const x = { ...S.EXPERT_DEFAULT, regress: true, weekly: true };
  assert.equal(S.regressOn(x), false);
  assert.equal(S.weeklyOn(x), false);
  assert.equal(S.regressOn({ ...x, on: true }), true);
  assert.equal(S.weeklyOn({ ...x, on: true }), true);
  const vac = { ...x, on: true, vacation: { on: true, from: '2026-10-05', to: '2026-10-07' } };
  assert.equal(S.onVacation(vac, '2026-10-04'), false);
  assert.equal(S.onVacation(vac, '2026-10-05'), true);
  assert.equal(S.onVacation(vac, '2026-10-07'), true);
  assert.equal(S.onVacation(vac, '2026-10-08'), false);
  assert.equal(S.onVacation({ ...vac, on: false }, '2026-10-06'), false, 'главный выключатель выше паузы');
  assert.equal(S.onVacation({ ...vac, vacation: { ...vac.vacation, on: false } }, '2026-10-06'), false);
});

// ---------- суточные привычки ----------
const sum = (id, entries, now = '2026-10-10', cad = { type: 'day' }) => H.summarize(habit(id), entries, t(now), cad);

test('день ниже цели не засчитан, на цели засчитан: XP только за засчитанные дни', () => {
  const r = sum('sleep', [entry('sleep', '2026-10-08', 6.9), entry('sleep', '2026-10-09', 7), entry('sleep', '2026-10-10', 8)]);
  assert.equal(r.periods, 2);
  assert.equal(r.xp, 30);
  assert.equal(r.streak, 2);
});

test('бонус серии: 6 дней — нет, 7 — +50, 14 — +100', () => {
  const run = (n) => Array.from({ length: n }, (_, i) => entry('steps', day('2026-10-10', -(n - 1) + i), 8000));
  assert.equal(sum('steps', run(6)).xp, 6 * 15);
  assert.equal(sum('steps', run(7)).xp, 7 * 15 + 50);
  assert.equal(sum('steps', run(13)).xp, 13 * 15 + 50);
  assert.equal(sum('steps', run(14)).xp, 14 * 15 + 100);
  assert.equal(sum('steps', run(7)).streak, 7);
});

test('разрыв начинает серию заново, но бонус за прошлую серию остаётся (без штрафа)', () => {
  const old = Array.from({ length: 7 }, (_, i) => entry('steps', day('2026-10-10', -20 + i), 8000)); // -20..-14
  const now = [entry('steps', '2026-10-09', 8000), entry('steps', '2026-10-10', 8000)];
  const r = sum('steps', [...old, ...now]);
  assert.equal(r.streak, 2);
  assert.equal(r.xp, 9 * 15 + 50);
});

test('сегодняшний день, пока не закончился, серию не рвёт; вчерашний пропуск рвёт', () => {
  assert.equal(sum('steps', [entry('steps', '2026-10-08', 8000), entry('steps', '2026-10-09', 8000)]).streak, 2, 'сегодня пусто');
  assert.equal(sum('steps', [entry('steps', '2026-10-07', 8000), entry('steps', '2026-10-08', 8000)]).streak, 0, 'вчера пусто');
});

test('исправление числа вниз XP не отбирает; «сегодня» показывает последнее значение', () => {
  const r = sum('steps', [entry('steps', '2026-10-10T08:00:00', 9000), entry('steps', '2026-10-10T20:00:00', 500)], '2026-10-10T23:00:00');
  assert.equal(r.xp, 15, 'день уже засчитан (REQ-6.2)');
  assert.equal(r.today.value, 500);
  assert.equal(r.today.met, true);
});

test('исправление вверх засчитывает день', () => {
  const r = sum('steps', [entry('steps', '2026-10-10T08:00:00', 500), entry('steps', '2026-10-10T20:00:00', 9000)], '2026-10-10T23:00:00');
  assert.equal(r.xp, 15);
});

test('порядок записей на входе не важен: «последнее» определяется временем', () => {
  const a = entry('steps', '2026-10-10T20:00:00', 500), b = entry('steps', '2026-10-10T08:00:00', 9000);
  assert.equal(sum('steps', [a, b], '2026-10-10T23:00:00').today.value, 500);
  assert.equal(sum('steps', [b, a], '2026-10-10T23:00:00').today.value, 500);
});

test('записи из будущего, чужие привычки и штрафы не считаются', () => {
  const r = sum('steps', [
    entry('steps', '2026-10-11', 9000), entry('sleep', '2026-10-10', 9000),
    entry('steps', '2026-10-10', 9000, { kind: 'penalty', xp: -5 }),
  ]);
  assert.equal(r.xp, 0);
  assert.equal(r.today.value, null);
});

test('привычка без цели: достаточно отметки с положительным значением', () => {
  assert.equal(sum('breath', [entry('breath', '2026-10-10', 1)]).today.met, true);
  assert.equal(sum('breath', [entry('breath', '2026-10-10', 0)]).today.met, false, 'ноль — «не делал»');
  assert.equal(sum('breath', []).today.met, false);
  assert.equal(sum('breath', [entry('breath', '2026-10-09', 5), entry('breath', '2026-10-10', 5)]).xp, 20);
});

// ---------- недельные цели ----------
const WK3 = { type: 'week', times: 3 };
// Пн 2026-10-05 … Вс 2026-10-11; предыдущая неделя 2026-09-28 … 2026-10-04.
test('неделя засчитана при N разных днях с целью; несколько записей за день — один день', () => {
  const sw = (...days) => days.map((d) => entry('exercise', d, 15));
  const two = H.summarize(habit('exercise'), sw('2026-10-05', '2026-10-06'), t('2026-10-10'), WK3);
  assert.equal(two.weekCount, 2);
  assert.equal(two.periods, 0);
  const dup = H.summarize(habit('exercise'), [...sw('2026-10-05', '2026-10-06'), entry('exercise', '2026-10-06T18:00:00', 20)], t('2026-10-10'), WK3);
  assert.equal(dup.weekCount, 2, 'второй подход в тот же день не в счёт');
  const three = H.summarize(habit('exercise'), sw('2026-10-05', '2026-10-06', '2026-10-08'), t('2026-10-10'), WK3);
  assert.equal(three.periods, 1);
  assert.equal(three.xp, 15);
  assert.equal(three.streak, 1);
  assert.equal(three.streakDays, 7);
});

test('недельная серия: подряд недели, текущая незавершённая не рвёт; бонус за 4 недели', () => {
  const week = (monday) => [0, 1, 2].map((i) => entry('exercise', day(monday, i), 15));
  const mondays = ['2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'];
  const all = mondays.flatMap(week);
  const r4 = H.summarize(habit('exercise'), all, t('2026-10-10'), WK3);
  assert.equal(r4.periods, 4);
  assert.equal(r4.streak, 4);
  assert.equal(r4.xp, 4 * 15 + 50, 'бонус за 4 недели подряд');
  const r3 = H.summarize(habit('exercise'), mondays.slice(0, 3).flatMap(week), t('2026-10-10'), WK3);
  assert.equal(r3.streak, 3, 'текущая неделя пуста — серия 3 недель не рвётся');
  assert.equal(r3.xp, 3 * 15);
  const gap = H.summarize(habit('exercise'), [...week('2026-09-14'), ...week('2026-10-05')], t('2026-10-10'), WK3);
  assert.equal(gap.streak, 1);
  const stale = H.summarize(habit('exercise'), week('2026-09-14'), t('2026-10-10'), WK3);
  assert.equal(stale.streak, 0, 'пропущена целая неделя — серия оборвана');
});

test('день с недостигнутой целью в недельную норму не входит', () => {
  const r = H.summarize(habit('exercise'), [entry('exercise', '2026-10-05', 15), entry('exercise', '2026-10-06', 5), entry('exercise', '2026-10-07', 15)], t('2026-10-10'), { type: 'week', times: 2 });
  assert.equal(r.weekCount, 2);
  const r2 = H.summarize(habit('exercise'), [entry('exercise', '2026-10-05', 15), entry('exercise', '2026-10-06', 5)], t('2026-10-10'), { type: 'week', times: 2 });
  assert.equal(r2.weekCount, 1);
});

test('граница недели: воскресенье и понедельник — разные недели', () => {
  const r = H.summarize(habit('exercise'), [entry('exercise', '2026-10-04', 15), entry('exercise', '2026-10-05', 15)], t('2026-10-10'), { type: 'week', times: 2 });
  assert.equal(r.periods, 0, 'вс и пн не складываются в одну неделю');
  assert.equal(r.weekCount, 1);
});

test('кадентность: недельная только в экспертном режиме с включённым weekly', () => {
  const h = { ...habit('exercise') };
  assert.deepEqual(H.cadenceOf(h, EXP_OFF, { exercise: 3 }), { type: 'day' });
  assert.deepEqual(H.cadenceOf(h, { ...EXP_WK, weekly: false }, { exercise: 3 }), { type: 'day' });
  assert.deepEqual(H.cadenceOf(h, { ...EXP_WK, on: false }, { exercise: 3 }), { type: 'day' });
  assert.deepEqual(H.cadenceOf(h, EXP_WK, { exercise: 3 }), { type: 'week', times: 3 });
  assert.deepEqual(H.cadenceOf({ ...h, perWeek: 2 }, EXP_WK, {}), { type: 'week', times: 2 }, 'значение привычки по умолчанию');
  assert.deepEqual(H.cadenceOf({ ...h, perWeek: 2 }, EXP_WK, { exercise: 0 }), { type: 'day' }, '0 — каждый день, перекрывает привычку');
  assert.deepEqual(H.cadenceOf(h, EXP_WK, { exercise: 9 }), { type: 'day' }, 'кривое число игнорируется');
  assert.deepEqual(H.cadenceOf(h, EXP_WK, {}), { type: 'day' });
});

test('summarizeAll: сумма XP и поставщик серий в днях', () => {
  const entries = [entry('steps', '2026-10-09', 8000), entry('steps', '2026-10-10', 8000), entry('sleep', '2026-10-10', 7)];
  const all = H.summarizeAll(HAB, entries, t('2026-10-10'), EXP_OFF, {});
  assert.equal(all.xp, 45);
  assert.equal(all.habitStreak('steps'), 2);
  assert.equal(all.habitStreak('нет'), 0);
});

test('runLengths и currentRun', () => {
  assert.deepEqual(H.runLengths([1, 2, 3, 5, 6, 9]), [3, 2, 1]);
  assert.deepEqual(H.runLengths([]), []);
  assert.deepEqual(H.runLengths([4]), [1]);
  assert.equal(H.currentRun(new Set([5, 6, 7]), 7), 3);
  assert.equal(H.currentRun(new Set([5, 6, 7]), 8), 3, 'текущего нет, вчерашний есть');
  assert.equal(H.currentRun(new Set([5, 6, 7]), 9), 0);
});

// ---------- сервис ----------
test('record пишет запись журнала: узел habit:*, источник habit, сфера привычки', () => {
  const { svc, store } = mk();
  svc.record('sleep', 7.46);
  const [r] = store.listLog();
  assert.equal(r.node_id, 'habit:sleep');
  assert.equal(r.source, 'habit');
  assert.equal(r.sphere, 'body');
  assert.equal(r.value, 7.5, 'сон — одна цифра после запятой');
  assert.equal(r.minutes, null, 'минуты в колесо идут, только если заданы в настройках привычки');
});

test('record: шаги округляются до целого; привычка без цели пишет 1', () => {
  const { svc, store } = mk();
  svc.record('steps', 7000.6);
  svc.record('breath');
  assert.deepEqual(store.listLog().map((r) => r.value), [7001, 1]);
});

test('record отвергает мусор и ничего не пишет', () => {
  const { svc, store } = mk();
  for (const [name, args] of Object.entries({
    'нет такой привычки': ['нет', 1], 'отрицательное': ['steps', -1], 'выше границы': ['sleep', 25], 'NaN': ['steps', NaN],
    'строка': ['steps', '7000'], 'будущая дата': ['steps', 5, { day: '2026-10-11' }], 'кривая дата': ['steps', 5, { day: '10.10.2026' }],
    'пустое значение у привычки с целью': ['steps', null],
  })) assert.throws(() => svc.record(...args), /./, name);
  assert.equal(store.listLog().length, 0);
});

test('запись задним числом ставится на полдень того дня и идёт в серию', () => {
  const { svc, store } = mk('2026-10-10');
  svc.record('steps', 8000, { day: '2026-10-08' });
  svc.record('steps', 8000, { day: '2026-10-09' });
  svc.record('steps', 8000);
  const r = store.listLog();
  assert.equal(H.fmtDay(r[0].ts), '2026-10-08');
  assert.equal(new Date(r[0].ts).getHours(), 12);
  assert.equal(svc.summary().items.find((i) => i.habit.id === 'steps').streak, 3);
});

test('свои привычки: добавление, уникальные названия, лимит, удаление чистит недельные цели', () => {
  const { svc } = mk();
  const id = svc.addCustom({ title: 'Плавание', unit: 'раз', perWeek: 3 });
  assert.match(id, /^u_/);
  assert.equal(svc.addCustom({ title: 'Йога' }) !== id, true);
  assert.throws(() => svc.addCustom({ title: 'плавание' }), /уже есть/, 'без учёта регистра');
  assert.throws(() => svc.addCustom({ title: 'сон' }), /уже есть/, 'совпадение со встроенной');
  assert.throws(() => svc.addCustom({ title: '' }), /название/);
  assert.throws(() => svc.addCustom({ title: 'Бег', perWeek: 9 }), /раз в неделю/);
  svc.setCadence(id, 2);
  assert.equal(svc.removeCustom(id), true);
  assert.equal(svc.removeCustom(id), false);
  assert.deepEqual(svc.cadenceMap(), {});
  assert.ok(!svc.allHabits().some((h) => h.id === id));
});

test('лимит своих привычек: не больше 30', () => {
  const { svc } = mk();
  for (let i = 0; i < 30; i++) svc.addCustom({ title: `Цель ${i}` });
  assert.throws(() => svc.addCustom({ title: 'Лишняя' }), /не больше 30/);
});

test('идентификаторы своих привычек не повторяются после удаления', () => {
  const { svc } = mk();
  const a = svc.addCustom({ title: 'А' });
  svc.removeCustom(a);
  const b = svc.addCustom({ title: 'Б' });
  assert.notEqual(a, b, 'иначе старые записи журнала прилипнут к новой привычке');
});

test('setCadence: проверка входа', () => {
  const { svc } = mk();
  assert.throws(() => svc.setCadence('нет', 2), /нет/);
  assert.throws(() => svc.setCadence('steps', 7), /1–6/);
  assert.throws(() => svc.setCadence('steps', 1.5), /1–6/);
  svc.setCadence('steps', 3);
  assert.equal(svc.cadenceMap().steps, 3);
  svc.setCadence('steps', null);
  assert.equal(svc.cadenceMap().steps, undefined);
});

test('настройки экспертного режима: умолчания, слияние, проверка, переживают повторное чтение', () => {
  const { svc, store } = mk();
  assert.deepEqual(svc.getExpert(), S.EXPERT_DEFAULT);
  const r = svc.setExpert({ on: true, regress: true, penaltyPct: 70 });
  assert.equal(r.penaltyPct, 70);
  assert.equal(r.graceDays, 1, 'нетронутое сохранилось');
  assert.throws(() => svc.setExpert({ penaltyPct: 55 }), /Экспертный режим/);
  assert.equal(svc.getExpert().penaltyPct, 70, 'отказ не меняет сохранённое');
  svc.setExpert({ vacation: { on: true, from: '2026-10-01', to: '2026-10-05' } });
  assert.deepEqual(svc.getExpert().vacation, { on: true, from: '2026-10-01', to: '2026-10-05' });
  store.setSetting('expert', 'мусор');
  assert.deepEqual(svc.getExpert(), S.EXPERT_DEFAULT, 'испорченная настройка читается как умолчания');
});

test('битые настройки в хранилище не роняют привычки', () => {
  const { svc, store } = mk();
  store.setSetting('habits_custom', 'не список');
  store.setSetting('cadence', [1, 2]);
  assert.deepEqual(svc.customHabits(), []);
  assert.deepEqual(svc.cadenceMap(), {});
  assert.doesNotThrow(() => svc.summary());
});

test('«Плавание 3 раза в неделю»: считается неделями только когда режим включён', () => {
  const { svc, clock } = mk('2026-10-10');
  const id = svc.addCustom({ title: 'Плавание', unit: 'раз', goal: null, perWeek: 3 });
  for (const d of ['2026-10-05', '2026-10-07', '2026-10-09']) svc.record(id, 1, { day: d });
  const item = () => svc.summary(clock.now).items.find((i) => i.habit.id === id);
  assert.equal(item().cadence.type, 'day', 'экспертный режим выключен: цель «каждый день»');
  assert.equal(item().periods, 3, 'три отдельных дня');
  svc.setExpert({ on: true, weekly: true });
  assert.equal(item().cadence.type, 'week');
  assert.equal(item().periods, 1);
  assert.equal(item().weekCount, 3);
  assert.equal(item().xp, 15);
  svc.setExpert({ weekly: false });
  assert.equal(item().cadence.type, 'day', 'выключили — вернулось к суткам');
});

// ---------- привычки и дерево ----------
test('«Здоровье мастера» требует серии трёх привычек по 30 дней; XP привычек входит в общий', () => {
  const { svc, store, clock } = mk('2026-10-30');
  const pack = loadPack(data('branches.json'));
  const prog = createProgress(store, pack, {}, () => clock.now, svc);
  for (const id of ['warrior.h3', 'warrior.h5']) store.setMastered(id, 'manual', 1);
  const rec = (from, to) => {
    for (let i = from; i <= to; i++) for (const id of ['sleep', 'steps', 'exercise']) svc.record(id, { sleep: 7, steps: 8000, exercise: 10 }[id], { day: day('2026-10-30', -i) });
  };
  rec(0, 28); // 29 дней
  let res = prog.sync();
  assert.equal(res.status.get('warrior.h6').status, 'available', '29 дней — рано');
  assert.equal(res.status.get('warrior.h6').conds[0].have, 29);
  rec(29, 29); // 30-й день
  res = prog.sync();
  assert.equal(res.status.get('warrior.h6').status, 'mastered');
  const habitXp = 3 * (30 * 15 + 4 * 50);
  assert.equal(res.habits.xp, habitXp);
  assert.equal(res.xp, habitXp + 100 + 120 + 250, 'награды узлов h3, h5, h6 плюс привычки');
});

test('серия — по самой слабой привычке, одна пропущенная ломает условие', () => {
  const { svc, store, clock } = mk('2026-10-30');
  const pack = loadPack(data('branches.json'));
  const prog = createProgress(store, pack, {}, () => clock.now, svc);
  for (const id of ['warrior.h3', 'warrior.h5']) store.setMastered(id, 'manual', 1);
  for (let i = 0; i < 30; i++) {
    svc.record('sleep', 7, { day: day('2026-10-30', -i) });
    svc.record('steps', 8000, { day: day('2026-10-30', -i) });
    if (i !== 10) svc.record('exercise', 10, { day: day('2026-10-30', -i) });
  }
  const c = prog.sync().status.get('warrior.h6').conds[0];
  assert.equal(c.have, 10, 'зарядка пропущена 10 дней назад: серия 10');
  assert.equal(c.met, false);
});

test('без службы привычек условие «Здоровья мастера» ждёт поставщика', () => {
  const { store, clock } = mk('2026-10-30');
  const pack = loadPack(data('branches.json'));
  const prog = createProgress(store, pack, {}, () => clock.now);
  for (const id of ['warrior.h3', 'warrior.h5']) store.setMastered(id, 'manual', 1);
  const s = prog.sync().status.get('warrior.h6');
  assert.equal(s.conds[0].pending, true);
  assert.equal(s.status, 'available');
});

// ---------- экспорт настроек ----------
const { exportData, importData } = require('../core/exchange');

test('экспорт → импорт сохраняет экспертный режим, свои привычки, недельные цели и их записи', () => {
  const { svc, store } = mk();
  svc.setExpert({ on: true, weekly: true, regress: true, penaltyPct: 80 });
  const id = svc.addCustom({ title: 'Плавание', perWeek: 3 });
  svc.setCadence('exercise', 2);
  svc.record(id, 1, { day: '2026-10-08' });
  const json = JSON.parse(JSON.stringify(exportData(dbOf(store), 0)));
  assert.deepEqual(Object.keys(json.settings).sort(), ['cadence', 'expert', 'habit_seq', 'habits_custom', 'regress_since']);
  const db2 = openDb(':memory:');
  const store2 = createStore(db2, () => t('2026-10-10'));
  importData(db2, json);
  const svc2 = createHabitService(store2, HAB, () => t('2026-10-10'));
  assert.equal(svc2.getExpert().penaltyPct, 80);
  assert.deepEqual(svc2.cadenceMap(), { exercise: 2 });
  assert.equal(svc2.customHabits()[0].title, 'Плавание');
  assert.equal(store2.listLog().length, 1);
  const again = svc2.addCustom({ title: 'Йога' });
  assert.notEqual(again, id, 'счётчик id восстановлен: новые привычки не берут старые id');
});

test('импорт заменяет настройки целиком, а экспорт не тянет чужие ключи meta', () => {
  const { store, svc } = mk();
  svc.setExpert({ on: true });
  store.setMeta('last_run', '123');
  store.setSetting('секрет', { x: 1 });
  const json = JSON.parse(JSON.stringify(exportData(dbOf(store), 0)));
  assert.equal(JSON.stringify(json).includes('last_run'), false);
  assert.equal(JSON.stringify(json).includes('секрет'), false);
  const other = mk();
  other.svc.setExpert({ on: true, regress: true });
  importData(dbOf(other.store), { ...json, settings: {} });
  assert.deepEqual(other.svc.getExpert(), S.EXPERT_DEFAULT, 'в файле настроек нет — прежние стёрты');
});

test('файл версии 3 без settings читается', () => {
  const { store } = mk();
  const v3 = { format: 'dzyukuren', version: 3, exported_at: 0, events: [], occurrences: [], activity_log: [], node_state: [] };
  assert.doesNotThrow(() => importData(dbOf(store), v3));
});

test('импорт отвергает кривые настройки и не трогает БД', () => {
  const { store, svc } = mk();
  svc.setExpert({ on: true });
  const db = dbOf(store);
  const before = JSON.stringify(exportData(db, 0));
  const base = { format: 'dzyukuren', version: 4, exported_at: 0, events: [], occurrences: [], activity_log: [] };
  const goodH = { ...HAB[0], id: 'u_1' };
  const bad = {
    'settings не объект': { ...base, settings: [] },
    'чужой ключ': { ...base, settings: { sounds: {} } },
    'экспертный режим кривой': { ...base, settings: { expert: { ...S.EXPERT_DEFAULT, penaltyPct: 55 } } },
    'привычка не u_*': { ...base, settings: { habits_custom: [{ ...HAB[0] }] } },
    'повтор id привычки': { ...base, settings: { habits_custom: [goodH, goodH] } },
    'привычек больше 30': { ...base, settings: { habits_custom: Array.from({ length: 31 }, (_, i) => ({ ...HAB[0], id: `u_${i}` })) } },
    'цель недели 9': { ...base, settings: { cadence: { sleep: 9 } } },
    'цель недели с кривым id': { ...base, settings: { cadence: { 'S L': 2 } } },
    'счётчик отрицательный': { ...base, settings: { habit_seq: -1 } },
  };
  for (const [name, d] of Object.entries(bad)) {
    assert.throws(() => importData(db, d), /Файл не подходит/, name);
    assert.equal(JSON.stringify(exportData(db, 0)), before, `БД изменилась после «${name}»`);
  }
});
