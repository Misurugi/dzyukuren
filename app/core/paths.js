'use strict';
// Пути: наборы дисциплин с узлами дерева и разовыми делами. Источник — ответ нейросети (через чат или API), который
// считается недоверенными данными: строгая проверка, лимиты, никаких ссылок и HTML, идентификаторы и картинки назначает приложение.
// С 0.6 Путь можно собрать и вручную: create + addDiscipline + addNode/editNode/removeNode; ключ навыка назначает приложение,
// правка ключа не меняет (освоение переживает правку), мутации проверяются целиком и откатываются при ошибке.
// Путь устанавливается и убирается целиком. Каждый Путь превращается в пак dzy-pack/1 с id «p<N>»: id узлов получают префикс «p<N>.».
// Узлы Пути лежат в ветках, общих с остальным деревом; освоенное при удалении Пути хранится в журнале освоения, как и у шаблонов.

const { validatePack, loadPack } = require('./tree');

const FORMAT = 'dzy-path/1';
const MAX_PATHS = 10, MAX_DISCIPLINES = 5, MAX_NODES = 60, MAX_TASKS_AI = 30, MAX_TASKS = 100, MAX_ASSUMPTIONS = 10;
const NAME_MAX = 60, TITLE_MAX = 80, TASK_MAX = 120, ASSUMPTION_MAX = 300, REC_MAX = 400, COND_TEXT_MAX = 400, REQUEST_MAX = 2000, TEXT_MAX = 60000;
const KEY_RE = /^[a-z0-9_]{1,16}$/;
const PATH_ID_RE = /^p[0-9a-z]{1,8}$/;
const COND_KINDS = ['once', 'sum', 'streak', 'record'];
const UNIT_RE = /^[^\s<>]{1,16}$/;

const fail = (m) => { throw new Error(m); };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Только простой текст: тегов и ссылок от нейросети не принимаем.
function plain(v, max, what) {
  if (typeof v !== 'string') fail(`${what}: ожидался текст`);
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) fail(`${what}: пусто`);
  if (t.length > max) fail(`${what}: длиннее ${max} символов`);
  if (/[<>]/.test(t)) fail(`${what}: теги и HTML не принимаются`);
  if (/(https?:\/\/|www\.)/i.test(t)) fail(`${what}: ссылки не принимаются`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t)) fail(`${what}: управляющие символы`);
  return t;
}

// Условие узла из ответа сети → условие дерева. Допустимы четыре вида: once, sum, streak, record.
function normCond(c, where) {
  if (!isObj(c)) fail(`${where}: нет условия «cond»`);
  if (!COND_KINDS.includes(c.type)) fail(`${where}: тип условия — once, sum, streak или record`);
  const out = { type: c.type, text: plain(c.text, COND_TEXT_MAX, `${where}: текст условия`) };
  if (c.type === 'sum' || c.type === 'record') {
    if (typeof c.need !== 'number' || !Number.isFinite(c.need) || c.need <= 0 || c.need > 1e7) fail(`${where}: «need» — положительное число`);
    if (typeof c.unit !== 'string' || !UNIT_RE.test(c.unit.trim())) fail(`${where}: «unit» — короткая единица без пробелов`);
    out.need = c.need; out.unit = c.unit.trim();
  }
  if (c.type === 'sum') {
    out.window = null;
    if (c.window != null) {
      if (!isObj(c.window) || !['day', 'month'].includes(c.window.unit) || !Number.isInteger(c.window.n) || c.window.n < 1 || c.window.n > 120) fail(`${where}: окно — unit day или month, n от 1 до 120`);
      out.window = { unit: c.window.unit, n: c.window.n };
    }
  }
  if (c.type === 'streak') {
    if (!Number.isInteger(c.n) || c.n < 2 || c.n > 3650) fail(`${where}: длина серии «n» от 2 до 3650`);
    if (!['day', 'week', 'month'].includes(c.unit)) fail(`${where}: единица серии — day, week или month`);
    out.n = c.n; out.unit = c.unit;
  }
  return out;
}

