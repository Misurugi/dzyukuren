'use strict';
// Звуки: реестр триггеров + настройки в meta('sounds'). Файлы лежат в userData/sounds/ (копируются при загрузке),
// здесь — только данные и валидация. Новые триггеры (фаза 2: XP, уровень, узел открыт) добавляются строкой в TRIGGERS.

const TRIGGERS = [
  { id: 'reminder', group: 'Напоминания', title: 'Пришло напоминание' },
  { id: 'reminder_missed', group: 'Напоминания', title: 'Показано пропущенное (при старте)' },
  { id: 'done', group: 'Действия', title: 'Выполнено' },
  { id: 'snooze', group: 'Действия', title: 'Отложено' },
  { id: 'skip', group: 'Действия', title: 'Пропущено' },
  { id: 'event_saved', group: 'Действия', title: 'Событие сохранено' },
  { id: 'event_deleted', group: 'Действия', title: 'Событие удалено' },
  { id: 'welcome', group: 'Мастер', title: 'Открылся мастер: приветствие (фанфары)' },
  { id: 'wizard_done', group: 'Мастер', title: 'Персонаж создан' },
  { id: 'data_ok', group: 'Система', title: 'Экспорт или импорт выполнен' },
  { id: 'error', group: 'Система', title: 'Ошибка (форма, файл)' },
  { id: 'click', group: 'Система', title: 'Любая другая кнопка' },
];
const IDS = new Set(TRIGGERS.map((t) => t.id));

const MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4' };
const MAX_BYTES = 5 * 1024 * 1024;
const FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|wav|ogg|m4a)$/;

const clamp01 = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
const defaults = () => ({ enabled: true, volume: 0.8, slots: {} });

// Читает настройки терпимо: битый JSON, неизвестные триггеры, неверные имена файлов отбрасываются.
// Имя файла проверяется по шаблону — по нему main собирает путь, так что обход каталога невозможен.
function load(store) {
  let raw;
  try { raw = JSON.parse(store.getMeta('sounds') || 'null'); } catch { raw = null; }
  const s = defaults();
  if (!raw || typeof raw !== 'object') return s;
  s.enabled = raw.enabled !== false;
  s.volume = clamp01(raw.volume, s.volume);
  for (const [id, slot] of Object.entries(raw.slots || {})) {
    if (!IDS.has(id) || !slot || !FILE_RE.test(slot.file || '')) continue;
    s.slots[id] = { file: slot.file, name: String(slot.name || slot.file).slice(0, 120), volume: clamp01(slot.volume, 1) };
  }
  return s;
}

const save = (store, s) => { store.setMeta('sounds', JSON.stringify(s)); return s; };

function checkTrigger(id) {
  if (!IDS.has(id)) throw new Error(`Неизвестный триггер звука: ${id}`);
}

// Проверка выбранного файла до копирования: расширение и размер.
function validatePick(name, size, ext) {
  const e = String(ext || '').toLowerCase();
  if (!MIME[e]) throw new Error(`Формат «${e || '?'}» не поддерживается. Подходят: ${Object.keys(MIME).join(', ')}`);
  if (!(size > 0)) throw new Error('Файл пустой');
  if (size > MAX_BYTES) throw new Error(`Файл «${name}» больше ${MAX_BYTES / 1024 / 1024} МБ`);
  return MIME[e];
}

function setSlot(store, id, { file, name, volume = 1 }) {
  checkTrigger(id);
  if (!FILE_RE.test(file || '')) throw new Error('Недопустимое имя файла звука');
  const s = load(store);
  s.slots[id] = { file, name: String(name || file).slice(0, 120), volume: clamp01(volume, 1) };
  return save(store, s);
}

function clearSlot(store, id) {
  checkTrigger(id);
  const s = load(store);
  delete s.slots[id];
  return save(store, s);
}

function setSlotVolume(store, id, volume) {
  checkTrigger(id);
  const s = load(store);
  if (!s.slots[id]) throw new Error('Для этого триггера звук не задан');
  s.slots[id].volume = clamp01(volume, 1);
  return save(store, s);
}

function setGlobal(store, { enabled, volume }) {
  const s = load(store);
  if (typeof enabled === 'boolean') s.enabled = enabled;
  if (volume !== undefined) s.volume = clamp01(volume, s.volume);
  return save(store, s);
}

// Что играть для триггера: null — тишина. preview игнорирует общий выключатель (кнопка ▶ в настройках).
function resolve(settings, id, preview = false) {
  if (!IDS.has(id)) return null;
  if (!settings.enabled && !preview) return null;
  const slot = settings.slots[id];
  if (!slot) return null;
  return { file: slot.file, mime: MIME[slot.file.slice(slot.file.lastIndexOf('.'))], volume: settings.volume * slot.volume };
}

module.exports = { TRIGGERS, MIME, MAX_BYTES, FILE_RE, load, validatePick, setSlot, clearSlot, setSlotVolume, setGlobal, resolve };
