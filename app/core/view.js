'use strict';
// Состояние для окна: всё, что нужно экранам «Сегодня», «Привычки», «Древо», «Эксперт», одним JSON-безопасным объектом.
// Чистая сборка без побочных эффектов (кроме чтения сервисов); окно получает готовое и ничего не считает само.

const { layoutPack } = require('./layout');

const NEXT_COUNT = 5; // единственная выборка «что дальше»: «Сегодня» берёт все 5, «Древо» — первые 3

// Подпись штрафа по ссылке: ev:<id>|<дата>, hd:<привычка>|<дата>, hw:<привычка>|<неделя>.
function labelOf(ref, events, habits) {
  const [kind, rest = ''] = String(ref).split(':');
  const [id, tail = ''] = rest.split('|');
  if (kind === 'ev') {
    const ev = events.find((e) => String(e.id) === id);
    return { title: ev ? ev.title : 'Удалённое событие', day: tail, what: 'событие' };
  }
  const h = habits.find((x) => x.id === id);
  if (kind === 'hd') return { title: h ? h.title : 'Привычка', day: tail, what: 'привычка' };
  if (kind === 'hw') return { title: h ? h.title : 'Привычка', day: null, what: 'неделя' };
  return { title: ref, day: null, what: '' };
}

function buildState({ pack, res, habitSvc, regress, store, onboarding, achievements, templates = [], presets = [], paths = [], autoplan = null }) {
  // Свои достижения до старта: корни без родителей и условий, освоены сразу; в паке их нет, на опыт и прогресс не влияют
  const custom = achievements.list().map((a) => ({
    id: `user.${a.id}`, branch: a.branch, kind: 'root', title: a.title, icon: '✓', parents: [], xp: 0, custom: true,
    rec: null, disc: null, status: 'mastered', progress: 1,
    conds: [{ type: 'once', text: 'Освоено до старта приложения', unit: null, need: 1, have: 1, met: true, pending: false }],
  }));
  const places = layoutPack({ branches: pack.branches, nodes: pack.nodes.concat(custom) });
  const prefs = onboarding.getBranchPrefs(pack.branches);
  // Главная ветка первой, остальные в порядке пака; выключенные остаются в списке с признаком on: false (прогресс не теряется)
  const branches = pack.branches.map((b, i) => ({ ...b, base: b.name, name: prefs.items[b.id].name, on: prefs.items[b.id].on, main: b.id === prefs.main, i }))
    .sort((a, b) => (b.main - a.main) || (a.i - b.i)).map(({ i, ...b }) => b);
  const events = store.listEvents();
  const habits = habitSvc.allHabits();
  const cm = habitSvc.cadenceMap();
  const hs = res.habits;
  const masteredSrc = store.getMastered(); // источник освоения: кнопка «снять отметку» у калиброванных корней

  const nodes = pack.nodes.map((n) => {
    const st = res.status.get(n.id);
    return {
      id: n.id, branch: n.branch, kind: n.kind, title: n.title, icon: n.icon, parents: n.parents, xp: n.xp, x: places.get(n.id).x, y: places.get(n.id).y,
      rec: n.rec || null, disc: n.disc || null,
      custom: false, ai: !!n.ai, path: n.pack !== pack.id ? n.pack : null, // путь — у всех узлов Путей, пометка «нейросеть» — только у AI-навыков
      status: st.status, progress: st.progress,
      src: (masteredSrc.get(n.id) || {}).source || null,
      conds: n.conds.map((c, i) => ({ type: c.type, text: c.text, unit: c.unit || null, need: st.conds[i].need, have: st.conds[i].have, met: st.conds[i].met, pending: !!st.conds[i].pending })),
    };
  });

  // «Что дальше»: до трёх доступных узлов, у которых прогресс уже идёт (при равенстве — как в файле пака)
  const next = nodes.map((n, i) => ({ n, i })).filter((e) => e.n.status === 'available' && e.n.kind !== 'root')
    .sort((a, b) => b.n.progress - a.n.progress || a.i - b.i).slice(0, NEXT_COUNT).map((e) => e.n.id);

  return {
    level: { level: res.level, into: res.into, size: res.size, xp: res.xp },
    parts: res.parts,
    branches,
    templates,
    presets,
    autoplan,
    // Навыки отдаются целиком: конструктору Пути нужны ключи, условия и родители для формы правки
    paths: paths.map((p) => ({ id: p.id, name: p.name, assumptions: p.assumptions, tasks: p.tasks, disciplines: p.disciplines.map((d) => ({ name: d.name, branch: d.branch, nodes: d.nodes.map((n) => ({ key: n.key, title: n.title, parents: n.parents, xp: n.xp, cond: n.cond, rec: n.rec || null, own: n.own === true })) })), nodes: p.disciplines.reduce((a, d) => a + d.nodes.length, 0) })),
    nodes: nodes.concat(custom.map((c) => ({ ...c, x: places.get(c.id).x, y: places.get(c.id).y }))),
    next,
    profile: onboarding.getProfile(),
    onboarding: { done: onboarding.isDone() },
    habits: hs.items.map((i) => ({
      id: i.habit.id, title: i.habit.title, unit: i.habit.unit, goal: i.habit.goal, xp: i.habit.xp, custom: !!i.habit.custom,
      step: i.habit.step ?? 1, max: i.habit.max, rec: i.habit.rec || null, disc: i.habit.disc || null,
      today: i.today, streak: i.streak, periods: i.periods, earned: i.xp, cadence: i.cadence, weekCount: i.weekCount ?? null,
      perWeek: cm[i.habit.id] ?? i.habit.perWeek ?? null,
    })),
    expert: habitSvc.getExpert(),
    penalties: regress.penalties().map((p) => ({ ...p, ...labelOf(p.ref, events, habits) })).sort((a, b) => b.ts - a.ts),
    events: events.filter((e) => e.active).map((e) => ({ id: e.id, title: e.title, node_id: e.node_id, xp: e.xp })),
  };
}

module.exports = { buildState, labelOf };