// Разобранный объект ответа → запись Пути (без id). Любое нарушение — исключение с понятным текстом.
// opts.allowEmpty — хранимая запись (ручной Путь в процессе сборки) может быть без дисциплин и узлов;
// ответу нейросети пустота не прощает. opts.keepOwn — у хранимой записи сохраняется метка own (навык человека).
function normalizeDoc(doc, branchIds, opts = {}) {
  const { allowEmpty = false, keepOwn = false } = opts;
  if (!isObj(doc)) fail('Ответ не похож на Путь: ожидался объект JSON');
  if (doc.format !== undefined && doc.format !== FORMAT) fail(`Формат «${String(doc.format).slice(0, 30)}» не подходит, нужен ${FORMAT}`);
  const name = plain(doc.name, NAME_MAX, 'Название Пути');
  const assumptions = [];
  if (doc.assumptions !== undefined) {
    if (!Array.isArray(doc.assumptions) || doc.assumptions.length > MAX_ASSUMPTIONS) fail(`Допущения: список до ${MAX_ASSUMPTIONS}`);
    doc.assumptions.forEach((a, i) => assumptions.push(plain(a, ASSUMPTION_MAX, `Допущение ${i + 1}`)));
  }
  if (!Array.isArray(doc.disciplines) || (!allowEmpty && !doc.disciplines.length)) fail('В ответе нет дисциплин («disciplines»)');
  if (doc.disciplines.length > MAX_DISCIPLINES) fail(`Дисциплин больше ${MAX_DISCIPLINES}`);
  const keys = new Set(), titles = new Set();
  let nodeCount = 0;
  const disciplines = doc.disciplines.map((d, di) => {
    const dw = `Дисциплина ${di + 1}`;
    if (!isObj(d)) fail(`${dw}: ожидался объект`);
    const dname = plain(d.name, NAME_MAX, `${dw}: название`);
    if (typeof d.branch !== 'string' || !branchIds.includes(d.branch)) fail(`${dw}: ветка «${String(d.branch).slice(0, 20)}» — одна из ${branchIds.join(', ')}`);
    if (!Array.isArray(d.nodes) || (!allowEmpty && !d.nodes.length)) fail(`${dw}: нет узлов`);
    const local = new Set(d.nodes.map((n) => (isObj(n) && typeof n.key === 'string' ? n.key : null)));
    const nodes = d.nodes.map((n, ni) => {
      const w = `${dw}, узел ${ni + 1}`;
      if (!isObj(n)) fail(`${w}: ожидался объект`);
      if (typeof n.key !== 'string' || !KEY_RE.test(n.key)) fail(`${w}: «key» — латиница, цифры и _, до 16 знаков`);
      if (keys.has(n.key)) fail(`${w}: ключ «${n.key}» повторяется`);
      keys.add(n.key);
      const title = plain(n.title, TITLE_MAX, `${w}: название`);
      if (titles.has(title.toLowerCase())) fail(`${w}: название «${title}» повторяется`);
      titles.add(title.toLowerCase());
      const parents = n.parents === undefined ? [] : n.parents;
      if (!Array.isArray(parents) || parents.length > 4 || !parents.every((p) => typeof p === 'string' && local.has(p) && p !== n.key)) fail(`${w}: «parents» — до 4 ключей других узлов этой же дисциплины`);
      if (new Set(parents).size !== parents.length) fail(`${w}: родитель указан дважды`);
      if (typeof n.xp !== 'number' || !Number.isInteger(n.xp) || n.xp < 0 || n.xp > 1000) fail(`${w}: «xp» — целое от 0 до 1000`);
      if (n.own !== undefined && typeof n.own !== 'boolean') fail(`${w}: «own» — да или нет`);
      nodeCount++;
      const out = { key: n.key, title, parents: [...parents], xp: n.xp, cond: normCond(n.cond, w) };
      if (keepOwn && n.own === true) out.own = true;
      if (n.rec !== undefined && n.rec !== null && n.rec !== '') out.rec = plain(n.rec, REC_MAX, `${w}: рекомендация`);
      return out;
    });
    return { name: dname, branch: d.branch, nodes };
  });
  if (nodeCount > MAX_NODES) fail(`Узлов больше ${MAX_NODES}`);
  const tasks = [];
  if (doc.tasks !== undefined) {
    if (!Array.isArray(doc.tasks) || doc.tasks.length > MAX_TASKS_AI) fail(`Дела: список до ${MAX_TASKS_AI}`);
    const seen = new Set();
    doc.tasks.forEach((t, i) => {
      const v = plain(t, TASK_MAX, `Дело ${i + 1}`);
      if (!seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); tasks.push(v); }
    });
  }
  // Лишние поля верхнего уровня игнорируются: сеть любит добавлять своё
  return { name, assumptions, disciplines, tasks };
}

