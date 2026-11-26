'use strict';
// Миникарта Пути (решение Athos 18.11.2026, прототип prototype/path_map.html): ветка Древа фоном,
// навыки Пути — золотые ромбы отдельным блоком правее. Драг навыка на навык — связь «после»
// (только внутри дисциплины, без кругов), драг на дисциплину списка — перенос (ветка меняется сама),
// клик по стрелке — снять связь, клик по навыку без драга — форма правки. Все изменения — через IPC ядра,
// которое повторно проверяет всё само; клиентские проверки — для мгновенной подсветки.

const MAP = { colW: 220, rowH: 155, ox: 80, oy: 90 };
const mapUi = { branch: {} }; // активная ветка карты по id Пути

function pathMap(p, note, ctx) {
  const branches = S.branches.filter((b) => b.on);
  const counts = new Map();
  p.disciplines.forEach((d) => counts.set(d.branch, (counts.get(d.branch) || 0) + d.nodes.length));
  if (!branches.some((b) => b.id === mapUi.branch[p.id])) {
    const withSkills = p.disciplines.find((d) => d.nodes.length) || p.disciplines[0];
    mapUi.branch[p.id] = withSkills ? withSkills.branch : branches[0].id;
  }
  const active = mapUi.branch[p.id];

  const tabs = el('div', { class: 'maptabs' }, ...branches.map((b) =>
    el('button', { class: b.id === active ? 'on' : '', own: 1, onclick: () => { mapUi.branch[p.id] = b.id; ctx.rerender(); } },
      `${b.name}${counts.get(b.id) ? ` · ${counts.get(b.id)}` : ''}`)));

  const svg = sv('svg', { class: 'pvmap', role: 'img', 'aria-label': `Карта навыков Пути «${p.name}»` });
  const card = el('div', { class: 'mapcard' }, tabs, el('div', { class: 'mapbox' }, svg));

  // фон — узлы ветки, кроме навыков этого Пути (чужие Пути и свои достижения — тоже фон)
  const tree = S.nodes.filter((n) => n.branch === active && !n.id.startsWith(`${p.id}.`));
  const items = [];
  p.disciplines.forEach((d, di) => { if (d.branch === active) d.nodes.forEach((s) => items.push({ d, di, s })); });

  const byId = new Map(items.map((x) => [x.s.key, x]));
  const depth = (x, guard = 0) => {
    if (guard > 40) return 0;
    const ps = x.s.parents.map((k) => byId.get(k)).filter(Boolean);
    return ps.length ? 1 + Math.max(...ps.map((z) => depth(z, guard + 1))) : 0;
  };
  const cols = new Map();
  for (const x of items) {
    const c = depth(x);
    const row = cols.get(c) || 0;
    cols.set(c, row + 1);
    x.px = c; x.py = row - cols.get(c) / 2;
  }

  const treeMaxX = tree.length ? Math.max(...tree.map((n) => n.x)) : -0.2;
  const pathX0 = treeMaxX + 1.2;
  const minY = Math.min(0, ...tree.map((n) => n.y), ...items.map((x) => x.py));
  const maxY = Math.max(0, ...tree.map((n) => n.y), ...items.map((x) => x.py));
  const px = (x) => MAP.ox + x * MAP.colW;
  const py = (y) => MAP.oy + (y - minY) * MAP.rowH;
  const width = Math.max(640, px(pathX0) + (items.length ? Math.max(...items.map((x) => x.px)) * MAP.colW + 200 : 160));
  const height = Math.max(260, MAP.oy + (maxY - minY) * MAP.rowH + 90);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.width = `${width}px`;
  const posOf = (x) => ({ x: px(pathX0 + x.px), y: py(x.py) });

  // фон Древа
  const treeById = new Map(tree.map((n) => [n.id, n]));
  for (const n of tree) {
    for (const pid of n.parents) {
      const q = treeById.get(pid);
      if (q) svg.append(sv('line', { class: 'tedge', x1: px(q.x), y1: py(q.y), x2: px(n.x), y2: py(n.y) }));
    }
  }
  for (const n of tree) {
    const g = sv('g', { class: `tnode ${n.status}`, transform: `translate(${px(n.x)},${py(n.y)})` });
    const t = sv('title'); t.textContent = `${n.title} — узел Древа (фон)`;
    const ico = sv('text', { class: 'ico', y: 5 }); ico.textContent = n.icon || '◆';
    const lab = sv('text', { y: 44 }); lab.textContent = n.title.length > 20 ? `${n.title.slice(0, 19)}…` : n.title;
    g.append(t, sv('path', { class: 'shape', d: 'M0 -24 L24 0 L0 24 L-24 0 Z' }), ico, lab);
    svg.append(g);
  }
  const cap = sv('text', { x: px(pathX0), y: 30, class: 'mapcap' });
  cap.textContent = items.length ? `Навыки Пути «${p.name}» в ветке «${(S.branches.find((b) => b.id === active) || {}).name || active}»` : 'В этой ветке у Пути пока нет навыков';
  svg.append(cap);

  // связи навыков: клик по стрелке снимает её
  for (const x of items) {
    for (const k of x.s.parents) {
      const q = byId.get(k);
      if (!q) continue;
      const a = posOf(q), b = posOf(x);
      const line = sv('line', { class: 'pvedge', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      const t = sv('title'); t.textContent = `«${q.s.title}» → «${x.s.title}». Клик — убрать связь`;
      line.append(t);
      line.addEventListener('click', async () => {
        const r = await window.api.pathNodeEdit(p.id, x.di, x.s.key, { parents: x.s.parents.filter((kk) => kk !== k) });
        if (!r.ok) { msg(note, r); window.playSound('error'); return; }
        await ctx.after();
      });
      svg.append(line);
    }
  }

  // навыки Пути
  for (const x of items) {
    const pt = posOf(x);
    const g = sv('g', { class: 'pvskill', transform: `translate(${pt.x},${pt.y})`, 'data-id': x.s.key });
    const t = sv('title'); t.textContent = `${x.s.title} · ${x.d.name} · ${x.s.xp} XP. Тяни, чтобы связать или перенести; клик — правка`;
    const ico = sv('text', { class: 'ico', y: 6 }); ico.textContent = '◆';
    const lab = sv('text', { y: 48 }); lab.textContent = x.s.title.length > 20 ? `${x.s.title.slice(0, 19)}…` : x.s.title;
    g.append(t, sv('path', { class: 'shape', d: 'M0 -30 L30 0 L0 30 L-30 0 Z' }), ico, lab);
    g.addEventListener('pointerdown', (e) => mapDragFrom(e, svg, p, x, note, ctx, g));
    svg.append(g);
  }

  // держим блок навыков в видимой области; скролл ставится после вставки в DOM — на отсоединённом элементе он молча теряется
  if (items.length) requestAnimationFrame(() => { const b = card.querySelector('.mapbox'); if (b && b.isConnected) b.scrollLeft = Math.max(0, px(pathX0) - 120); });
  return card;
}

// Общий драг: из ромба на карте и из строки списка (srcEl — источник для подсветки).
function mapDragFrom(e, svg, p, x, note, ctx, srcEl) {
  if (e.button !== 0) return;
  e.preventDefault();
  window.__pvDragging = true; // пока идёт драг, тик (data-changed, 30 с) не перерисовывает вкладку — иначе дроп теряется
  const items = [];
  p.disciplines.forEach((d, di) => { if (d.branch === mapUi.branch[p.id]) d.nodes.forEach((s) => items.push({ d, di, s })); });
  const byId = new Map(items.map((z) => [z.s.key, z]));
  const pt = (ev) => {
    const r = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    return { x: (ev.clientX - r.left) * (vb.width / r.width), y: (ev.clientY - r.top) * (vb.height / r.height) };
  };
  const from = pt(e);
  const start = { x: e.clientX, y: e.clientY };
  const line = sv('line', { class: 'dragline', x1: from.x, y1: from.y, x2: from.x, y2: from.y });
  const ghost = sv('g', { class: 'dragghost' }); // не «ghost»: это класс кнопок-призраков всего приложения (прецедент .off)
  ghost.append(sv('path', { class: 'shape', d: 'M0 -30 L30 0 L0 30 L-30 0 Z' }));
  ghost.setAttribute('transform', `translate(${from.x},${from.y})`);
  if (srcEl) srcEl.classList.add('dragging');
  svg.append(line, ghost);

  const discSel = `.ptedit[data-path="${p.id}"] .disc`;
  const targetAt = (cx, cy) => {
    for (const g of svg.querySelectorAll('g.pvskill')) {
      const r = g.getBoundingClientRect();
      if (cx >= r.left - 6 && cx <= r.right + 6 && cy >= r.top - 6 && cy <= r.bottom + 6) return { kind: 'skill', key: g.getAttribute('data-id') };
    }
    for (const c of document.querySelectorAll(discSel)) {
      const r = c.getBoundingClientRect();
      if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return { kind: 'disc', di: Number(c.getAttribute('data-disc')) };
    }
    return null;
  };
  // круг получится, если цель уже зависит от перетаскиваемого
  const wouldCycle = (draggedKey, targetKey) => {
    const seen = new Set();
    const walk = (id) => {
      if (id === draggedKey) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      const z = byId.get(id);
      return z ? z.s.parents.some(walk) : false;
    };
    return walk(targetKey);
  };
  const mark = (t) => {
    svg.querySelectorAll('g.pvskill').forEach((g) => g.classList.remove('dropok', 'dropno'));
    document.querySelectorAll(discSel).forEach((c) => c.classList.remove('droptarget'));
    if (!t) return;
    if (t.kind === 'disc') {
      if (t.di !== x.di) document.querySelector(`${discSel}[data-disc="${t.di}"]`)?.classList.add('droptarget');
      return;
    }
    if (t.key === x.s.key) return;
    const other = byId.get(t.key);
    const g = svg.querySelector(`g.pvskill[data-id="${t.key}"]`);
    if (g) g.classList.add(other && other.di === x.di && !wouldCycle(x.s.key, t.key) ? 'dropok' : 'dropno');
  };
  const cleanup = () => {
    window.__pvDragging = false;
    line.remove(); ghost.remove();
    if (srcEl) srcEl.classList.remove('dragging');
    svg.querySelectorAll('g.pvskill').forEach((g) => g.classList.remove('dropok', 'dropno'));
    document.querySelectorAll(discSel).forEach((c) => c.classList.remove('droptarget'));
  };
  const move = (ev) => {
    const q = pt(ev);
    line.setAttribute('x2', q.x); line.setAttribute('y2', q.y);
    ghost.setAttribute('transform', `translate(${q.x},${q.y})`);
    mark(targetAt(ev.clientX, ev.clientY));
  };
  const up = async (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    const t = targetAt(ev.clientX, ev.clientY);
    const dist = Math.hypot(ev.clientX - start.x, ev.clientY - start.y);
    cleanup();
    // клик без драга по самому навыку — форма правки
    if (dist < 6 && (!t || (t.kind === 'skill' && t.key === x.s.key))) {
      ui.form = { pathId: p.id, discIdx: x.di, key: x.s.key };
      ctx.rerender();
      return;
    }
    if (!t) return;
    if (t.kind === 'disc') {
      if (t.di === x.di) return;
      const r = await window.api.pathNodeMove(p.id, x.di, x.s.key, t.di);
      if (!r.ok) { msg(note, r); window.playSound('error'); return; }
      mapUi.branch[p.id] = p.disciplines[t.di].branch;
      window.playSound('event_saved');
      await ctx.after();
      return;
    }
    if (t.key === x.s.key) return;
    const other = byId.get(t.key);
    if (!other) return;
    if (other.di !== x.di) { msg(note, { ok: false, message: 'Связи — только между навыками одной дисциплины. Перенеси навык драгом, потом свяжи.' }); window.playSound('error'); return; }
    if (x.s.parents.includes(t.key)) { msg(note, { ok: false, message: 'Такая связь уже есть' }); window.playSound('error'); return; }
    if (wouldCycle(x.s.key, t.key)) { msg(note, { ok: false, message: 'Нельзя: получится круг. Связь не добавлена.' }); window.playSound('error'); return; }
    const r = await window.api.pathNodeEdit(p.id, x.di, x.s.key, { parents: x.s.parents.concat(t.key) });
    if (!r.ok) { msg(note, r); window.playSound('error'); return; }
    window.playSound('event_saved');
    await ctx.after();
  };
  const cancel = () => { // обрыв драга (Esc, потеря фокуса): просто прибраться, дропа нет
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    cleanup();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}
