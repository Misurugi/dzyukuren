'use strict';
// Разовая сборка app/data/branches.json (пак «warrior») из дерева в prototype/demo_full.html.
// Тексты, рекомендации, XP и родители берутся из прототипа как есть; структурные условия (conds) заданы ниже
// вручную по текстам прототипа. После сборки источник правды — JSON, прототип больше не читается.
// Запуск: node scripts/build_branches.js
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'prototype', 'demo_full.html'), 'utf8');
const m = html.match(/const BR=(\{[\s\S]*?\r?\n\});\r?\nconst all=/);
if (!m) throw new Error('не нашёл const BR в прототипе');
const BR = new Function(`return (${m[1]});`)();

const BRSPH = { str: 'body', dex: 'path', int: 'mind', wis: 'meaning', soc: 'bond' };
const ONCE = (text) => ({ type: 'once', text });
const SUM = (need, unit, window, text) => ({ type: 'sum', need, unit, window, text });
const STREAK = (n, unit, text) => ({ type: 'streak', n, unit, text });
const RECORD = (need, unit, text) => ({ type: 'record', need, unit, text });
const D = (n) => ({ unit: 'day', n });
const M = (n) => ({ unit: 'month', n });

// «Все предыдущие узлы» / «все узлы ветки» отдельным условием не заводим: узел открывается только при освоенных родителях (см. core/tree.js).
// Структурные условия по узлам. Где в прототипе текст условия расплывчатый, стоит once (ручная отметка).
const CONDS = {
  s1: [RECORD(50, 'раз', 'Выполнить 50 отжиманий за подход')],
  s2: [RECORD(3, 'мин', 'Планка 3 минуты без перерыва')],
  s3: [SUM(100, 'раз', D(1), '100 приседаний суммарно за день')],
  s4: [RECORD(15, 'раз', '15 подтягиваний за подход'), STREAK(7, 'day', 'Серия 7 дней упражнений')],
  s5: [SUM(2, 'мин', null, 'Висы 2 мин суммарно'), STREAK(3, 'week', 'Работа с гантелью 3 недели')],
  s6: [SUM(1000, 'раз', M(3), 'Накопительно: 1000 повторов пресса за 3 месяца')],
  s7: [STREAK(30, 'day', 'Серия 30 дней')],
  h3: [ONCE('Пройти осмотр и анализы по назначению врача; стоматолог: осмотр раз в 6–12 месяцев')],
  // 2 раза в неделю на 3 месяца ≈ 26 занятий: число выведено арифметикой из текста прототипа
  h5: [SUM(26, 'раз', M(3), 'Накопительно: 2 раза в неделю по 15 минут упражнения на плечи, поясницу и колени — 3 месяца')],
  h6: [{ type: 'habit_streak', habits: ['sleep', 'steps', 'exercise'], n: 30, text: 'Привычки «Сон», «Шаги» и «Зарядка»: серия не прерывалась 30 дней' }],
  d1: [ONCE('Освежить: мае/уширо/ёко укеми; подтвердить «навык держишь?»')],
  d2: [ONCE('Освежить: тэнкай, ирими тэнкан, цуги/аюми аши; подтвердить «навык держишь?»')],
  d3: [ONCE('Цель мастера: список техник 4 дана (задаёт Athos)'), SUM(40, 'раз', M(6), 'Накопительно: 40 тренировок за 6 месяцев')],
  d4: [ONCE('Цель мастера: ката 3 дана (задаёт Athos)'), SUM(30, 'раз', M(6), 'Накопительно: 30 тренировок за 6 месяцев')],
  d5: [ONCE('Отработать связки техник с 2–3 нападающими')],
  d6: [ONCE('Отработать пять ката за месяц')],
  d7: [ONCE('Обе ветки: цели 4 / 3 дан выполнены')],
  i1: [STREAK(7, 'day', 'Позанимался 7 дней подряд')],
  i2: [ONCE('Прочитать выбранную книгу (список — после ресерча)')],
  i3: [SUM(3, 'раз', null, 'Пройти 3 урока курса')],
  i4: [STREAK(30, 'day', '30 дней подряд')],
  i5: [ONCE('Написать итог по прочитанному (1 стр.)')],
  w2: [SUM(10, 'раз', null, '10 сессий по 5 минут')],
  w3: [ONCE('Прочитать Мусаси')],
  w4: [STREAK(7, 'day', '7 дней подряд')],
  w5: [SUM(4, 'раз', null, '4 недельных итога')],
  f1: [STREAK(4, 'week', 'Вести учёт доходов и расходов: 10 минут раз в неделю — серия 4 недели')],
  f2: [ONCE('Накопить резерв на 1 месяц обязательных расходов')],
  f3: [ONCE('Закрыть кредиты и кредитные карты под высокий процент или подтвердить, что их нет')],
  f4: [ONCE('Накопить резерв на 3–6 месяцев обязательных расходов')],
  f5: [ONCE('Проверить страховки: здоровье, жизнь, ответственность — и зафиксировать решение по каждой')],
  f6: [STREAK(6, 'month', 'После резерва: определить цель и горизонт, открыть счёт, регулярно пополнять — 6 месяцев подряд')],
  c1: [STREAK(8, 'week', 'Позвонить родителям или близким раз в неделю — серия 8 недель')],
  c2: [SUM(6, 'раз', M(3), 'Увидеться с другом вживую: 2 раза в месяц — 3 месяца подряд')],
  c3: [SUM(3, 'раз', D(28), 'Накопительно: 3 прогулки по 30+ минут без телефона за 4 недели')],
  c4: [ONCE('Собрать друзей: ужин, поход, настолки — раз в квартал')],
  c5: [SUM(3, 'раз', M(3), 'Остаться после тренировки на чай и разговор: 1 раз в месяц, 3 месяца')],
  c6: [ONCE('Новое сообщество или мероприятие: 1 раз в квартал')],
  c7: [{ type: 'balance', sphere: 'bond', min: 50, months: 3, text: 'Серия 3 месяца подряд: сфера «Связи» не ниже 50% цели' }],
};