// Запись Пути → пак dzy-pack/1. Проверка структуры (цикл, родители) делается общим валидатором дерева.
// own — навык, который человек сделал или правил сам: без пометки «предложено нейросетью».
function toPack(rec, packId, branches) {
  const nodes = [];
  for (const d of rec.disciplines) {
    for (const n of d.nodes) {
      const node = { id: n.key, branch: d.branch, kind: 'node', title: n.title, icon: '◆', parents: n.parents, xp: n.xp, conds: [n.cond], ai: !n.own };
      if (n.rec) node.rec = n.own ? n.rec : `${n.rec} (предложено нейросетью: сверь со специалистом)`;
      nodes.push(node);
    }
  }
  const pack = { format: 'dzy-pack/1', id: packId, name: rec.name, version: 1, branches: branches.map((b) => ({ id: b.id, name: b.name, color: b.color })), nodes };
  // Пустой Путь (собирается вручную) в дерево ничего не отдаёт; валидировать нечего.
  if (nodes.length) try { validatePack(pack); } catch (e) { fail(e.message.replace(/^Пак не подходит: /, 'Структура Пути: ')); }
  return pack;
}

// ---------- разбор ответа нейросети ----------
// Достаёт JSON из ответа с пояснениями: целиком, из блока ```json или первый сбалансированный {...}.
function candidates(text) {
  const out = [];
  const t = String(text).replace(/^﻿/, '').trim();
  out.push(t);
  for (const m of t.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)) out.push(m[1].trim());
  for (let i = 0; i < t.length && out.length < 12; i++) {
    if (t[i] !== '{') continue;
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < t.length; j++) {
      const c = t[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { out.push(t.slice(i, j + 1)); i = j; break; }
    }
  }
  return out;
}

function extractJson(text) {
  if (typeof text !== 'string' || !text.trim()) return { error: 'empty' };
  if (text.length > TEXT_MAX) return { error: 'too-long' };
  for (const c of candidates(text)) {
    try {
      const v = JSON.parse(c);
      if (isObj(v)) return { doc: v };
    } catch (e) { /* пробуем следующий кандидат */ }
  }
  return { error: 'no-json' };
}

// Проверка ответа для предпросмотра: ничего не записывает. Нет JSON вообще — подсказка про запрос на преобразование (REQ-7.9).
function check(text, branches) {
  const ids = branches.map((b) => b.id);
  const x = extractJson(text);
  if (x.error === 'empty') return { ok: false, message: 'Вставь ответ нейросети.', needConvert: false };
  if (x.error === 'too-long') return { ok: false, message: `Ответ слишком длинный (больше ${TEXT_MAX} знаков).`, needConvert: false };
  if (x.error === 'no-json') return { ok: false, message: 'В ответе нет JSON: нейросеть ответила обычным текстом. Возьми запрос на преобразование, отправь его той же нейросети и вставь новый ответ.', needConvert: true };
  try {
    const rec = normalizeDoc(x.doc, ids);
    toPack(rec, 'p0', branches);
    return { ok: true, message: '', needConvert: false, record: rec };
  } catch (e) {
    return { ok: false, message: e.message, needConvert: false };
  }
}

