'use strict';
// Экраны RPG-части: «Сегодня», «Привычки», «Древо», «Эксперт». Окно ничего не считает: всё приходит готовым из rpg:state.
// Текст пользователя и пака вставляется только через textContent (функция el из app.js).

let S = null;                 // последнее состояние
let tab = 'cal';
let treeBranch = null;        // выбранная ветка на «Древе»; null — первая
let treeSel = null;           // выбранный узел
let treeZoom = null;          // null — вписать по ширине; иначе множитель от естественного размера
const ZOOM_MIN = 0.6, ZOOM_MAX = 1.6;
let showRoots = true;        // корни («освоено до старта») на рисунке
let freshNodes = new Set();   // узлы, освоенные с прошлой загрузки: им играет анимация один раз
const num = (v) => Number(v).toLocaleString('ru-RU');
const STATUS = { mastered: 'освоено', available: 'доступно', locked: 'закрыто' };

function msg(box, r) {
  box.className = `msg${r && r.ok ? ' ok' : ''}`;
  box.textContent = r && r.message ? r.message : '';
}
const reload = () => loadRpg();

let lastStateJson = ''; // хэш состояния: тихий тик не перерисовывает вкладку и не стирает ввод (ТЗ-3, находки 18.11)

async function loadRpg() {
  const before = S ? new Map(S.nodes.map((n) => [n.id, n.status])) : null;
  const next = await window.api.rpgState();
  if (!AI) await loadAi(); // настройки нейросети нужны экранам «Пути» и «Эксперт» уже при первом показе, иначе они перерисуются под руками
  const json = JSON.stringify(next);
  const changed = json !== lastStateJson;
  lastStateJson = json;
  S = next;
  if (before) for (const n of S.nodes) if (n.status === 'mastered' && before.get(n.id) && before.get(n.id) !== 'mastered') freshNodes.add(n.id);
  renderLevel();
  // не пересоздаём вкладку: во время драга на карте (убивает дроп), когда ничего не изменилось (стирает ввод), пока человек печатает в поле
  const a = document.activeElement;
  // Фокус на чекбоксе/радио — не ввод: после change вкладку надо перерисовать даже без смены фокуса.
  const typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !(a.tagName === 'INPUT' && ['checkbox', 'radio'].includes(a.type)) && !a.closest('dialog');
  if (!window.__pvDragging && !typing && (changed || !before)) renderTab();
  window.onboardCheck();
}

function renderLevel() {
  renderWho();
  const l = S.level;
  const pct = Math.round(100 * l.into / l.size);
  $('lvl').replaceChildren(
    el('span', {}, 'Уровень ', el('b', {}, String(l.level)), ` · ${num(l.into)} / ${num(l.size)} XP`),
    el('div', { class: 'bar' }, el('i', { style: `width:${pct}%` })));
}

window.rpgFillNodes = (current) => {
  const sel = $('f-node');
  sel.replaceChildren(el('option', { value: '' }, '— без узла —'));
  if (S) {
    for (const b of S.branches.filter((x) => x.on)) {
      const g = el('optgroup', { label: b.name });
      S.nodes.filter((n) => n.branch === b.id && n.kind !== 'root').forEach((n) => g.append(el('option', { value: n.id }, n.title)));
      sel.append(g);
    }
  }
  sel.value = current || '';
  const upd = () => { $('f-xpWrap').hidden = !sel.value; };
  sel.onchange = upd;
  upd();
};

/* ---------- вкладки ---------- */
function showTab(name) {
  tab = name;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.v === name));
  for (const v of ['start', 'cal', 'today', 'hab', 'tree', 'paths', 'exp']) $(`v-${v}`).hidden = v !== name;
  renderTab();
}
document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => showTab(b.dataset.v); });

function renderTab() {
  if (!S) return;
  if (tab === 'start') renderStart();
  else if (tab === 'today') renderToday();
  else if (tab === 'hab') renderHabits();
  else if (tab === 'tree') renderTree();
  else if (tab === 'paths') renderPaths();
  else if (tab === 'exp') renderExpert();
}

