'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb, createStore } = require('../core/store');
const { fmtDate } = require('../core/scheduler');
const A = require('../core/autoplan');
const { exportData, importData } = require('../core/exchange');

const at = (s, h = 10, m = 0) => new Date(`${s}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime();
const cfg = (o = {}) => ({ on: true, pref: 'evening', from: '08:00', to: '23:00', min: 1, max: 3, duration: 30, ...o });
const nodes = (n) => Array.from({ length: n }, (_, i) => ({ id: `n${i + 1}`, title: `Узел ${i + 1}`, value_type: 'mark' }));
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

function mk(now = at('2026-11-02', 10, 0), cands = nodes(3)) {
  const clock = { now, cands };
  const store = createStore(openDb(':memory:'), () => clock.now);
  const ap = A.createAutoplan(store, { candidates: () => clock.cands, clock: () => clock.now });
  return { clock, store, ap };
}

test('настройки: проверка границ, шага, минимума и максимума', () => {
  assert.deepEqual(A.validateAutoplan(cfg()), cfg());
  const bad = (o, re) => assert.throws(() => A.validateAutoplan(cfg(o)), re);
  bad({ on: 1 }, /включено/);
  bad({ pref: 'ночью' }, /предпочтение/);
  bad({ from: '8:00' }, /начала/);
  bad({ from: '08:10' }, /шагом 15/);
  bad({ to: '24:00' }, /конца/);
  bad({ to: '23:10' }, /шагом 15/);
  bad({ from: '23:00', to: '08:00' }, /раньше конца/);
  bad({ from: '08:00', to: '08:00' }, /раньше конца/);
  bad({ from: '08:00', to: '08:30', duration: 60 }, /не помещается/);
  bad({ duration: 10 }, /длительность/);
  bad({ duration: 20 }, /длительность/);
  bad({ duration: 255 }, /длительность/);
  bad({ min: 0 }, /от 1 до 10/);
  bad({ max: 11 }, /от 1 до 10/);
  bad({ min: 4, max: 3 }, /минимум/);
  bad({ extra: 1 }, /лишнее/);
  assert.throws(() => A.validateAutoplan(null), /объект/);
  assert.throws(() => A.validateAutoplan([]), /объект/);
  assert.doesNotThrow(() => A.validateAutoplan(cfg({ min: 3, max: 3, duration: 240, from: '00:00', to: '23:45' })));
});

test('чтение настроек терпимое: битое → по умолчанию, выключатель сохраняется', () => {
  assert.deepEqual(A.readAutoplan(null), A.DEFAULT);
  assert.deepEqual(A.readAutoplan('{плохо'), A.DEFAULT);
  assert.deepEqual(A.readAutoplan(JSON.stringify(cfg({ max: 5 }))), cfg({ max: 5 }));
  assert.deepEqual(A.readAutoplan({ on: true }), { ...A.DEFAULT, on: true });
  assert.deepEqual(A.readAutoplan({ on: true, from: '23:00', to: '08:00' }), { ...A.DEFAULT, on: true });
  assert.equal(A.readAutoplan({ on: 'да' }).on, false);
});

test('слот: вечером с 18:00, утром с начала дня, потом запасной порядок', () => {
  assert.equal(A.pickSlot(cfg({ pref: 'evening' }), []), 18 * 60);
  assert.equal(A.pickSlot(cfg({ pref: 'morning' }), []), 8 * 60);
  assert.equal(A.pickSlot(cfg({ pref: 'any' }), []), 8 * 60, 'без желаемого начала — самый ранний');
  assert.equal(A.pickSlot(cfg({ pref: 'evening' }), [[18 * 60, 19 * 60]]), 19 * 60);
  assert.equal(A.pickSlot(cfg({ pref: 'evening', from: '08:00', to: '18:00' }), []), 17 * 60 + 30, 'вечер закрыт границей дня: берём самое позднее из подходящих');
  assert.equal(A.pickSlot(cfg({ pref: 'morning' }), [[8 * 60, 12 * 60]]), 12 * 60, 'утро занято: первое свободное после');
  assert.equal(A.pickSlot(cfg({ pref: 'morning' }), [[0, 24 * 60]]), null);
});

test('слот: «в любое время» тянется к желаемому началу, а не к утру; событие не налезает на следующее', () => {
  assert.equal(A.pickSlot(cfg({ pref: 'any' }), [], 0, 14 * 60), 14 * 60);
  assert.equal(A.pickSlot(cfg({ pref: 'any' }), [[14 * 60, 15 * 60]], 0, 14 * 60), 13 * 60 + 30, 'занято — ближайший свободный');
  assert.equal(A.pickSlot(cfg({ pref: 'morning' }), [[8 * 60 + 15, 9 * 60]]), 9 * 60, 'слот 08:00–08:30 налезает на событие в 08:15');
  assert.equal(A.pickSlot(cfg({ pref: 'evening' }), [[18 * 60 + 15, 19 * 60]]), 19 * 60);
});

test('план: «в любое время» раскладывает события по дню равномерно', () => {
  const p = A.buildPlan({ cfg: cfg({ pref: 'any', from: '08:00', to: '20:00', max: 3 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(3), occ: [] });
  const day = p.create.filter((c) => c.date === '2026-11-03').map((c) => mins(c.time)).sort((a, b) => a - b);
  assert.equal(day.length, 3);
  assert.ok(day[0] < 11 * 60 && day[1] > 11 * 60 && day[1] < 15 * 60 && day[2] > 15 * 60, `события разошлись по дню: ${day.join(',')}`);
});

test('слот: не внахлёст, шаг 15 минут, не раньше «сейчас», конец не выходит за границу дня', () => {
  const c = cfg({ pref: 'any', duration: 45 });
  assert.equal(A.pickSlot(c, [[8 * 60, 8 * 60 + 20]]), 8 * 60 + 30, 'после занятого, выровнено на шаг');
  assert.equal(A.pickSlot(c, [], 8 * 60 + 5), 8 * 60 + 15);
  const last = A.pickSlot(cfg({ pref: 'evening', duration: 60 }), [[18 * 60, 22 * 60]]);
  assert.ok(last + 60 <= 23 * 60, 'событие заканчивается до конца дня');
  assert.equal(A.pickSlot(c, [[8 * 60, 23 * 60]]), null);
  assert.equal(A.pickSlot(cfg({ duration: 30 }), [], 23 * 60), null, 'после конца дня слота нет');
});

test('план: до максимума в день, по числу узлов; три узла и максимум 3 дают 3 в день на 7 дней', () => {
  const p = A.buildPlan({ cfg: cfg(), nowTs: at('2026-11-02', 7, 0), candidates: nodes(3), occ: [] });
  assert.equal(p.create.length, 21);
  assert.equal(p.days.length, 7);
  for (const d of p.days) assert.equal(p.create.filter((c) => c.date === d).length, 3);
  const two = A.buildPlan({ cfg: cfg(), nowTs: at('2026-11-02', 7, 0), candidates: nodes(2), occ: [] });
  assert.equal(two.create.length, 14, 'узлов меньше максимума — по числу узлов');
  const many = A.buildPlan({ cfg: cfg({ max: 2 }), nowTs: at('2026-11-02', 7, 0), candidates: nodes(8), occ: [] });
  assert.equal(many.create.length, 14);
});

test('план: нет доступных узлов — ничего не создаётся', () => {
  const p = A.buildPlan({ cfg: cfg(), nowTs: at('2026-11-02'), candidates: [], occ: [] });
  assert.deepEqual([p.create.length, p.remove.length], [0, 0]);
});

test('план: события в границах дня, не внахлёст, нужной длительности и на шаге 15 минут', () => {
  const c = cfg({ max: 4, duration: 45, from: '09:00', to: '21:00', pref: 'morning' });
  const p = A.buildPlan({ cfg: c, nowTs: at('2026-11-02', 6, 0), candidates: nodes(5), occ: [] });
  for (const d of p.days) {
    const day = p.create.filter((x) => x.date === d).sort((a, b) => a.time.localeCompare(b.time));
    assert.equal(day.length, 4);
    day.forEach((e, i) => {
      assert.equal(e.duration, 45);
      assert.equal(mins(e.time) % 15, 0);
      assert.ok(mins(e.time) >= 9 * 60 && mins(e.time) + 45 <= 21 * 60);
      if (i) assert.ok(mins(e.time) >= mins(day[i - 1].time) + 45, 'без нахлёста');
    });
  }
});

test('план: утром — первый слот в начале дня, вечером — с 18:00', () => {
  const m = A.buildPlan({ cfg: cfg({ pref: 'morning' }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ: [] });
  assert.ok(m.create.every((c) => c.time === '08:00'));
  const e = A.buildPlan({ cfg: cfg({ pref: 'evening' }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ: [] });
  assert.ok(e.create.every((c) => c.time === '18:00'));
});

test('план: узлы чередуются по дням, нагрузка делится поровну', () => {
  const p = A.buildPlan({ cfg: cfg({ max: 2 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(4), occ: [] });
  const cnt = {};
  p.create.forEach((c) => { cnt[c.node_id] = (cnt[c.node_id] || 0) + 1; });
  assert.deepEqual(Object.values(cnt).sort(), [3, 3, 4, 4]);
  for (const d of p.days) assert.equal(new Set(p.create.filter((c) => c.date === d).map((c) => c.node_id)).size, 2, 'один узел в день один раз');
});

test('план: сегодня только то, что позже «сейчас» (на ближайший шаг 15 минут)', () => {
  const p = A.buildPlan({ cfg: cfg({ pref: 'any' }), nowTs: at('2026-11-02', 20, 10), candidates: nodes(2), occ: [] });
  const today = p.create.filter((c) => c.date === '2026-11-02').map((c) => c.time).sort();
  assert.deepEqual(today, ['20:15', '20:45']);
  const late = A.buildPlan({ cfg: cfg({ pref: 'any' }), nowTs: at('2026-11-02', 22, 40), candidates: nodes(2), occ: [] });
  assert.equal(late.create.filter((c) => c.date === '2026-11-02').length, 0, 'до конца дня слотов нет');
  assert.equal(late.create.filter((c) => c.date === '2026-11-03').length, 2);
});

test('план: ровно на границе шага «сейчас» не занимается, берётся следующий', () => {
  const p = A.buildPlan({ cfg: cfg({ pref: 'any' }), nowTs: at('2026-11-02', 20, 15), candidates: nodes(1), occ: [] });
  assert.deepEqual(p.create.filter((c) => c.date === '2026-11-02').map((c) => c.time), ['20:30']);
});

test('сервис: удаление чужого (ручного) события не заносится в список «не ставить»', () => {
  const { store, ap } = mk(at('2026-11-02', 6, 0), nodes(1));
  const id = store.addEvent({ title: 'Ручное', start_date: '2026-11-03', time: '08:00', node_id: 'n1' });
  ap.forget(id);
  store.deleteEvent(id);
  ap.setConfig(cfg({ max: 1 }));
  assert.ok(store.listEvents().some((e) => e.auto && e.start_date === '2026-11-03' && e.node_id === 'n1'), 'узел в этот день снова доступен автоплану');
});

test('план: чужие события заняты и узлы с собственным событием человека не планируются', () => {
  const occ = [
    { event_id: 1, date: '2026-11-03', time: '18:00', duration: 90, auto: false, node_id: null, status: 'pending' },
    { event_id: 2, date: '2026-11-04', time: '10:00', duration: 30, auto: false, node_id: 'n1', status: 'pending' },
  ];
  const p = A.buildPlan({ cfg: cfg({ max: 3 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(3), occ });
  const day3 = p.create.filter((c) => c.date === '2026-11-03').map((c) => mins(c.time));
  assert.ok(day3.every((m) => m >= 19 * 60 + 30 || m + 30 <= 18 * 60), 'в 18:00–19:30 занято');
  assert.ok(p.create.every((c) => c.node_id !== 'n1'), 'узел n1 уже в плане человека — автоплан его не берёт');
  assert.equal(p.create.filter((c) => c.date === '2026-11-03').length, 2, 'остальных узлов два');
});

test('план: освоенный (исчезнувший из списка) узел снимает будущие события, прошлые и отмеченные остаются', () => {
  const occ = [
    { event_id: 10, date: '2026-11-02', time: '09:00', duration: 30, auto: true, node_id: 'n9', status: 'done' },
    { event_id: 11, date: '2026-11-02', time: '09:00', duration: 30, auto: true, node_id: 'n9', status: 'pending' },
    { event_id: 12, date: '2026-11-03', time: '18:00', duration: 30, auto: true, node_id: 'n9', status: 'pending' },
    { event_id: 13, date: '2026-11-03', time: '18:30', duration: 30, auto: true, node_id: 'n1', status: 'pending' },
    { event_id: 14, date: '2026-11-04', time: '18:00', duration: 30, auto: true, node_id: 'n9', status: 'skipped' },
  ];
  const p = A.buildPlan({ cfg: cfg(), nowTs: at('2026-11-02', 12, 0), candidates: nodes(2), occ });
  assert.deepEqual(p.remove.sort((a, b) => a - b), [12], 'снято одно будущее событие освоенного узла');
  assert.ok(!p.remove.includes(10) && !p.remove.includes(11) && !p.remove.includes(13) && !p.remove.includes(14));
});

test('план: отмеченное и пропущенное считается в квоту дня, освободившиеся слоты занимаются другими узлами', () => {
  const occ = [
    { event_id: 1, date: '2026-11-03', time: '18:00', duration: 30, auto: true, node_id: 'n1', status: 'done' },
    { event_id: 2, date: '2026-11-03', time: '18:30', duration: 30, auto: true, node_id: 'n2', status: 'skipped' },
  ];
  const p = A.buildPlan({ cfg: cfg({ max: 3 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(3), occ });
  const d = p.create.filter((c) => c.date === '2026-11-03');
  assert.equal(d.length, 1, 'квота 3: два уже были, добавляем один');
  assert.equal(d[0].node_id, 'n3');
});

test('план: удалённые человеком слоты не воссоздаются; «пересобрать» убирает всё будущее и планирует заново', () => {
  const skip = new Set(['n1|2026-11-03']);
  const p = A.buildPlan({ cfg: cfg({ max: 1 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(2), occ: [], skip });
  assert.ok(!p.create.some((c) => c.node_id === 'n1' && c.date === '2026-11-03'));
  assert.equal(p.create.filter((c) => c.date === '2026-11-03').length, 1);
  const occ = [{ event_id: 5, date: '2026-11-03', time: '18:00', duration: 30, auto: true, node_id: 'n1', status: 'pending' }];
  const r = A.buildPlan({ cfg: cfg({ pref: 'morning', max: 1 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(2), occ, rebuild: true });
  assert.deepEqual(r.remove, [5]);
  assert.ok(r.create.filter((c) => c.date === '2026-11-03').every((c) => c.time === '08:00'));
});

test('сервис: создаёт события-квесты с узлом, длительностью и признаком auto; повторный пересчёт ничего не меняет', () => {
  const { store, ap } = mk();
  ap.setConfig(cfg({ max: 2 }));
  const evs = store.listEvents();
  assert.equal(evs.length, 14);
  assert.ok(evs.every((e) => e.auto === true && e.duration === 30 && e.repeat === 'none' && e.node_id && e.title.startsWith('Узел')));
  const again = ap.sync();
  assert.deepEqual(again, { created: 0, removed: 0, moved: 0 });
  assert.equal(store.listEvents().length, 14);
  assert.equal(ap.summary().planned, 14);
});

test('сервис: выключено — ничего не создаётся, при выключении будущее снимается, прошлое и отмеченное остаётся', () => {
  const { store, ap, clock } = mk();
  assert.deepEqual(ap.sync(), { created: 0, removed: 0, moved: 0 });
  assert.equal(store.listEvents().length, 0);
  ap.setConfig(cfg());
  const todayBefore = store.listEvents().filter((e) => e.start_date === '2026-11-02').length;
  assert.ok(todayBefore >= 1);
  const later = store.listEvents().find((e) => e.start_date === '2026-11-04');
  store.complete(later.id, later.start_date);
  clock.now = at('2026-11-02', 23, 30);
  ap.setConfig(cfg({ on: false }));
  const left = store.listEvents();
  assert.equal(left.filter((e) => e.start_date === '2026-11-02').length, todayBefore, 'сегодняшние, которые уже прошли, остались');
  assert.deepEqual(left.filter((e) => e.start_date > '2026-11-02').map((e) => e.id), [later.id], 'будущее снято, кроме уже отмеченного');
});

test('сервис: освоил узел — его события на будущие дни снимаются, слоты занимают другие узлы', () => {
  const { store, ap, clock } = mk(at('2026-11-02', 6, 0), nodes(4));
  ap.setConfig(cfg({ max: 2 }));
  const n1 = store.listEvents().filter((e) => e.node_id === 'n1');
  assert.ok(n1.length >= 3);
  clock.cands = nodes(4).filter((c) => c.id !== 'n1');
  const r = ap.sync();
  assert.equal(r.removed, n1.length);
  assert.equal(store.listEvents().filter((e) => e.node_id === 'n1').length, 0);
  assert.equal(store.listEvents().length, 14, 'слоты освободились и заняты оставшимися узлами');
});

test('сервис: узел, освоенный сегодня после отметки события, не теряет выполненное', () => {
  const { store, ap, clock } = mk(at('2026-11-02', 6, 0), nodes(2));
  ap.setConfig(cfg({ max: 2 }));
  const today = store.listEvents().filter((e) => e.start_date === '2026-11-02');
  store.complete(today[0].id, today[0].start_date);
  clock.now = at('2026-11-02', 22, 0);
  clock.cands = nodes(2).filter((c) => c.id !== today[0].node_id);
  ap.sync();
  assert.ok(store.getEvent(today[0].id), 'выполненное событие осталось');
});

test('сервис: удалённый человеком слот не возвращается; изменённое человеком событие больше не трогается', () => {
  const { store, ap } = mk(at('2026-11-02', 6, 0), nodes(1));
  ap.setConfig(cfg({ max: 1 }));
  const d3 = store.listEvents().find((e) => e.start_date === '2026-11-03');
  ap.forget(d3.id);
  store.deleteEvent(d3.id);
  ap.sync();
  assert.equal(store.listEvents().some((e) => e.start_date === '2026-11-03'), false, 'не воссоздан');
  const d4 = store.listEvents().find((e) => e.start_date === '2026-11-04');
  store.updateEvent(d4.id, { time: '07:15', auto: false });
  const r = ap.sync();
  assert.equal(store.getEvent(d4.id).time, '07:15');
  assert.equal(store.listEvents().filter((e) => e.node_id === 'n1' && e.start_date === '2026-11-04').length, 1, 'узел у человека в плане: автоплан второго не ставит');
  void r;
});

test('сервис: смена настроек пересобирает будущее (предпочтение, длительность)', () => {
  const { store, ap } = mk(at('2026-11-02', 6, 0), nodes(2));
  ap.setConfig(cfg({ pref: 'evening', max: 1 }));
  assert.ok(store.listEvents().every((e) => e.time === '18:00'));
  ap.setConfig(cfg({ pref: 'morning', max: 1, duration: 60 }));
  assert.ok(store.listEvents().every((e) => e.time === '08:00' && e.duration === 60));
  assert.equal(store.listEvents().length, 7);
  assert.throws(() => ap.setConfig(cfg({ min: 5, max: 1 })), /минимум/);
  assert.equal(store.listEvents().length, 7, 'неверные настройки ничего не меняют');
});

test('сервис: события в общем календаре занимают время, автоплан обходит их', () => {
  const { store, ap } = mk(at('2026-11-02', 6, 0), nodes(1));
  store.addEvent({ title: 'Встреча', start_date: '2026-11-03', time: '18:00', duration: 120 });
  ap.setConfig(cfg({ max: 1 }));
  const e = store.listEvents().find((x) => x.auto && x.start_date === '2026-11-03');
  assert.ok(mins(e.time) >= 20 * 60 || mins(e.time) + 30 <= 18 * 60);
});

test('события: длительность и признак авто хранятся, проверяются, переживают экспорт и импорт', () => {
  const db = openDb(':memory:');
  const store = createStore(db);
  const id = store.addEvent({ title: 'Е', start_date: '2026-11-02', time: '10:00' });
  assert.equal(store.getEvent(id).duration, 30);
  assert.equal(store.getEvent(id).auto, false);
  assert.throws(() => store.addEvent({ title: 'Е', start_date: '2026-11-02', time: '10:00', duration: 20 }), /Длительность/);
  assert.throws(() => store.addEvent({ title: 'Е', start_date: '2026-11-02', time: '10:00', duration: 495 }), /Длительность/);
  assert.throws(() => store.addEvent({ title: 'Е', start_date: '2026-11-02', time: '10:00', duration: 0 }), /Длительность/);
  const id2 = store.addEvent({ title: 'Авто', start_date: '2026-11-03', time: '19:00', duration: 45, auto: true, node_id: 'n1' });
  const data = JSON.parse(JSON.stringify(exportData(db)));
  const e2 = data.events.find((e) => e.id === id2);
  assert.equal(e2.duration, 45);
  const other = openDb(':memory:');
  importData(other, data);
  const got = createStore(other).getEvent(id2);
  assert.deepEqual([got.duration, got.auto], [45, true]);
  const bad = JSON.parse(JSON.stringify(data)); bad.events[0].duration = 7;
  assert.throws(() => importData(openDb(':memory:'), bad), /Файл не подходит/);
  const old = JSON.parse(JSON.stringify(data)); delete old.events[0].duration; delete old.events[0].auto;
  assert.doesNotThrow(() => importData(openDb(':memory:'), old), 'старые файлы без длительности читаются');
});

test('настройка автопланирования входит в экспорт и проверяется при импорте', () => {
  const db = openDb(':memory:');
  const store = createStore(db);
  const ap = A.createAutoplan(store, { candidates: () => [], clock: () => at('2026-11-02') });
  ap.setConfig(cfg({ max: 4, pref: 'morning' }));
  const data = JSON.parse(JSON.stringify(exportData(db)));
  assert.equal(data.settings.autoplan.max, 4);
  const other = openDb(':memory:');
  importData(other, data);
  assert.equal(A.readAutoplan(createStore(other).getSetting('autoplan', null)).pref, 'morning');
  const bad = JSON.parse(JSON.stringify(data)); bad.settings.autoplan.duration = 20;
  assert.throws(() => importData(openDb(':memory:'), bad), /Файл не подходит/);
});

test('горизонт: семь дней от сегодняшнего, через смену месяца', () => {
  assert.deepEqual(A.horizonDays(at('2026-10-29')), ['2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04']);
  assert.equal(fmtDate(new Date(at('2026-10-29'))), '2026-10-29');
});

// ---------- сдвиг автособытий, на которые человек поставил или перенёс своё ----------
const autoOcc = (id, date, time, node, extra = {}) => ({ event_id: id, date, time, duration: 30, auto: true, node_id: node, status: 'pending', ...extra });
const manOcc = (id, date, time, duration = 60) => ({ event_id: id, date, time, duration, auto: false, node_id: null, status: 'pending' });

test('сдвиг: своё событие легло на автособытие — оно уезжает на ближайший свободный слот после него', () => {
  const occ = [autoOcc(1, '2026-11-03', '18:00', 'n1'), manOcc(2, '2026-11-03', '18:00', 60)];
  const p = A.buildPlan({ cfg: cfg({ max: 1 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ });
  assert.deepEqual(p.move, [{ event_id: 1, date: '2026-11-03', time: '19:00' }]);
  assert.deepEqual(p.remove, []);
});

test('сдвиг: не пересекающееся не двигается', () => {
  const occ = [autoOcc(1, '2026-11-03', '18:00', 'n1'), manOcc(2, '2026-11-03', '18:30', 60)];
  const p = A.buildPlan({ cfg: cfg({ max: 1 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ });
  assert.deepEqual(p.move, []);
});

test('сдвиг: после занятого места нет — ближайший свободный слот перед ним', () => {
  const occ = [autoOcc(1, '2026-11-03', '18:00', 'n1'), manOcc(2, '2026-11-03', '18:00', 60)];
  const p = A.buildPlan({ cfg: cfg({ max: 1, from: '08:00', to: '19:00' }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ });
  assert.deepEqual(p.move, [{ event_id: 1, date: '2026-11-03', time: '17:30' }]);
});

test('сдвиг: день забит целиком — событие уезжает на следующий день, где есть квота и место', () => {
  const occ = [autoOcc(1, '2026-11-03', '08:00', 'n1'), manOcc(2, '2026-11-03', '08:00', 60)];
  const p = A.buildPlan({ cfg: cfg({ max: 1, from: '08:00', to: '09:00', pref: 'morning' }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ });
  assert.equal(p.move.length, 1);
  assert.equal(p.move[0].event_id, 1);
  assert.equal(p.move[0].date, '2026-11-04');
  assert.equal(p.move[0].time, '08:00');
  assert.ok(!p.create.some((c) => c.date === '2026-11-04'), 'квота следующего дня занята сдвинутым событием, второго не создаём');
});

test('сдвиг: места нигде нет — автособытие снимается', () => {
  const full = (id, date) => manOcc(id, date, '08:00', 60);
  const days = A.horizonDays(at('2026-11-02', 6, 0)).slice(1);
  const occ = [autoOcc(1, '2026-11-03', '08:00', 'n1'), ...days.map((d, i) => full(10 + i, d))];
  const p = A.buildPlan({ cfg: cfg({ max: 1, from: '08:00', to: '09:00', pref: 'morning' }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ });
  assert.deepEqual(p.remove, [1]);
  assert.deepEqual(p.move, []);
});

test('сдвиг: сегодня не уезжает в прошлое и не раньше «сейчас»', () => {
  const occ = [autoOcc(1, '2026-11-02', '21:00', 'n1'), manOcc(2, '2026-11-02', '21:00', 60)];
  const p = A.buildPlan({ cfg: cfg({ max: 1 }), nowTs: at('2026-11-02', 20, 10), candidates: nodes(1), occ });
  assert.deepEqual(p.move, [{ event_id: 1, date: '2026-11-02', time: '22:00' }]);
  const tight = A.buildPlan({ cfg: cfg({ max: 1, to: '22:00' }), nowTs: at('2026-11-02', 20, 10), candidates: nodes(1), occ });
  assert.ok(tight.move.every((m) => m.date > '2026-11-02' || mins(m.time) >= 20 * 60 + 15), 'после «сейчас»');
});

test('сдвиг: два автособытия под чужим — переставляются без наложения друг на друга', () => {
  const occ = [autoOcc(1, '2026-11-03', '18:00', 'n1'), autoOcc(2, '2026-11-03', '18:30', 'n2'), manOcc(3, '2026-11-03', '18:00', 60)];
  const p = A.buildPlan({ cfg: cfg({ max: 2 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(2), occ });
  assert.equal(p.move.length, 2);
  const t = p.move.map((m) => mins(m.time)).sort((a, b) => a - b);
  assert.ok(t[0] >= 19 * 60 && t[1] >= t[0] + 30, `без наложения: ${t.join(',')}`);
});

test('сдвиг: отмеченные и прошедшие автособытия не сдвигаются даже под чужим', () => {
  const occ = [autoOcc(1, '2026-11-03', '18:00', 'n1', { status: 'done' }), manOcc(2, '2026-11-03', '18:00', 60)];
  const p = A.buildPlan({ cfg: cfg({ max: 1 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ });
  assert.deepEqual(p.move, []);
  assert.deepEqual(p.remove, []);
});

test('сервис: человек перенёс своё событие на автособытие — автособытие само уезжает, остаётся «авто», повтор ничего не меняет', () => {
  const { store, ap } = mk(at('2026-11-02', 6, 0), nodes(1));
  ap.setConfig(cfg({ max: 1 }));
  const a = store.listEvents().find((e) => e.start_date === '2026-11-03');
  assert.equal(a.time, '18:00');
  store.addEvent({ title: 'Своё', start_date: '2026-11-03', time: '18:00', duration: 60 });
  const r = ap.sync();
  assert.equal(r.moved, 1);
  const b = store.getEvent(a.id);
  assert.deepEqual([b.start_date, b.time, b.auto, b.node_id], ['2026-11-03', '19:00', true, 'n1']);
  assert.deepEqual(ap.sync(), { created: 0, removed: 0, moved: 0 });
  const mine = store.listEvents().find((e) => e.title === 'Своё');
  store.updateEvent(mine.id, { time: '19:00', duration: 30 });
  const r2 = ap.sync();
  assert.equal(r2.moved, 1, 'перенёс своё на уже сдвинутое — оно снова уступает');
  assert.notEqual(store.getEvent(a.id).time, '19:00');
});

test('сдвиг: сегодня слот перед занятым не уходит в прошлое — событие уезжает на другой день', () => {
  const occ = [autoOcc(1, '2026-11-02', '21:00', 'n1'), manOcc(2, '2026-11-02', '20:30', 150)];
  const p = A.buildPlan({ cfg: cfg({ max: 1 }), nowTs: at('2026-11-02', 20, 10), candidates: nodes(1), occ });
  assert.equal(p.move.length, 1);
  assert.equal(p.move[0].date, '2026-11-03', 'сегодня подходящего слота после «сейчас» нет');
});

const wholeDay = (id, date) => manOcc(id, date, '08:00', 60);
const tight = (o = {}) => cfg({ max: 1, from: '08:00', to: '09:00', pref: 'morning', ...o });

test('сдвиг: день забит — событие уезжает только вперёд, не на более ранний день', () => {
  const occ = [autoOcc(1, '2026-11-04', '08:00', 'n1'), wholeDay(2, '2026-11-04')];
  const p = A.buildPlan({ cfg: tight(), nowTs: at('2026-11-02', 6, 0), candidates: nodes(1), occ });
  assert.equal(p.move.length, 1);
  assert.equal(p.move[0].date, '2026-11-05', 'не 03.11, где есть свободная квота и место');
});

test('сдвиг: при переезде учитывается квота следующего дня — занятый день пропускается', () => {
  const occ = [autoOcc(1, '2026-11-03', '08:00', 'n1'), wholeDay(2, '2026-11-03'), autoOcc(3, '2026-11-04', '08:00', 'n2')];
  const p = A.buildPlan({ cfg: tight(), nowTs: at('2026-11-02', 6, 0), candidates: nodes(2), occ });
  const m = p.move.find((x) => x.event_id === 1);
  assert.ok(m && m.date === '2026-11-05', `04.11 уже занят событием n2 (квота 1): ${JSON.stringify(p.move)}`);
});

test('сдвиг: два события, уезжающие на один день, не встают на один слот', () => {
  const occ = [autoOcc(1, '2026-11-03', '08:00', 'n1'), autoOcc(2, '2026-11-03', '08:30', 'n2'), wholeDay(3, '2026-11-03')];
  const p = A.buildPlan({ cfg: tight({ max: 2 }), nowTs: at('2026-11-02', 6, 0), candidates: nodes(2), occ });
  const to4 = p.move.filter((m) => m.date === '2026-11-04').map((m) => m.time);
  assert.equal(to4.length, 2);
  assert.equal(new Set(to4).size, 2, `разные слоты: ${to4.join(',')}`);
});