// ---------- запросы к нейросети ----------
const EXAMPLE = {
  format: FORMAT,
  name: 'Испанский с нуля',
  assumptions: ['Занятия 3 раза в неделю по 30 минут', 'Уровень старта — нулевой'],
  disciplines: [{
    name: 'Язык', branch: 'int',
    nodes: [
      { key: 'a1', title: 'Алфавит и чтение', parents: [], xp: 40, cond: { type: 'once', text: 'Читать слова вслух без подсказок' } },
      { key: 'a2', title: '100 слов', parents: ['a1'], xp: 60, cond: { type: 'sum', need: 100, unit: 'слов', window: null, text: 'Выучить 100 слов' } },
      { key: 'a3', title: 'Серия 14 дней', parents: ['a2'], xp: 80, cond: { type: 'streak', n: 14, unit: 'day', text: 'Заниматься 14 дней подряд' }, rec: 'По 15–30 минут в день лучше одной долгой сессии' },
    ],
  }],
  tasks: ['Выбрать учебник', 'Найти партнёра для разговора'],
};

function reference(branches) {
  return [
    'Справочник:',
    `- branch: одно из ${branches.map((b) => `${b.id} (${b.name})`).join(', ')}.`,
    '- cond.type: once (разовая отметка), sum (накопить need единиц unit; window — {"unit":"day"|"month","n":число} или null), streak (n дней/недель/месяцев подряд, unit: day|week|month), record (достичь значения need unit за подход).',
    `- Лимиты: до ${MAX_DISCIPLINES} дисциплин, до ${MAX_NODES} узлов всего, до ${MAX_TASKS_AI} дел; название узла до ${TITLE_MAX} знаков, дело до ${TASK_MAX}; xp — целое от 0 до 1000.`,
    '- key — уникальный короткий ключ узла (латиница, цифры, _, до 16 знаков); parents — ключи узлов этой же дисциплины, которые нужно освоить раньше.',
    '- Навыки (nodes) рисуются узлами дерева; разовые дела без регулярности («купить учебник») кладут в tasks.',
    '- В тексте никаких ссылок, тегов и HTML.',
  ].join('\n');
}

const RULES = [
  'Ты помогаешь составить Путь развития для приложения «Дзюкурэн».',
  'Правила: не задавай уточняющих вопросов; название Пути и ветки выбери сам; все допущения запиши в поле assumptions;',
  'ответь ТОЛЬКО одним JSON-объектом в формате dzy-path/1, без пояснений до и после, без Markdown.',
].join(' ');

function buildPrompt(request, branches) {
  const r = typeof request === 'string' ? request.replace(/\s+/g, ' ').trim() : '';
  if (!r) fail('Опиши, что хочешь освоить.');
  if (r.length > REQUEST_MAX) fail(`Запрос длиннее ${REQUEST_MAX} знаков.`);
  return [RULES, '', 'Запрос человека:', r, '', 'Пример ответа (значения настоящие, формат тот же):', JSON.stringify(EXAMPLE, null, 2), '', reference(branches)].join('\n');
}

function buildConvertPrompt(plan, branches) {
  const p = typeof plan === 'string' ? plan.trim() : '';
  if (!p) fail('Вставь ответ нейросети, который нужно преобразовать.');
  if (p.length > TEXT_MAX) fail('Ответ слишком длинный.');
  return [RULES, 'Преобразуй план ниже в такой JSON, ничего не выдумывая сверх плана.', '', 'План:', p, '', 'Пример ответа:', JSON.stringify(EXAMPLE, null, 2), '', reference(branches)].join('\n');
}

// ---------- хранилище установленных Путей ----------
function validateRecord(r) {
  if (!isObj(r)) fail('Путь: ожидался объект');
  if (!PATH_ID_RE.test(r.id || '')) fail('Путь: некорректный id');
  if (!Array.isArray(r.tasks) || r.tasks.length > MAX_TASKS) fail(`Путь: дел не больше ${MAX_TASKS}`);
  const ids = new Set(), texts = new Set();
  for (const t of r.tasks) {
    if (!isObj(t) || !/^t[0-9a-z]{1,8}$/.test(t.id || '') || typeof t.done !== 'boolean') fail('Дело: неверная запись');
    plain(t.t, TASK_MAX, 'Дело');
    if (ids.has(t.id)) fail(`Дело: повторный id ${t.id}`);
    if (texts.has(t.t.toLowerCase())) fail(`Дело «${t.t}» повторяется`);
    ids.add(t.id); texts.add(t.t.toLowerCase());
  }
  // структура и текст узлов проверяются теми же правилами, что ответ нейросети, но хранимой записи разрешена пустота (Путь в сборке)
  const branchIds = [...new Set((r.disciplines || []).map((d) => d && d.branch))].filter((x) => typeof x === 'string');
  normalizeDoc({ name: r.name, assumptions: r.assumptions, disciplines: r.disciplines, tasks: [] }, branchIds, { allowEmpty: true, keepOwn: true });
  if (typeof r.seq !== 'number' || !Number.isInteger(r.seq) || r.seq < 0) fail('Путь: неверный счётчик дел');
  if (r.node_seq !== undefined && (!Number.isInteger(r.node_seq) || r.node_seq < 0)) fail('Путь: неверный счётчик узлов');
}

