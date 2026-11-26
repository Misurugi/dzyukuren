'use strict';
// «Свои достижения до старта»: то, что человек освоил до приложения и чего нет в паке (чужой стиль, разряд, пояс).
// Это запись: название и ветка. Хранится в настройках, в дереве рисуется освоенным корнем своей ветки. Опыта не даёт и дерево не открывает
// (открывать узлы дерева можно калибровкой корней пака).

const MAX_ITEMS = 30, TITLE_MAX = 60;
const ID_RE = /^u[0-9a-z]{1,8}$/;
const BRANCH_RE = /^[a-z][a-z0-9_]{0,23}$/;
const LEGACY_KEYS = ['year', 'equals']; // поля ранней сборки 28.10.2026: читаются и отбрасываются, чтобы файлы и база не ломались

// Форма записи без знания пака (используется и при импорте файла).
function validateItem(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Error('Достижение: ожидался объект');
  if (a.id !== undefined && !ID_RE.test(a.id)) throw new Error('Достижение: некорректный id');
  if (!BRANCH_RE.test(a.branch ?? '')) throw new Error('Достижение: не указана ветка');
  const title = typeof a.title === 'string' ? a.title.trim() : '';
  if (!title || title.length > TITLE_MAX) throw new Error(`Достижение: название от 1 до ${TITLE_MAX} символов`);
  for (const k of Object.keys(a)) if (!['id', 'branch', 'title', ...LEGACY_KEYS].includes(k)) throw new Error(`Достижение: лишнее поле «${k}»`);
  return { branch: a.branch, title };
}

function validateList(list) {
  if (!Array.isArray(list) || list.length > MAX_ITEMS) throw new Error(`Свои достижения: список до ${MAX_ITEMS}`);
  const ids = new Set(), names = new Set();
  for (const a of list) {
    const v = validateItem(a);
    if (!a.id) throw new Error('Достижение: нет id');
    if (ids.has(a.id)) throw new Error(`Свои достижения: повторный id ${a.id}`);
    const key = `${v.branch}|${v.title.toLowerCase()}`;
    if (names.has(key)) throw new Error(`Свои достижения: «${v.title}» повторяется в ветке`);
    ids.add(a.id); names.add(key);
  }
}

function createAchievements(store, pack) {
  const branchIds = new Set(pack.branches.map((b) => b.id));

  // Чтение терпимое: битая запись отбрасывается, остальные живут.
  function list() {
    const raw = store.getSetting('custom_roots', []);
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const a of raw) {
      try {
        const v = validateItem(a);
        if (a.id && branchIds.has(v.branch)) out.push({ id: a.id, ...v });
      } catch (e) { /* пропускаем */ }
    }
    return out;
  }

  function add(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Достижение: ожидался объект');
    const v = validateItem({ ...input, id: undefined });
    if (!branchIds.has(v.branch)) throw new Error('Достижение: такой ветки нет');
    const items = list();
    if (items.length >= MAX_ITEMS) throw new Error(`Достижений не больше ${MAX_ITEMS}: удали ненужное`);
    if (items.some((x) => x.branch === v.branch && x.title.toLowerCase() === v.title.toLowerCase())) throw new Error(`«${v.title}» уже есть в этой ветке`);
    const seq = Number(store.getSetting('custom_root_seq', 0)) + 1;
    const id = `u${seq.toString(36)}`;
    store.setSetting('custom_root_seq', seq);
    store.setSetting('custom_roots', items.concat({ id, ...v }));
    return id;
  }

  function remove(id) {
    const items = list();
    if (!items.some((x) => x.id === id)) throw new Error('Такого достижения нет');
    store.setSetting('custom_roots', items.filter((x) => x.id !== id));
  }

  return { list, add, remove, MAX_ITEMS };
}

module.exports = { createAchievements, validateItem, validateList, MAX_ITEMS, TITLE_MAX };
