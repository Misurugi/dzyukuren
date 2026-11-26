'use strict';
// Первый запуск: профиль персонажа (имя, подпись, фото), настройки веток (включена, название, главная) и флаг «мастер пройден».
// Всё лежит в настройках (meta, префикс cfg:), идёт в экспорт и проверяется при импорте теми же валидаторами.

const NAME_MAX = 30, SIG_MAX = 70, BRANCH_NAME_MAX = 24;
const PHOTO_MAX = 120000; // символов data-URL; фото в окне сжимается до 256 px, это ~30–60 КБ
const PHOTO_RE = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;
const BRANCH_ID_RE = /^[a-z][a-z0-9_]{0,23}$/;

const PROFILE_DEFAULT = { name: '', sig: '', photo: '' };

function validateProfile(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Профиль: ожидался объект');
  for (const k of Object.keys(p)) if (!(k in PROFILE_DEFAULT)) throw new Error(`Профиль: лишнее поле «${k}»`);
  const name = p.name ?? '', sig = p.sig ?? '', photo = p.photo ?? '';
  if (typeof name !== 'string' || name.trim().length > NAME_MAX) throw new Error(`Имя: не длиннее ${NAME_MAX} символов`);
  if (typeof sig !== 'string' || sig.trim().length > SIG_MAX) throw new Error(`Подпись: не длиннее ${SIG_MAX} символов`);
  if (typeof photo !== 'string') throw new Error('Фото: ожидалась строка');
  if (photo !== '') {
    if (photo.length > PHOTO_MAX) throw new Error('Фото слишком большое: выбери другое');
    if (!PHOTO_RE.test(photo)) throw new Error('Фото: поддерживаются JPG и PNG');
  }
  return { name: name.trim(), sig: sig.trim(), photo };
}

// Чтение терпимое: битое поле заменяется по умолчанию, остальные живут.
function readProfile(raw) {
  const out = { ...PROFILE_DEFAULT };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of Object.keys(PROFILE_DEFAULT)) {
    try { out[k] = validateProfile({ ...PROFILE_DEFAULT, [k]: raw[k] })[k]; } catch (e) { /* поле остаётся пустым */ }
  }
  return out;
}

// Форма настроек веток, без знания пака: { main: id, items: { id: { on, name } } }.
function validateBranchPrefsShape(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Ветки: ожидался объект');
  if (!p.items || typeof p.items !== 'object' || Array.isArray(p.items)) throw new Error('Ветки: нет списка items');
  const ids = Object.keys(p.items);
  if (!ids.length || ids.length > 12) throw new Error('Ветки: от 1 до 12 штук');
  for (const id of ids) {
    const v = p.items[id];
    if (!BRANCH_ID_RE.test(id)) throw new Error(`Ветки: некорректный id «${id}»`);
    if (!v || typeof v.on !== 'boolean') throw new Error(`Ветка «${id}»: нужен признак on`);
    if (typeof v.name !== 'string' || !v.name.trim() || v.name.trim().length > BRANCH_NAME_MAX) throw new Error(`Ветка «${id}»: название от 1 до ${BRANCH_NAME_MAX} символов`);
  }
  if (!ids.some((id) => p.items[id].on)) throw new Error('Нужна хотя бы одна включённая ветка');
  if (!ids.includes(p.main) || !p.items[p.main].on) throw new Error('Главная ветка должна быть включена');
  const keys = Object.keys(p);
  if (keys.some((k) => k !== 'main' && k !== 'items')) throw new Error('Ветки: лишние поля');
}

function createOnboarding(store, branchIds) {
  const known = new Set(branchIds);

  const getProfile = () => readProfile(store.getSetting('profile', null));
  const setProfile = (p) => { const v = validateProfile(p); store.setSetting('profile', v); return v; };

  // Настройки веток поверх списка пака: чужие id из файла отбрасываются, новые ветки пака включены с исходным названием.
  function getBranchPrefs(branches) {
    const raw = store.getSetting('branch_prefs', null);
    const items = {};
    for (const b of branches) {
      const r = raw && raw.items && raw.items[b.id];
      const name = r && typeof r.name === 'string' && r.name.trim() && r.name.trim().length <= BRANCH_NAME_MAX ? r.name.trim() : b.name;
      items[b.id] = { on: r && typeof r.on === 'boolean' ? r.on : true, name };
    }
    if (!Object.values(items).some((v) => v.on)) for (const id of Object.keys(items)) items[id].on = true; // крайний случай: всё выключено — показываем всё
    const firstOn = branches.find((b) => items[b.id].on).id;
    const main = raw && items[raw.main] && items[raw.main].on ? raw.main : firstOn;
    return { main, items };
  }
  function setBranchPrefs(p) {
    validateBranchPrefsShape(p);
    for (const id of Object.keys(p.items)) if (!known.has(id)) throw new Error(`Ветки: нет такой ветки «${id}»`);
    for (const id of known) if (!p.items[id]) throw new Error(`Ветки: не хватает «${id}»`);
    const items = {};
    for (const id of known) items[id] = { on: p.items[id].on, name: p.items[id].name.trim() };
    store.setSetting('branch_prefs', { main: p.main, items });
  }

  const isDone = () => store.getSetting('wizard_done', false) === true;
  const markDone = () => store.setSetting('wizard_done', true);
  const resetDone = () => store.setSetting('wizard_done', false);

  return { getProfile, setProfile, getBranchPrefs, setBranchPrefs, isDone, markDone, resetDone };
}

module.exports = { createOnboarding, validateProfile, readProfile, validateBranchPrefsShape, NAME_MAX, SIG_MAX, BRANCH_NAME_MAX, PHOTO_MAX };
