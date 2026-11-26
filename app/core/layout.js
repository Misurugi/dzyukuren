'use strict';
// Раскладка узлов одной ветки для рисования: y — глубина (длина самого длинного пути от корней), x — позиция в уровне.
// Порядок в уровне — по среднему x родителей (меньше пересечений), при равенстве — как в файле пака. Результат детерминирован.

function layoutBranch(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depth = new Map();
  const depthOf = (n) => {
    if (depth.has(n.id)) return depth.get(n.id);
    const ps = (n.parents || []).filter((p) => byId.has(p));
    const d = ps.length ? 1 + Math.max(...ps.map((p) => depthOf(byId.get(p)))) : 0;
    depth.set(n.id, d);
    return d;
  };
  nodes.forEach(depthOf);

  const levels = [];
  nodes.forEach((n, order) => { (levels[depth.get(n.id)] ||= []).push({ n, order }); });
  const widest = Math.max(1, ...levels.map((l) => (l ? l.length : 0)));
  const pos = new Map();
  levels.forEach((lv, y) => {
    if (!lv) return;
    const bary = (e) => {
      const xs = (e.n.parents || []).filter((p) => pos.has(p)).map((p) => pos.get(p).x);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    const keyed = lv.map((e) => ({ ...e, b: bary(e) }));
    keyed.sort((a, b) => (a.b ?? a.order) - (b.b ?? b.order) || a.order - b.order);
    keyed.forEach((e, i) => pos.set(e.n.id, { x: i + (widest - keyed.length) / 2, y }));
  });
  return pos;
}

// Раскладка всего пака: ветки независимы (родителей из чужих веток нет), координаты считаются внутри ветки.
function layoutPack(pack) {
  const out = new Map();
  for (const b of pack.branches) {
    const pos = layoutBranch(pack.nodes.filter((n) => n.branch === b.id));
    pos.forEach((v, id) => out.set(id, v));
  }
  return out;
}

module.exports = { layoutBranch, layoutPack };