const wrap = (id, ...kids) => { const w = el('div', { class: 'wrap' }, ...kids); $(id).replaceChildren(w); return w; };
const bar = (p, ok) => el('div', { class: `pbar${ok ? ' ok' : ''}` }, el('i', { style: `width:${Math.round(Math.min(1, p) * 100)}%` }));

/* ---------- привычка: строка ввода значения за сегодня ---------- */
function habitInput(h, afterSave) {
  const weekly = h.cadence && h.cadence.type === 'week';
  const note = el('div', { class: 'msg' });
  const inp = el('input', { type: 'number', min: 0, max: h.max, step: h.step || 1, placeholder: h.goal == null ? 'мин или раз' : h.unit });
  if (h.goal == null) inp.value = '';
  const save = async (value) => {
    const r = await window.api.habRecord(h.id, value);
    msg(note, r);
    if (r.ok) { window.playSound('done'); if (afterSave) afterSave(); }
  };
  const row = el('div', { class: 'rowf' });
  if (h.goal == null) row.append(el('button', { class: 'primary', own: 1, onclick: () => save(null) }, 'Сделал'));
  else {
    row.append(inp, el('button', { class: 'primary', own: 1, onclick: () => {
      if (inp.value === '') { inp.focus(); return; }
      save(Number(inp.value));
    } }, 'Записать'));
  }
  const state = h.today.met ? '✓ на сегодня засчитано' : h.today.value != null ? `сегодня записано: ${num(h.today.value)}` : '';
  row.append(el('span', { class: 'dim' }, [state, weekly ? `неделя: ${h.weekCount} из ${h.cadence.times}` : ''].filter(Boolean).join(' · ')));
  return el('div', {}, row, note);
}

/* ---------- Сегодня ---------- */
async function renderToday() {
  const today = fmt(new Date());
  const list = await window.api.occRange(today, today);
  const w = wrap('v-today', el('h2', {}, 'Сегодня'));
  const regressOn = S.expert.on && S.expert.regress;
  const live = S.penalties.filter((p) => !p.forgiven);
  if (regressOn && live.length) {
    w.append(el('div', { class: 'warnbox' }, `Штрафов регресса: ${live.length}, всего ${num(live.reduce((a, p) => a + p.xp, 0))} XP. `,
      el('a', { class: 'lnk', href: '#', onclick: (e) => { e.preventDefault(); showTab('exp'); } }, 'Открыть журнал штрафов')));
  }
  w.append(el('h3', {}, 'ПО ПЛАНУ'));
  if (!list.length) w.append(el('div', { class: 'empty' }, 'На сегодня событий нет'));
  list.forEach((o) => w.append(occCard(o)));

  w.append(el('h3', {}, 'ПРИВЫЧКИ'));
  S.habits.forEach((h) => {
    const goal = h.goal == null ? 'достаточно отметки' : `цель ${num(h.goal)} ${h.unit}`;
    w.append(el('div', { class: 'card' },
      el('div', { class: 'ttl' }, el('b', {}, h.title), el('span', { class: 'dim' }, goal), el('span', { class: 'chip2' }, `серия ${h.streak}${h.cadence.type === 'week' ? ' нед.' : ' дн.'}`)),
      habitInput(h, reload)));
  });

  // выборка одна — в view.js (S.next, до 5 с тай-брейком по порядку пака)
  const next = S.next.map((id) => S.nodes.find((n) => n.id === id)).filter(Boolean);
  w.append(el('h3', {}, 'БЛИЖАЙШИЕ ЦЕЛИ'));
  if (!next.length) w.append(el('div', { class: 'empty' }, 'Доступных узлов пока нет. Отметь на «Древе», что уже освоено.'));
  next.forEach((n) => w.append(el('div', { class: 'card' },
    el('div', { class: 'ttl' }, el('b', {}, n.title), el('span', { class: 'chip2 available' }, `+${n.xp} XP`), el('span', { class: 'dim' }, `${Math.round(n.progress * 100)}%`)),
    bar(n.progress), el('a', { class: 'lnk', href: '#', onclick: (e) => { e.preventDefault(); treeBranch = n.branch; showTab('tree'); } }, 'Открыть в древе'))));
}

