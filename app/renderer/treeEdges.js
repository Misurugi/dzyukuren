'use strict';
// Геометрия связей SVG-дерева. Прямая связь сохраняется, если не задевает чужие узлы;
// иначе уходит в вертикальный канал между колонками, а горизонтальные участки идут между рядами.
(function (root) {
  const point = (x, y) => ({ x, y });

  function segmentHitsNode(a, b, n, radius = 32) {
    const half = radius + 6;
    const dx = b.x - a.x, dy = b.y - a.y;
    let lo = 0, hi = 1;
    for (const [p, q] of [[-dx, a.x - n.x + half], [dx, n.x + half - a.x], [-dy, a.y - n.y + half], [dy, n.y + half - a.y]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) { if (t > hi) return false; if (t > lo) lo = t; }
      else { if (t < lo) return false; if (t < hi) hi = t; }
    }
    return true;
  }

  function route(from, to, nodes, { colW = 170, rowH = 118, radius = 32 } = {}) {
    const obstacles = nodes.filter((n) => n.id !== from.id && n.id !== to.id);
    if (!obstacles.some((n) => segmentHitsNode(from, to, n, radius))) return [point(from.x, from.y), point(to.x, to.y)];

    const columns = [...new Set(nodes.map((n) => n.x))].sort((a, b) => a - b);
    const channels = [columns[0] - colW / 2];
    for (let i = 1; i < columns.length; i++) channels.push((columns[i - 1] + columns[i]) / 2);
    channels.push(columns[columns.length - 1] + colW / 2);
    let channel = channels[0], best = Infinity;
    for (const x of channels) {
      const cost = Math.abs(from.x - x) + Math.abs(to.x - x);
      if (cost < best) { best = cost; channel = x; }
    }

    // Подпись узла занимает низ ромба; горизонталь проходит ниже неё, не задевая ромб следующего ряда.
    const gap = radius + 11;
    const points = [
      point(from.x, from.y + radius),
      point(from.x, from.y + rowH - gap),
      point(channel, from.y + rowH - gap),
      point(channel, to.y - gap),
      point(to.x, to.y - gap),
      point(to.x, to.y - radius),
    ];
    return points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  }

  function path(points, corner = 12) {
    const f = (v) => String(Math.round(v * 100) / 100);
    let d = `M${f(points[0].x)} ${f(points[0].y)}`;
    for (let i = 1; i < points.length - 1; i++) {
      const a = points[i - 1], p = points[i], b = points[i + 1];
      const before = Math.hypot(p.x - a.x, p.y - a.y), after = Math.hypot(b.x - p.x, b.y - p.y);
      const r = Math.min(corner, before / 2, after / 2);
      const enter = point(p.x + (a.x - p.x) * r / before, p.y + (a.y - p.y) * r / before);
      const leave = point(p.x + (b.x - p.x) * r / after, p.y + (b.y - p.y) * r / after);
      d += `L${f(enter.x)} ${f(enter.y)}Q${f(p.x)} ${f(p.y)} ${f(leave.x)} ${f(leave.y)}`;
    }
    const last = points[points.length - 1];
    return d + `L${f(last.x)} ${f(last.y)}`;
  }

  const api = { route, path, segmentHitsNode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TreeEdges = api;
})(globalThis);
