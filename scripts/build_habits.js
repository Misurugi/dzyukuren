'use strict';
// Разовая сборка app/data/habits.json из HABITS в prototype/demo_full.html.
// Дальше источник правды — JSON. «Дыхание / медитация» добавлена по решению Athos 24.10.2026 (достаточно отметки, цели нет).
// Запуск: node scripts/build_habits.js
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'prototype', 'demo_full.html'), 'utf8');
const m = html.match(/const DISC_H = ([^\r\n]+);[\s\S]*?const HABITS = (\{[\s\S]*?\r?\n\});\r?\n\/\/ Условные данные демо/);
if (!m) throw new Error('не нашёл HABITS в прототипе');
const DISC = new Function(`return ${m[1]};`)();
const HAB = new Function(`const DISC_H = ${m[1]}; return (${m[2]});`)();

const ID = { steps: 'steps', sleep: 'sleep', morning: 'exercise' }; // в дереве условие «Здоровье мастера» ссылается на exercise
const habits = [];
for (const [k, h] of Object.entries(HAB)) {
  habits.push({
    id: ID[k], title: h.title, unit: h.unit, goal: h.goal, xp: h.xp, bonusEvery: h.bonusEvery, bonus: h.bonus,
    sphere: h.sph, minutes: 0, step: h.step, max: h.max, dec: h.dec, rec: h.recs, disc: DISC,
  });
}
habits.push({
  id: 'breath', title: 'Дыхание / медитация', unit: 'мин', goal: null, xp: 10, bonusEvery: 7, bonus: 50,
  sphere: 'meaning', minutes: 0, step: 5, max: 240, dec: false,
  rec: ['Начать можно с пяти минут: сесть, считать выдохи до десяти и начинать заново', 'Привязать к устоявшемуся делу (после зарядки или перед сном)', 'Цели нет: достаточно отметки, что сегодня сделал'],
  disc: DISC,
});

const pack = { format: 'dzy-habits/1', version: 1, habits };
fs.writeFileSync(path.join(ROOT, 'app', 'data', 'habits.json'), JSON.stringify(pack, null, 1) + '\n', 'utf8');
console.log('привычек:', habits.map((h) => h.id).join(', '));
