'use strict';
// Регресс поверх хранилища: сверка штрафов с журналом, «Простить». Арифметика — в regress.js.
const { regressOn } = require('./settings');
const { cadenceOf, fmtDay } = require('./habits');
const R = require('./regress');

function createRegress(store, habitSvc, clock = () => Date.now()) {
  const noon = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

  // Сверка: нужные штрафы записываются, ставшие ненужными (отметили с опозданием, пауза, смена настроек) снимаются.
  function sync(now = clock()) {
    const expert = habitSvc.getExpert();
    if (!regressOn(expert)) return { active: [], added: 0, removed: 0 };
    const since = store.getSetting('regress_since', null) || fmtDay(now);
    const today = fmtDay(now);
    const log = store.listLog({ to: now });
    const habits = habitSvc.allHabits();
    const cm = habitSvc.cadenceMap();
    const cadences = Object.fromEntries(habits.map((h) => [h.id, cadenceOf(h, expert, cm)]));

    const misses = [
      ...R.eventMisses({ expert, since, events: store.listEvents(), occurrences: store.occurrencesInRange(since, today), now }),
      ...R.habitMisses({ expert, since, habits, entries: log, cadences, now }),
    ];
    const desired = R.applyCap(misses, expert, R.earnedByDay(log, habits, cadences, now));
    const want = new Map(desired.map((m) => [m.ref, m]));

    let added = 0, removed = 0;
    store.atomically(() => {
      const have = new Map(log.filter((e) => e.kind === 'penalty').map((e) => [e.ref, e]));
      for (const [ref, m] of want) {
        const cur = have.get(ref);
        if (cur && cur.xp === -m.amount) continue;
        store.addLog({
          ts: noon(m.day), kind: 'penalty', ref, xp: -m.amount, source: 'regress',
          node_id: m.node_id ?? `habit:${m.habit_id}`, event_id: m.event_id ?? null,
        });
        if (!cur) added++;
      }
      for (const ref of have.keys()) {
        if (want.has(ref)) continue;
        store.removeLog(ref, 'penalty');
        store.removeLog(ref, 'forgive');
        removed++;
      }
    });
    return { active: desired, added, removed };
  }

  // Действующие штрафы с пометкой «прощён», для журнала штрафов на экране.
  function penalties() {
    const log = store.listLog();
    const forgiven = new Set(log.filter((e) => e.kind === 'forgive').map((e) => e.ref));
    return log.filter((e) => e.kind === 'penalty').map((e) => ({ ref: e.ref, xp: e.xp, ts: e.ts, node_id: e.node_id, forgiven: forgiven.has(e.ref) }));
  }

  function forgive(ref) {
    if (!store.listLog({ kind: 'penalty' }).some((e) => e.ref === ref)) throw new Error('Такого штрафа нет');
    store.addLog({ kind: 'forgive', ref, source: 'regress' });
  }
  const unforgive = (ref) => store.removeLog(ref, 'forgive');

  return { sync, penalties, forgive, unforgive };
}

module.exports = { createRegress };