function validateList(list) {
  if (!Array.isArray(list) || list.length > MAX_PATHS) fail(`Пути: список до ${MAX_PATHS}`);
  const ids = new Set(), names = new Set();
  for (const r of list) {
    validateRecord(r);
    if (ids.has(r.id)) fail(`Пути: повторный id ${r.id}`);
    if (names.has(r.name.toLowerCase())) fail(`Пути: «${r.name}» повторяется`);
    ids.add(r.id); names.add(r.name.toLowerCase());
  }
}

function createPaths(store, basePack) {
  const branches = basePack.branches;
  const branchIds = branches.map((b) => b.id);

  // Чтение терпимое: битая запись отбрасывается, остальные живут.
  function list() {
    const raw = store.getSetting('paths', []);
    if (!Array.isArray(raw)) return [];
    return raw.filter((r) => { try { validateRecord(r); return r.disciplines.every((d) => branchIds.includes(d.branch)); } catch (e) { return false; } });
  }
  const save = (items) => store.setSetting('paths', items);

  function add(text) {
    const c = check(text, branches);
    if (!c.ok) fail(c.message);
    const items = list();
    if (items.length >= MAX_PATHS) fail(`Путей не больше ${MAX_PATHS}: убери ненужный`);
    if (items.some((p) => p.name.toLowerCase() === c.record.name.toLowerCase())) fail(`Путь «${c.record.name}» уже добавлен`);
    const seq = Number(store.getSetting('path_seq', 0)) + 1;
    const id = `p${seq.toString(36)}`;
    store.setSetting('path_seq', seq);
    let tseq = 0;
    const tasks = c.record.tasks.map((t) => ({ id: `t${(++tseq).toString(36)}`, t, done: false }));
    save(items.concat({ id, ...c.record, tasks, seq: tseq, node_seq: 0 }));
    return id;
  }

  // Ручной Путь: сначала пустой, дисциплины и навыки добавляются по одному.
  function create(name) {
    const n = plain(name, NAME_MAX, 'Название Пути');
    const items = list();
    if (items.length >= MAX_PATHS) fail(`Путей не больше ${MAX_PATHS}: убери ненужный`);
    if (items.some((p) => p.name.toLowerCase() === n.toLowerCase())) fail(`Путь «${n}» уже есть`);
    const seq = Number(store.getSetting('path_seq', 0)) + 1;
    const id = `p${seq.toString(36)}`;
    store.setSetting('path_seq', seq);
    save(items.concat({ id, name: n, assumptions: [], disciplines: [], tasks: [], seq: 0, node_seq: 0 }));
    return id;
  }

  // Мутация Пути с откатом: работаем на копии, проверяем запись целиком и структуру дерева, только потом сохраняем.
  function mutate(id, fn) {
    const items = list();
    if (!items.some((p) => p.id === id)) fail('Такого Пути нет');
    const work = JSON.parse(JSON.stringify(items));
    const wp = work.find((p) => p.id === id);
    fn(wp);
    validateRecord(wp);
    if (wp.disciplines.some((d) => d.nodes.length)) toPack(wp, wp.id, branches);
    save(work);
    return wp;
  }

  // Ключ навыка назначает приложение: u + счётчик, без пересечений с ключами, которые придумала нейросеть.
  function genKey(p) {
    const used = new Set(p.disciplines.flatMap((d) => d.nodes.map((n) => n.key)));
    let k;
    do { p.node_seq = (p.node_seq || 0) + 1; k = `u${p.node_seq.toString(36)}`; } while (used.has(k));
    return k;
  }

  const discAt = (p, i, w = 'Дисциплина') => {
    if (!Number.isInteger(i) || i < 0 || i >= p.disciplines.length) fail(`${w}: такой дисциплины нет`);
    return p.disciplines[i];
  };

  // Поля навыка из формы: те же лимиты, что у ответа нейросети.
  function normNodeInput(input, w) {
    if (!isObj(input)) fail(`${w}: ожидался объект`);
    const out = {
      title: plain(input.title, TITLE_MAX, `${w}: название`),
      xp: input.xp,
      cond: normCond(input.cond, w),
    };
    if (typeof out.xp !== 'number' || !Number.isInteger(out.xp) || out.xp < 0 || out.xp > 1000) fail(`${w}: «xp» — целое от 0 до 1000`);
    if (input.rec !== undefined && input.rec !== null && String(input.rec).trim() !== '') out.rec = plain(input.rec, REC_MAX, `${w}: рекомендация`);
    return out;
  }

  function normParents(parents, d, selfKey, w) {
    const arr = parents === undefined ? [] : parents;
    const local = new Set(d.nodes.map((n) => n.key));
    if (!Array.isArray(arr) || arr.length > 4 || !arr.every((k) => typeof k === 'string' && local.has(k) && k !== selfKey)) fail(`${w}: «parents» — до 4 ключей других навыков этой же дисциплины`);
    if (new Set(arr).size !== arr.length) fail(`${w}: родитель указан дважды`);
    return [...arr];
  }

  function addDiscipline(id, input) {
    mutate(id, (p) => {
      if (p.disciplines.length >= MAX_DISCIPLINES) fail(`Дисциплин не больше ${MAX_DISCIPLINES}`);
      const name = plain(input && input.name, NAME_MAX, 'Дисциплина: название');
      if (!input || !branchIds.includes(input.branch)) fail(`Дисциплина: ветка — одна из ${branchIds.join(', ')}`);
      p.disciplines.push({ name, branch: input.branch, nodes: [] });
    });
  }

  // Удаляет дисциплину вместе с её навыками; освоение навыков остаётся в журнале освоения, как при удалении Пути.
  function removeDiscipline(id, discIdx) {
    mutate(id, (p) => { discAt(p, discIdx); p.disciplines.splice(discIdx, 1); });
  }

  function addNode(id, discIdx, input) {
    let key = null;
    mutate(id, (p) => {
      const d = discAt(p, discIdx);
      const total = p.disciplines.reduce((a, x) => a + x.nodes.length, 0);
      if (total >= MAX_NODES) fail(`Навыков в Пути не больше ${MAX_NODES}`);
      const w = 'Навык';
      const node = normNodeInput(input, w);
      key = genKey(p);
      node.parents = normParents(input && input.parents, d, key, w);
      node.key = key;
      node.own = true;
      d.nodes.push(node);
    });
    return key;
  }

  // Правка не трогает ключ: освоение (node_state) и журнал привязаны к «путь.ключ» и переживают изменения.
  function editNode(id, discIdx, key, patch) {
    mutate(id, (p) => {
      const d = discAt(p, discIdx);
      const idx = d.nodes.findIndex((x) => x.key === key);
      if (idx < 0) fail('Такого навыка нет');
      const n = d.nodes[idx];
      const w = `Навык «${n.title}»`;
      if (!isObj(patch)) fail(`${w}: ожидался объект с изменениями`);
      const next = { key: n.key, own: true };
      next.title = patch.title !== undefined ? plain(patch.title, TITLE_MAX, `${w}: название`) : n.title;
      if (patch.xp !== undefined) {
        if (typeof patch.xp !== 'number' || !Number.isInteger(patch.xp) || patch.xp < 0 || patch.xp > 1000) fail(`${w}: «xp» — целое от 0 до 1000`);
        next.xp = patch.xp;
      } else next.xp = n.xp;
      next.cond = patch.cond !== undefined ? normCond(patch.cond, w) : n.cond;
      next.parents = patch.parents !== undefined ? normParents(patch.parents, d, key, w) : [...n.parents];
      if ('rec' in patch) {
        if (patch.rec !== null && String(patch.rec).trim() !== '') next.rec = plain(patch.rec, REC_MAX, `${w}: рекомендация`);
      } else if (n.rec) next.rec = n.rec;
      d.nodes[idx] = next;
    });
  }

  // Удаление навыка чистит ссылки на него в родителях соседних навыков той же дисциплины.
  function removeNode(id, discIdx, key) {
    mutate(id, (p) => {
      const d = discAt(p, discIdx);
      if (!d.nodes.some((x) => x.key === key)) fail('Такого навыка нет');
      d.nodes = d.nodes.filter((x) => x.key !== key);
      for (const n of d.nodes) n.parents = n.parents.filter((k) => k !== key);
    });
  }

  // Перенос навыка в другую дисциплину. Связи «после» живут только внутри дисциплины, поэтому при переносе
  // снимаются и его родители, и ссылки на него у оставшихся. Ключ не меняется: освоение переживает перенос.
  function moveNode(id, fromIdx, key, toIdx) {
    mutate(id, (p) => {
      const from = discAt(p, fromIdx);
      const to = discAt(p, toIdx);
      if (from === to) return;
      const idx = from.nodes.findIndex((x) => x.key === key);
      if (idx < 0) fail('Такого навыка нет');
      const [node] = from.nodes.splice(idx, 1);
      node.parents = [];
      for (const n of from.nodes) n.parents = n.parents.filter((k) => k !== key);
      to.nodes.push(node);
    });
  }


  function remove(id) {
    const items = list();
    if (!items.some((p) => p.id === id)) fail('Такого Пути нет');
    save(items.filter((p) => p.id !== id));
  }

  function update(id, fn) {
    const items = list();
    const p = items.find((x) => x.id === id);
    if (!p) fail('Такого Пути нет');
    fn(p);
    save(items);
  }

  function addTask(id, text) {
    update(id, (p) => {
      const t = plain(text, TASK_MAX, 'Дело');
      if (p.tasks.length >= MAX_TASKS) fail(`Дел не больше ${MAX_TASKS}`);
      if (p.tasks.some((x) => x.t.toLowerCase() === t.toLowerCase())) fail(`Дело «${t}» уже есть`);
      p.seq += 1;
      p.tasks.push({ id: `t${p.seq.toString(36)}`, t, done: false });
    });
  }
  function toggleTask(id, taskId) {
    update(id, (p) => {
      const t = p.tasks.find((x) => x.id === taskId);
      if (!t) fail('Такого дела нет');
      t.done = !t.done;
    });
  }
  function removeTask(id, taskId) {
    update(id, (p) => {
      if (!p.tasks.some((x) => x.id === taskId)) fail('Такого дела нет');
      p.tasks = p.tasks.filter((x) => x.id !== taskId);
    });
  }

  // Узлы всех Путей в формате загруженного пака (id вида «p1.a1»). Пустой Путь (в сборке) узлов не даёт.
  function nodes() {
    const out = [];
    for (const p of list()) {
      if (!p.disciplines.some((d) => d.nodes.length)) continue;
      try { out.push(...loadPack(toPack(p, p.id, branches)).nodes); } catch (e) { /* битый Путь пропускаем */ }
    }
    return out;
  }

  return { list, add, create, remove, addDiscipline, removeDiscipline, addNode, editNode, removeNode, moveNode, addTask, toggleTask, removeTask, nodes, check: (text) => check(text, branches), prompt: (r) => buildPrompt(r, branches), convertPrompt: (t) => buildConvertPrompt(t, branches) };
}

module.exports = {
  createPaths, check, extractJson, normalizeDoc, toPack, buildPrompt, buildConvertPrompt, validateList, validateRecord,
  FORMAT, MAX_PATHS, MAX_DISCIPLINES, MAX_NODES, MAX_TASKS, MAX_TASKS_AI, REQUEST_MAX, TEXT_MAX, EXAMPLE,
};