const branches = [];
const nodes = [];
for (const [bid, b] of Object.entries(BR)) {
  branches.push({ id: bid, name: b.n, color: b.c, glyph: b.g, sub: b.sub, sphere: BRSPH[bid] });
  for (const n of (b.rn || [])) {
    nodes.push({ id: n.id, branch: bid, kind: 'root', title: n.t, icon: n.ic, parents: n.p || [], xp: 0, conds: [ONCE(n.cond.join('; '))] });
  }
  for (const n of b.nodes) {
    if (n.st === 'done') { // d0: освоено до старта, как корень
      nodes.push({ id: n.id, branch: bid, kind: 'root', title: n.t, icon: n.ic, parents: n.p || [], xp: 0, conds: [ONCE(n.cond.join('; '))] });
      continue;
    }
    const conds = CONDS[n.id];
    if (!conds) throw new Error(`нет структурных условий для узла ${n.id}`);
    const out = { id: n.id, branch: bid, kind: n.st === 'stale' ? 'refresh' : 'node', title: n.t, icon: n.ic, parents: n.p || [], xp: n.xp, conds };
    if (n.sph) out.sphere = n.sph;
    if (n.rec) out.rec = n.rec;
    if (n.disc) out.disc = n.disc;
    nodes.push(out);
  }
}
for (const id of Object.keys(CONDS)) if (!nodes.some((n) => n.id === id)) throw new Error(`условия для несуществующего узла ${id}`);

// «Освоено до старта» по умолчанию пишет сам человек (свои достижения), поэтому общие корни пака убираем:
// первые узлы веток открыты сразу. Личная дисциплина мастера (вся ветка «Ловкость») — шаблон, по умолчанию выключен.
const DROP = new Set(['r_s', 'r_i']);
const kept = nodes.filter((n) => !DROP.has(n.id)).map((n) => ({ ...n, parents: n.parents.filter((p) => !DROP.has(p)) }));
for (const n of kept) if (n.branch === 'dex') n.tpl = 'aikido';
const templates = [{ id: 'aikido', name: 'Айкидо и иайдо (Athos)', sub: 'Готовая дисциплина: кю и даны айкидо и иайдо, тренировки, повторы базы. Включи, если идёшь тем же путём.' }];

const pack = { format: 'dzy-pack/1', id: 'warrior', name: 'Путь воина', version: 2, branches, templates, nodes: kept };
const outDir = path.join(ROOT, 'app', 'data');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'branches.json'), JSON.stringify(pack, null, 1) + '\n', 'utf8');
console.log(`ветки: ${branches.length}, узлы: ${kept.length}, корней: ${kept.filter((n) => n.kind === 'root').length}, в шаблоне: ${kept.filter((n) => n.tpl).length}`);
