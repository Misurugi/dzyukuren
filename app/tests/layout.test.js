'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { layoutBranch, layoutPack } = require('../core/layout');
const { loadPack } = require('../core/tree');

const nd = (id, parents = []) => ({ id, parents });

test('глубина — самый длинный путь от корней, а не кратчайший', () => {
  const pos = layoutBranch([nd('a'), nd('b', ['a']), nd('c', ['a', 'b'])]);
  assert.deepEqual([pos.get('a').y, pos.get('b').y, pos.get('c').y], [0, 1, 2]);
});

test('порядок узлов в файле не влияет на глубину: потомок записан раньше предка', () => {
  const pos = layoutBranch([nd('c', ['b']), nd('b', ['a']), nd('a')]);
  assert.deepEqual([pos.get('a').y, pos.get('b').y, pos.get('c').y], [0, 1, 2]);
});

test('уровни центрируются относительно самого широкого', () => {
  const pos = layoutBranch([nd('r1'), nd('r2'), nd('r3'), nd('m', ['r1', 'r2', 'r3'])]);
  assert.deepEqual([pos.get('r1').x, pos.get('r2').x, pos.get('r3').x], [0, 1, 2]);
  assert.equal(pos.get('m').x, 1, 'одинокий узел по центру');
});

test('внутри уровня узлы встают ближе к своим родителям, а не по порядку файла', () => {
  // правый корень родитель первого потомка в файле: порядок «по файлу» дал бы пересечение
  const pos = layoutBranch([nd('L'), nd('R'), nd('fromR', ['R']), nd('fromL', ['L'])]);
  assert.ok(pos.get('fromL').x < pos.get('fromR').x);
});

test('при равных ключах порядок файла сохраняется, результат повторяем', () => {
  const nodes = [nd('r'), nd('x', ['r']), nd('y', ['r']), nd('z', ['r'])];
  const a = layoutBranch(nodes), b = layoutBranch(nodes);
  assert.deepEqual([...a], [...b]);
  assert.deepEqual(['x', 'y', 'z'].map((i) => a.get(i).x), [0, 1, 2]);
});

test('родитель вне ветки игнорируется, пустая ветка не падает', () => {
  assert.equal(layoutBranch([nd('a', ['чужой'])]).get('a').y, 0);
  assert.equal(layoutBranch([]).size, 0);
});

test('поставляемый пак: у каждого узла есть место, в одном уровне места не совпадают', () => {
  const pack = loadPack(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'branches.json'), 'utf8')));
  const pos = layoutPack(pack);
  assert.equal(pos.size, pack.nodes.length);
  const seen = new Set();
  for (const n of pack.nodes) {
    const p = pos.get(n.id);
    const key = `${n.branch}|${p.x}|${p.y}`;
    assert.ok(!seen.has(key), `дубль места ${key}`);
    seen.add(key);
    for (const par of n.parents) assert.ok(pos.get(par).y < p.y, `${n.id}: родитель ${par} должен быть выше`);
  }
});
