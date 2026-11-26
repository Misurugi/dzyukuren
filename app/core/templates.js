'use strict';
// Шаблоны пака: готовые наборы узлов (например, «Айкидо и иайдо»), которые человек включает сам.
// По умолчанию всё выключено; выключенный шаблон скрыт, а освоенное в нём хранится и возвращается при включении.
// Настройка templates_on — список id включённых шаблонов. Пока её нет, шаблон считается включённым только там,
// где в нём уже есть освоенные узлы (так обновление не прячет дерево, которым человек уже пользуется).
const { activePack } = require('./tree');

const ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const MAX_TEMPLATES = 20;

function validateIds(v) {
  if (!Array.isArray(v) || v.length > MAX_TEMPLATES) throw new Error('Шаблоны: ожидался список');
  const seen = new Set();
  for (const id of v) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('Шаблоны: неверный id');
    if (seen.has(id)) throw new Error(`Шаблоны: «${id}» указан дважды`);
    seen.add(id);
  }
  return v;
}

function createTemplates(store, pack) {
  const known = (pack.templates || []).map((t) => t.id);

  function enabled() {
    const raw = store.getSetting('templates_on', null);
    if (Array.isArray(raw)) return known.filter((id) => raw.includes(id)); // чужие id из файла отбрасываются
    const mastered = store.getMastered();
    return known.filter((id) => pack.nodes.some((n) => n.tpl === id && mastered.has(n.id)));
  }

  function set(id, on) {
    if (!known.includes(id)) throw new Error('Такого шаблона нет');
    if (typeof on !== 'boolean') throw new Error('Шаблон: нужен признак включения');
    const cur = new Set(enabled());
    if (on) cur.add(id); else cur.delete(id);
    store.setSetting('templates_on', known.filter((x) => cur.has(x)));
    return enabled();
  }

  function list() {
    const on = new Set(enabled());
    return (pack.templates || []).map((t) => ({ id: t.id, name: t.name, sub: t.sub || '', on: on.has(t.id), count: pack.nodes.filter((n) => n.tpl === t.id).length }));
  }

  return { enabled, set, list, activePack: () => activePack(pack, enabled()) };
}

module.exports = { createTemplates, validateIds };