/* ---------- Привычки ---------- */
function renderHabits() {
  const w = wrap('v-hab', el('h2', {}, 'Привычки'),
    el('p', { class: 'dim' }, 'Цель достигнута — фиксированный XP за день; каждые 7 дней подряд ещё бонус. Пропуск штрафа не даёт (штрафы — только в экспертном режиме).'));
  S.habits.forEach((h) => {
    const card = el('div', { class: 'card' },
      el('div', { class: 'ttl' }, el('b', {}, h.title),
        el('span', { class: 'dim' }, h.goal == null ? 'достаточно отметки' : `цель ${num(h.goal)} ${h.unit} · +${h.xp} XP`),
        el('span', { class: 'chip2' }, `серия ${h.streak}${h.cadence.type === 'week' ? ' нед.' : ' дн.'}`),
        el('span', { class: 'chip2' }, `заработано ${num(h.earned)} XP`)),
      habitInput(h, reload));
    if (h.cadence.type === 'week') card.append(el('div', { class: 'dim' }, `Цель недели: ${h.cadence.times} раз(а) в неделю — включено в экспертном режиме`));
    if (h.rec && h.rec.length) card.append(el('details', { class: 'rec' }, el('summary', {}, 'Рекомендации'), el('ul', {}, ...h.rec.map((r) => el('li', {}, r))), el('div', {}, h.disc || '')));
    if (h.custom) card.append(el('div', { class: 'rowf' }, el('button', { class: 'ghost', own: 1, onclick: async () => {
      if (!confirm(`Удалить привычку «${h.title}»? История записей останется в журнале.`)) return;
      await window.api.habRemove(h.id); await reload();
    } }, 'Удалить привычку')));
    w.append(card);
  });
  w.append(el('div', { class: 'dim' }, 'Свои привычки (например, «Плавание») и цели «N раз в неделю» заводятся на вкладке «Эксперт».'));
}

