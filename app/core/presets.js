'use strict';
// Свои пресеты «уже освоено»: именованный список ступеней одной ветки (например, «Дзюдо»: 6 кю … 3 дан).
// Человек один раз описывает ступени, потом выбирает, до какой дошёл, и приложение записывает ступени как свои достижения.
// Старшая ступень тянет младшие, как в калибровке айкидо. Хранится в настройках (presets, preset_seq), входит в экспорт.

const MAX_PRESETS = 20, MAX_STEPS = 30, NAME_MAX = 40, STEP_MAX = 60;
const ID_RE = /^p[0-9a-z]{1,8}$/;
const BRANCH_RE = /^[a-z][a-z0-9_]{0,23}$/;

function validateItem(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Пресет: ожидался объект');
  if (p.id !== undefined && !ID_RE.test(p.id)) throw new Error('Пресет: некорректный id');
  if (!BRANCH_RE.test(p.branch ?? '')) throw new Error('Пресет: не указана ветка');
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  if (!name || name.length > NAME_MAX) throw new Error(`Пресет: название от 1 до ${NAME_MAX} символов`);
  if (!Array.isArray(p.steps) || !p.steps.length || p.steps.length > MAX_STEPS) throw new Error(`Пресет: от 1 до ${MAX_STEPS} ступеней`);
  const steps = [], seen = new Set();
  for (const s of p.steps) {
    const t = typeof s === 'string' ? s.trim() : '';
    if (!t || t.length > STEP_MAX) throw new Error(`Пресет: ступень от 1 до ${STEP_MAX} символов`);
    if (seen.has(t.toLowerCase())) throw new Error(`Пресет: ступень «${t}» повторяется`);
    seen.add(t.toLowerCase());
    steps.push(t);
  }
  for (const k of Object.keys(p)) if (!['id', 'name', 'branch', 'steps'].includes(k)) throw new Error(`Пресет: лишнее поле «${k}»`);
  return { name, branch: p.branch, steps };
}

function validateList(list) {
  if (!Array.isArray(list) || list.length > MAX_PRESETS) throw new Error(`Пресеты: список до ${MAX_PRESETS}`);
  const ids = new Set(), names = new Set();
  for (const p of list) {
    const v = validateItem(p);
    if (!p.id) throw new Error('Пресет: нет id');
    if (ids.has(p.id)) throw new Error(`Пресеты: повторный id ${p.id}`);
    if (names.has(v.name.toLowerCase())) throw new Error(`Пресеты: «${v.name}» повторяется`);
    ids.add(p.id); names.add(v.name.toLowerCase());
  }
}

function createPresets(store, pack, achievements) {
  const branchIds = new Set(pack.branches.map((b) => b.id));

  // Чтение терпимое: битый пресет отбрасывается, остальные живут.
  function list() {
    const raw = store.getSetting('presets', []);
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const p of raw) {
      try {
        const v = validateItem(p);
        if (p.id && branchIds.has(v.branch)) out.push({ id: p.id, ...v });
      } catch (e) { /* пропускаем */ }
    }
    return out;
  }

  function add(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Пресет: ожидался объект');
    const steps = typeof input.steps === 'string' ? input.steps.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : input.steps;
    const v = validateItem({ ...input, steps, id: undefined });
    if (!branchIds.has(v.branch)) throw new Error('Пресет: такой ветки нет');
    const items = list();
    if (items.length >= MAX_PRESETS) throw new Error(`Пресетов не больше ${MAX_PRESETS}: удали ненужный`);
    if (items.some((x) => x.name.toLowerCase() === v.name.toLowerCase())) throw new Error(`Пресет «${v.name}» уже есть`);
    const seq = Number(store.getSetting('preset_seq', 0)) + 1;
    const id = `p${seq.toString(36)}`;
    store.setSetting('preset_seq', seq);
    store.setSetting('presets', items.concat({ id, ...v }));
    return id;
  }

  function remove(id) {
    const items = list();
    if (!items.some((x) => x.id === id)) throw new Error('Такого пресета нет');
    store.setSetting('presets', items.filter((x) => x.id !== id));
  }

  // Отметить ступени с первой по номер upTo (включительно); уже записанные пропускаются. Возвращает число добавленных.
  function apply(id, upTo) {
    const p = list().find((x) => x.id === id);
    if (!p) throw new Error('Такого пресета нет');
    if (!Number.isInteger(upTo) || upTo < 0 || upTo >= p.steps.length) throw new Error('Выбери ступень из списка');
    const have = new Set(achievements.list().filter((a) => a.branch === p.branch).map((a) => a.title.toLowerCase()));
    const fresh = p.steps.slice(0, upTo + 1).filter((s) => !have.has(s.toLowerCase()));
    if (!fresh.length) throw new Error('Эти ступени уже записаны');
    if (achievements.list().length + fresh.length > achievements.MAX_ITEMS) throw new Error(`Достижений не больше ${achievements.MAX_ITEMS}: удали ненужное`);
    for (const title of fresh) achievements.add({ branch: p.branch, title });
    return fresh.length;
  }

  return { list, add, remove, apply };
}

module.exports = { createPresets, validateItem, validateList, MAX_PRESETS, MAX_STEPS, NAME_MAX, STEP_MAX };
