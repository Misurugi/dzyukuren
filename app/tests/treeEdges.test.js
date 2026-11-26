'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { layoutPack } = require('../core/layout');
const { loadPack } = require('../core/tree');
const E = require('../renderer/treeEdges');

const p = (id, x, y) => ({ id, x, y });

function assertClear(points, obstacles) {
  for (let i = 1; i < points.length; i++) {
    for (const n of obstacles) assert.equal(E.segmentHitsNode(points[i - 1], points[i], n), false, `сегмент ${i} задевает ${n.id}`);
  }
}

test('связь остаётся прямой, если чужих узлов на пути нет', () => {
  const a = p('a', 95, 70), b = p('b', 95, 188), other = p('other', 265, 129);
  assert.deepEqual(E.route(a, b, [a, b, other]), [{ x: 95, y: 70 }, { x: 95, y: 188 }]);
});

test('прямая через чужой ромб уходит в канал и не задевает препятствие', () => {
  const a = p('a', 95, 70), b = p('b', 95, 542), other = p('other', 95, 306);
  const points = E.route(a, b, [a, b, other]);
  assert.ok(points.length > 2);
  assertClear(points, [other]);
  assert.match(E.path(points), /Q/, 'углы обхода скруглены');
  assert.doesNotMatch(E.path(points), /NaN|Infinity/);
});

test('все связи поставляемого пака не проходят через чужие ромбы', () => {
  const pack = loadPack(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8')));
  const positions = layoutPack(pack);
  for (const branch of pack.branches) {
    const nodes = pack.nodes.filter((n) => n.branch === branch.id);
    const placed = nodes.map((n) => p(n.id, 95 + positions.get(n.id).x * 170, 70 + positions.get(n.id).y * 118));
    const byId = new Map(placed.map((n) => [n.id, n]));
    for (const n of nodes) {
      for (const parent of n.parents) {
        const from = byId.get(parent), to = byId.get(n.id);
        if (!from) continue;
        const points = E.route(from, to, placed);
        assertClear(points, placed.filter((x) => x.id !== from.id && x.id !== to.id));
      }
    }
  }
});

test('соседние ряды: обход не содержит нулевых сегментов', () => {
  const a = p('a', 95, 70), b = p('b', 265, 188), other = p('other', 180, 70);
  const points = E.route(a, b, [a, b, other]);
  for (let i = 1; i < points.length; i++) assert.notDeepEqual(points[i - 1], points[i]);
  assert.doesNotMatch(E.path(points), /NaN|Infinity/);
});