/* ---------- Древо ---------- */
// Предложение дерева (REQ-3.4): в календарь попадает только по нажатию. Если событие уже есть, дубль не предлагаем.
function plannerFor(n) {
  const planned = S.events.filter((e) => e.node_id === n.id);
  if (planned.length) return el('div', { class: 'dim planned' }, `В календаре уже есть: ${planned.map((e) => e.title).join(', ')}`);
  const date = el('input', { type: 'date', value: fmt(new Date()) });
  const time = el('input', { type: 'time', value: '19:00' });
  const note = el('div', { class: 'msg' });
  return el('div', { class: 'planner' },
    el('div', { class: 'dim' }, 'Запланировать это в календаре (за выполнение дадут XP квеста):'),
    el('div', { class: 'rowf' }, date, time, el('button', { class: 'primary planbtn', own: 1, onclick: async () => {
      try {
        await window.api.saveEvent({ title: n.title, start_date: date.value, time: time.value, node_id: n.id });
        window.playSound('event_saved');
        await load();
        await reload();
      } catch (err) { note.className = 'msg'; note.textContent = String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
    } }, 'В календарь')), note);
}

function customCard(n, titleOf) {
  const note = el('div', { class: 'msg' });
  return el('div', { class: 'card', id: `node-${n.id}` },
    el('div', { class: 'ttl' }, el('span', {}, n.icon), el('b', {}, n.title), el('span', { class: 'chip2 mastered' }, 'освоено до старта'), el('span', { class: 'chip2' }, 'своё')),
    el('div', { class: 'dim' }, 'Запись в ветке: опыта не даёт и дерево не открывает.'),
    el('div', { class: 'rowf' }, el('button', { own: 1, onclick: async () => {
      const r = await window.api.achRemove(n.id.replace('user.', '')); msg(note, r);
      if (r.ok) { treeSel = null; await reload(); }
    } }, 'Удалить запись')),
    note);
}

function nodeCard(n, titleOf) {
  if (n.custom) return customCard(n, titleOf);
  const card = el('div', { class: `card${n.status === 'locked' ? ' dis' : ''}`, id: `node-${n.id}` });
  card.append(el('div', { class: 'ttl' }, el('span', {}, n.icon), el('b', {}, n.title), el('span', { class: `chip2 ${n.status}` }, STATUS[n.status]),
    n.xp ? el('span', { class: 'dim' }, `награда ${n.xp} XP`) : ''));
  card.append(bar(n.status === 'mastered' ? 1 : n.progress, n.status === 'mastered'));
  if (n.path) card.append(el('div', { class: 'aitag' }, n.ai
    ? `Узел из Пути «${(S.paths.find((p) => p.id === n.path) || {}).name || 'нейросети'}»: предложен нейросетью, сверь со специалистом.`
    : `Навык из Пути «${(S.paths.find((p) => p.id === n.path) || {}).name || '' }»: собран тобой.`));
  card.append(el('ul', { class: 'conds' }, ...n.conds.map((c) => {
    const have = c.type === 'once' ? '' : ` — ${num(Math.round(c.have * 10) / 10)} / ${num(c.need)}`;
    return el('li', { class: c.met || n.status === 'mastered' ? 'ok' : c.pending ? 'pending' : '' }, c.text + have + (c.pending ? ' (появится в одной из следующих версий)' : ''));
  })));
  if (n.status === 'locked') {
    const open = n.parents.filter((p) => S.nodes.find((x) => x.id === p).status !== 'mastered');
    card.append(el('div', { class: 'dim' }, `Сначала освой: ${open.map(titleOf).join(', ')}`));
  }
  // корень, отмеченный калибровкой: отметку можно снять (предки и потомки остаются как есть)
  if (n.kind === 'root' && n.src === 'calibration') {
    const note = el('div', { class: 'msg' });
    card.append(el('div', { class: 'rowf' }, el('button', { own: 1, title: 'Снимет отметку только с этого узла', onclick: async () => {
      const r = await window.api.rpgUncalibrate(n.id); msg(note, r); if (r.ok) await reload();
    } }, 'Снять отметку')), note);
  }
  if (n.status === 'available') {
    const note = el('div', { class: 'msg' });
    const needsNumber = n.conds.some((c) => (c.type === 'record' || c.type === 'sum') && !c.met);
    const needsMark = n.conds.some((c) => c.type === 'once' && !c.met);
    const inp = el('input', { type: 'number', min: 0, step: 'any', placeholder: 'число за подход / сегодня' });
    const row = el('div', { class: 'rowf' });
    if (needsNumber) row.append(inp, el('button', { class: 'primary', own: 1, onclick: async () => {
      if (inp.value === '') { inp.focus(); return; }
      const r = await window.api.rpgMark(n.id, Number(inp.value)); msg(note, r); if (r.ok) { window.playSound('done'); await reload(); }
    } }, 'Записать'));
    if (needsMark) row.append(el('button', { class: 'primary', own: 1, onclick: async () => {
      const r = await window.api.rpgMark(n.id, null); msg(note, r); if (r.ok) { window.playSound('done'); await reload(); }
    } }, 'Отметить выполненным'));
    if (n.conds.some((c) => c.type === 'streak' || c.type === 'habit_streak')) row.append(el('span', { class: 'dim' }, 'Серия копится из ежедневных записей (событий или отметок).'));
    card.append(row, note);
    card.append(plannerFor(n));
  }
  if (n.rec && n.rec.length) card.append(el('details', { class: 'rec' }, el('summary', {}, 'Рекомендации'), el('ul', {}, ...n.rec.map((r) => el('li', {}, r))), el('div', {}, n.disc || '')));
  return card;
}

function renderTree() {
  const w = wrap('v-tree', el('h2', {}, 'Древо умений'));
  const titleOf = (id) => S.nodes.find((x) => x.id === id).title;
  const roots = S.nodes.filter((n) => n.kind === 'root');

  const calib = el('details', { class: 'card' }, el('summary', {}, `Калибровка: что уже освоено до старта (${roots.filter((r) => r.status === 'mastered').length} из ${roots.length})`));
  const picked = new Set();
  const cnote = el('div', { class: 'msg' });
  const list = el('div', {});
  for (const b of S.branches) {
    const rs = roots.filter((r) => r.branch === b.id);
    if (!rs.length) continue;
    list.append(el('h3', {}, b.name.toUpperCase()));
    rs.forEach((r) => {
      const done = r.status === 'mastered';
      const cb = el('input', { type: 'checkbox', checked: done, disabled: done });
      cb.onchange = () => (cb.checked ? picked.add(r.id) : picked.delete(r.id));
      list.append(el('label', { class: 'inl' }, cb, ` ${r.title} `, done ? el('span', { class: 'dim' }, '(освоено)') : ''), el('br'));
    });
  }
  calib.append(el('p', { class: 'dim' }, 'Запиши своё освоенное до старта ниже. Если идёшь путём айкидо и иайдо, включи готовый шаблон и отметь свои пояса: старшие ступени тянут за собой младшие (3 дан — это и 1, и 2 дан). Освоенное не даёт XP.'), templatesPanel(reload), list, presetsPanel(reload), achievementsPanel(reload),
    el('div', { class: 'rowf' }, el('button', { class: 'primary', own: 1, onclick: async () => {
      if (!picked.size) { cnote.textContent = 'Отметь хотя бы один пункт.'; return; }
      const r = await window.api.rpgCalibrate([...picked]); msg(cnote, r); if (r.ok) await reload();
    } }, 'Применить калибровку')), cnote);
  w.append(calib);

  if (S.next.length) {
    w.append(el('div', { class: 'nextbox' }, el('b', {}, 'Что дальше: '), ...S.next.slice(0, 3).map((id) => {
      const n = S.nodes.find((x) => x.id === id);
      return el('button', { class: 'nextbtn', onclick: () => { treeBranch = n.branch; treeSel = id; renderTree(); } },
        `${n.title}${n.progress > 0 ? ` · ${Math.round(n.progress * 100)}%` : ''}`);
    })));
  }

  const shown = S.branches.filter((b) => b.on);
  const active = treeBranch && shown.some((b) => b.id === treeBranch) ? treeBranch : shown[0].id;
  const filter = el('div', { class: 'filter' });
  shown.forEach((b) => {
    const mine = S.nodes.filter((n) => n.branch === b.id && n.kind !== 'root');
    filter.append(el('button', { class: b.id === active ? 'on' : '', onclick: () => { treeBranch = b.id; renderTree(); } },
      `${b.name} ${mine.filter((n) => n.status === 'mastered').length}/${mine.length}`));
  });
  w.append(filter);
  const br = S.branches.find((b) => b.id === active);
  w.append(el('p', { class: 'dim' }, br.sub || ''));
  const fresh = freshNodes; freshNodes = new Set();
  const mine = S.nodes.filter((n) => n.branch === active);
  const hasRoots = mine.some((n) => n.kind === 'root');
  if (hasRoots) {
    w.append(el('button', { class: 'rootsbtn', onclick: () => { showRoots = !showRoots; renderTree(); } },
      `Корни ${showRoots ? '▴ скрыть' : '▾ показать'} · освоено до старта`));
  }
  const detail = el('div', { class: 'treedetail' });
  const pick = (id) => { treeSel = id; renderTree(); };
  const zoom = (d) => { treeZoom = d === null ? null : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(((treeZoom || 1) + d) * 10) / 10)); renderTree(); };
  w.append(el('div', { class: 'treetools' },
    el('span', { class: 'dim' }, 'Масштаб'),
    el('button', { class: 'zoomout', title: 'Уменьшить', disabled: treeZoom !== null && treeZoom <= ZOOM_MIN, onclick: () => zoom(-0.2) }, '−'),
    el('button', { class: 'zoomfit', title: 'Вписать в окно', disabled: treeZoom === null, onclick: () => zoom(null) }, treeZoom === null ? 'По ширине' : `${Math.round(treeZoom * 100)}% · вписать`),
    el('button', { class: 'zoomin', title: 'Увеличить', disabled: treeZoom !== null && treeZoom >= ZOOM_MAX, onclick: () => zoom(0.2) }, '+')));
  if (!mine.length) {
    w.append(el('p', { class: 'empty' }, 'В этой ветке пока пусто. Запиши своё освоенное в «Калибровке» выше или включи готовый шаблон: он добавит узлы в ветку.'));
    return;
  }
  w.append(el('div', { class: 'treebox' }, drawTree(br, mine.filter((n) => showRoots || n.kind !== 'root'), fresh, pick)), detail);
  const sel = mine.find((n) => n.id === treeSel);
  if (sel) detail.append(nodeCard(sel, titleOf));
  else detail.append(el('div', { class: 'dim' }, 'Выбери узел, чтобы увидеть условия и отметить прогресс.'));
}

