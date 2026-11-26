'use strict';
// Связка дерева с хранилищем: читает журнал и освоенное, считает по tree.js, записывает новое освоение.
// Вся арифметика — в tree.js; здесь только ввод-вывод и калибровка.
const { evaluate, totalXp, levelOf } = require('./tree');
const { questXp, penaltyTotal, effectiveXp } = require('./regress');
const { regressOn } = require('./settings');

function createProgress(store, pack, ctx = {}, clock = () => Date.now(), habits = null, regress = null) {
  const byId = new Map(pack.nodes.map((n) => [n.id, n]));

  // Пересчёт: новое освоение пишется в node_state, возвращается снимок состояния.
  function sync(now = clock()) {
    if (regress) regress.sync(now); // штрафы сверяются до подсчёта XP
    const log = store.listLog({ to: Number.MAX_SAFE_INTEGER });
    // Серии привычек питают условия узлов; XP привычек добавляется к XP освоенных узлов.
    const hs = habits ? habits.summary(now) : null;
    const res = evaluate(pack, log, store.getMastered(), now, hs ? { ...ctx, habitStreak: hs.habitStreak } : ctx);
    for (const id of res.newly) store.setMastered(id, 'auto', now);
    // XP: награды освоенных узлов + квесты + привычки − штрафы регресса; ниже наград освоенных узлов не падает (REQ-13.4).
    const parts = {
      nodesXp: totalXp(pack, res.mastered), questXp: questXp(log), habitsXp: hs ? hs.xp : 0,
      penalties: habits && regressOn(habits.getExpert()) ? penaltyTotal(log) : 0,
    };
    const xp = effectiveXp(parts);
    return { status: res.status, newly: res.newly, xp, ...levelOf(xp), habits: hs, parts };
  }

  // Калибровка (REQ-2.6): отметить уже освоенные корни. Освоенный корень тянет за собой всех своих предков —
  // «3 дан» без «1 дана» не бывает. Не-корень отвергается: игровые узлы осваиваются только делом.
  function calibrate(ids, now = clock()) {
    for (const id of ids) {
      const n = byId.get(id);
      if (!n) throw new Error(`Калибровка: узла «${id}» нет в паке`);
      if (n.kind !== 'root') throw new Error(`Калибровка: «${n.title}» не корень, его нельзя отметить освоенным заранее`);
    }
    const want = new Set();
    const up = (id) => { if (want.has(id)) return; want.add(id); byId.get(id).parents.forEach(up); };
    ids.forEach(up);
    for (const id of want) store.setMastered(id, 'calibration', now);
    return sync(now);
  }

  return { sync, calibrate };
}

module.exports = { createProgress };