/* ---------- SVG-древо ---------- */
const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  for (const k of kids) n.append(k);
  return n;
};
const TREE = { colW: 170, rowH: 118, ox: 95, oy: 70, minW: 560 };
const NODE_CLASS = { mastered: 'done', available: 'avail', locked: 'lock' };
const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

function drawTree(branch, nodes, fresh, pick) {
  const { colW, rowH, ox, oy } = TREE;
  const minY = Math.min(...nodes.map((n) => n.y));
  const px = (n) => ox + n.x * colW, py = (n) => oy + (n.y - minY) * rowH;
  const width = Math.max(TREE.minW, ox * 2 + Math.max(...nodes.map((n) => n.x)) * colW);
  const height = oy + (Math.max(...nodes.map((n) => n.y)) - minY) * rowH + 90;
  const svg = sv('svg', { viewBox: `0 0 ${width} ${height}`, class: 'tree', role: 'img', 'aria-label': `Дерево умений: ${branch.name}` });
  svg.style.setProperty('--c', branch.color);
  if (treeZoom === null) svg.style.maxWidth = `${width}px`;
  else { svg.style.width = `${Math.round(width * treeZoom)}px`; svg.style.maxWidth = 'none'; }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const placed = nodes.map((n) => ({ id: n.id, x: px(n), y: py(n) }));
  const placedById = new Map(placed.map((n) => [n.id, n]));

  for (const n of nodes) {
    for (const pid of n.parents) {
      const p = byId.get(pid);
      if (!p) continue;
      const cls = p.status === 'mastered' && n.status === 'mastered' ? 'done' : n.status !== 'locked' ? 'on' : '';
      const points = TreeEdges.route(placedById.get(pid), placedById.get(n.id), placed, { colW, rowH });
      const line = sv('path', { class: `edge ${cls}${fresh.has(n.id) ? ' draw' : ''}`, d: TreeEdges.path(points) });
      if (fresh.has(n.id)) line.setAttribute('pathLength', '1');
      svg.append(line);
    }
  }
  for (const n of nodes) {
    const g = sv('g', {
      class: `node ${NODE_CLASS[n.status]}${n.kind === 'root' ? ' root' : ''}${n.id === treeSel ? ' sel' : ''}${fresh.has(n.id) ? ' fresh' : ''}`,
      transform: `translate(${px(n)},${py(n)})`, 'data-id': n.id, tabindex: 0, role: 'button',
    });
    const title = sv('title'); title.textContent = `${n.title} — ${STATUS[n.status]}`;
    const icon = sv('text', { class: 'ico', y: 6 }); icon.textContent = n.icon;
    const label = sv('text', { class: 'l', y: 52 }); label.textContent = clip(n.title, 24);
    g.append(title, sv('path', { class: 'shape', d: 'M0 -32 L32 0 L0 32 L-32 0 Z' }), icon, label);
    g.addEventListener('click', () => pick(n.id));
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(n.id); } });
    svg.append(g);
    if (fresh.has(n.id)) svg.append(sv('circle', { class: 'ring', cx: px(n), cy: py(n), r: 30 }));
  }
  return svg;
}

/* ---------- Эксперт ---------- */
function renderExpert() {
  const x = S.expert;
  const w = wrap('v-exp', el('h2', {}, 'Экспертный режим'),
    el('p', { class: 'dim' }, 'Обычно в «Дзюкурэн» нет штрафов: пропуск ничего не отнимает. Здесь можно включить строгость: невыполненное запланированное снижает опыт, а часть дел отмечается не каждый день, а «N раз в неделю».'));
  const enote = el('div', { class: 'msg' });
  const set = async (patch) => { const r = await window.api.expSet(patch); msg(enote, r); await reload(); };

  w.append(el('div', { class: 'card' }, el('label', { class: 'inl' },
    el('input', { type: 'checkbox', checked: x.on, onchange: (e) => set({ on: e.target.checked }) }), el('b', {}, ' Включить экспертный режим')), enote));

  const body = el('div', { class: x.on ? '' : 'off' });

  /* Регресс */
  const pct = el('input', { type: 'range', min: 10, max: 100, step: 10, value: String(x.penaltyPct) });
  const cap = el('input', { type: 'range', min: 10, max: 50, step: 5, value: String(x.capPct) });
  const pv = el('b', {}, String(x.penaltyPct)), cv = el('b', {}, String(x.capPct));
  pct.oninput = () => { pv.textContent = pct.value; }; pct.onchange = () => set({ penaltyPct: Number(pct.value) });
  cap.oninput = () => { cv.textContent = cap.value; }; cap.onchange = () => set({ capPct: Number(cap.value) });
  const grace = el('select', { onchange: (e) => set({ graceDays: Number(e.target.value) }) }, ...[0, 1, 2, 3].map((n) => el('option', { value: String(n) }, String(n))));
  grace.value = String(x.graceDays);
  const v1 = el('input', { type: 'date', value: x.vacation.from || '' }), v2 = el('input', { type: 'date', value: x.vacation.to || '' });
  const vac = el('input', { type: 'checkbox', checked: x.vacation.on });
  const saveVac = () => set({ vacation: { on: vac.checked, from: v1.value || null, to: v2.value || null } });
  vac.onchange = saveVac; v1.onchange = saveVac; v2.onchange = saveVac;
  const reg = el('div', { class: 'card' }, el('h3', {}, 'РЕГРЕСС: НЕВЫПОЛНЕННОЕ СНИЖАЕТ ОПЫТ'),
    el('label', { class: 'inl' }, el('input', { type: 'checkbox', checked: x.regress, onchange: (e) => set({ regress: e.target.checked }) }), ' Включить регресс (считается со дня включения, прошлое не штрафуется)'),
    el('div', { class: 'rowf' }, el('span', {}, 'Штраф: ', pv, '% от опыта за выполнение'), pct),
    el('div', { class: 'rowf' }, el('span', {}, 'Льгота на отметку: '), grace, el('span', {}, 'дн.')),
    el('div', { class: 'rowf' }, el('span', {}, 'Потолок потерь за день: ', cv, '% от опыта за предыдущие 7 дней'), cap),
    el('div', { class: 'rowf' }, el('label', { class: 'inl' }, vac, ' Пауза «Отпуск / болезнь»: с'), v1, el('span', {}, 'по'), v2),
    el('div', { class: 'hint dim' }, 'Не отнимается: освоенные узлы остаются, итоговый опыт не падает ниже наград освоенных узлов. «Отложено» не считается невыполненным. Опоздал с отметкой в пределах льготы, и штрафа нет. Штрафуются события, привязанные к узлу, привычки, которыми уже пользуешься, и недельные цели.'));
  const live = S.penalties.filter((p) => !p.forgiven);
  reg.append(el('h3', {}, `ЖУРНАЛ ШТРАФОВ · всего ${num(live.reduce((a, p) => a + p.xp, 0))} XP`));
  if (!S.penalties.length) reg.append(el('div', { class: 'empty' }, x.regress ? 'Штрафов нет.' : 'Регресс выключен.'));
  S.penalties.forEach((p) => {
    const nt = el('span', { class: 'msg' });
    reg.append(el('div', { class: `pen${p.forgiven ? ' fg' : ''}` },
      el('span', { class: 'dim' }, p.day || 'неделя'), el('span', { class: 'n' }, `${p.title} · ${p.what}`), el('span', { class: 'x' }, `${p.xp} XP`),
      el('button', { own: 1, onclick: async () => { const r = p.forgiven ? await window.api.regUnforgive(p.ref) : await window.api.regForgive(p.ref); msg(nt, r); await reload(); } }, p.forgiven ? 'Вернуть' : 'Простить'), nt));
  });
  body.append(reg);

  /* Недельные цели */
  const wk = el('div', { class: 'card' }, el('h3', {}, 'НЕДЕЛЬНЫЕ ЦЕЛИ: «N РАЗ В НЕДЕЛЮ»'),
    el('label', { class: 'inl' }, el('input', { type: 'checkbox', checked: x.weekly, onchange: (e) => set({ weekly: e.target.checked }) }), ' Включить недельные цели'),
    el('p', { class: 'dim' }, 'Неделя идёт с понедельника по воскресенье, отмечать можно в любой день. Засчитываются разные дни, когда цель привычки достигнута. Бонус +50 XP за 4 недели подряд.'));
  S.habits.forEach((h) => {
    const sel = el('select', { disabled: !x.weekly, onchange: async (e) => { const r = await window.api.habCadence(h.id, Number(e.target.value)); msg(hn, r); await reload(); } },
      el('option', { value: '0' }, 'каждый день'), ...[1, 2, 3, 4, 5, 6].map((n) => el('option', { value: String(n) }, `${n} раз в неделю`)));
    sel.value = String(h.perWeek || 0);
    const hn = el('span', { class: 'msg' });
    const dots = h.cadence.type === 'week' ? `на этой неделе ${h.weekCount} из ${h.cadence.times}` : `серия ${h.streak} дн.`;
    wk.append(el('div', { class: 'rowf' }, el('span', { class: 'n' }, h.title), sel, el('span', { class: 'dim' }, dots), hn));
  });
  const nn = el('input', { type: 'text', maxLength: 60, placeholder: 'Своя цель: например, плавание' });
  nn.setAttribute('list', 'wk-sug'); // свойство list у input только для чтения
  const sug = el('datalist', { id: 'wk-sug' }, ...['Плавание', 'Бег', 'Йога', 'Чтение', 'Силовая', 'Стрельба из лука', 'Гитара'].map((v) => el('option', { value: v })));
  const np = el('select', {}, ...[1, 2, 3, 4, 5, 6].map((n) => el('option', { value: String(n) }, `${n} раз в неделю`)));
  np.value = '3';
  const an = el('span', { class: 'msg' });
  wk.append(el('div', { class: 'rowf' }, nn, sug, np, el('button', { class: 'primary', own: 1, onclick: async () => {
    const r = await window.api.habAdd({ title: nn.value, unit: 'раз', goal: null, perWeek: Number(np.value) });
    msg(an, r); if (r.ok) { nn.value = ''; await reload(); }
  } }, 'Добавить цель'), an),
  el('div', { class: 'hint dim' }, 'Своя цель — привычка с отметкой «сделал». Удалить её можно на вкладке «Привычки». Пока недельные цели выключены, такая привычка считается ежедневной.'));
  body.append(wk);
  body.append(aiPanel());
  w.append(body);
}

// Запуск (onChanged + первая загрузка) — в конце onboard.js: он грузится последним, и renderWho/onboardCheck к этому моменту определены.
