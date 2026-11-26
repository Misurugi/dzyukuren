'use strict';
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const DOW = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const UNIT = { count: 'повторов', minutes: 'минут' };

// Текст пользователя вставляем только через textContent.
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'own') n.dataset.ownSound = '1';
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n[k] = v;
  }
  for (const k of kids) n.append(k);
  return n;
}

let view = new Date(); view.setDate(1);
let selected = fmt(new Date());
let occs = [];
let events = [];

function gridRange() {
  const first = new Date(view.getFullYear(), view.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const end = new Date(start); end.setDate(start.getDate() + 41);
  return [start, end];
}

async function load() {
  const [s, e] = gridRange();
  [occs, events] = await Promise.all([window.api.occRange(fmt(s), fmt(e)), window.api.listEvents()]);
  render();
}

const isOverdue = (o) => o.status === 'pending' && new Date(`${o.date}T${o.time}`) < new Date();

function render() {
  $('title').textContent = `${MONTHS[view.getMonth()]} ${view.getFullYear()}`;
  const grid = $('grid');
  grid.replaceChildren(...DOW.map((d) => el('div', { class: 'dow' }, d)));
  const [start] = gridRange();
  const today = fmt(new Date());
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const ds = fmt(d);
    const list = occs.filter((o) => o.date === ds);
    const cls = ['cell', d.getMonth() !== view.getMonth() && 'out', ds === today && 'today', ds === selected && 'sel'].filter(Boolean).join(' ');
    const cell = el('div', { class: cls, onclick: () => { selected = ds; render(); } }, el('div', { class: 'n' }, String(d.getDate())));
    list.slice(0, 3).forEach((o) => cell.append(el('span', { class: `chip ${o.status} ${isOverdue(o) ? 'overdue' : ''}` }, `${o.time} ${o.title}`)));
    if (list.length > 3) cell.append(el('div', { class: 'more' }, `ещё ${list.length - 3}`));
    grid.append(cell);
  }
  renderDay();
}

function renderDay() {
  const d = new Date(`${selected}T00:00`);
  $('dayTitle').textContent = d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  const box = $('dayList');
  const list = occs.filter((o) => o.date === selected);
  if (!list.length) { box.replaceChildren(el('div', { class: 'empty' }, 'Событий нет')); return; }
  box.replaceChildren(...list.map(occCard));
}

function occCard(o) {
  const ev = events.find((e) => e.id === o.event_id);
  const status = { done: '✓ выполнено', skipped: 'пропущено', snoozed: 'отложено', pending: isOverdue(o) ? 'просрочено' : '' }[o.status];
  const card = el('div', { class: `occ ${o.status}` },
    el('div', { class: 't' }, el('span', {}, o.title), el('span', { class: 'tm' }, o.duration ? `${o.time}–${endOf(o.time, o.duration)}` : o.time)),
    el('div', { class: 'dim' }, [o.auto ? 'авто' : '', status, o.value != null ? `${o.value} ${UNIT[o.value_type] || ''}` : ''].filter(Boolean).join(' · ')));
  const row = el('div', { class: 'row' });
  if (o.status !== 'done') {
    const num = o.value_type !== 'mark' ? el('input', { type: 'number', min: 0, value: '', placeholder: UNIT[o.value_type], style: 'width:90px' }) : null;
    if (num) row.append(num);
    row.append(el('button', { class: 'primary', own: 1, onclick: async () => {
      const v = num ? Number(num.value) : null;
      if (num && !(v >= 0 && num.value !== '')) { num.focus(); window.playSound('error'); return; }
      window.playSound('done');
      await window.api.complete(o.event_id, o.date, v);
    } }, 'Выполнено'));
    if (o.status !== 'skipped') row.append(el('button', { own: 1, onclick: () => { window.playSound('skip'); window.api.skip(o.event_id, o.date); } }, 'Пропустить'));
  } else {
    // REQ-3.5: отметка ошиблась — вернуть вхождение в «не отмечено», запись журнала и XP снимаются
    row.append(el('button', { own: 1, onclick: async () => { await window.api.reopen(o.event_id, o.date); } }, 'Вернуть'));
  }
  row.append(el('button', { class: 'ghost', onclick: () => openDialog(ev) }, 'Изменить'));
  card.append(row);
  return card;
}

/* Диалог создания / правки */
let editing = null;
function buildDays() {
  $('f-days').replaceChildren(...DOW.map((n, i) => el('label', {}, el('input', { type: 'checkbox', value: String(i + 1) }), n)));
}
// Длительность события: шаг 15 минут, от 15 минут до 8 часов
const durLabel = (m) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`);
const durOptions = (max) => Array.from({ length: max / 15 }, (_, i) => (i + 1) * 15); // единый генератор: форма события и автоплан (paths.js)
for (const m of durOptions(480)) $('f-dur').append(el('option', { value: String(m) }, durLabel(m)));
const endOf = (time, dur) => { const t = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + dur; return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

function syncRepeat() {
  const r = $('f-repeat').value;
  $('f-daysWrap').hidden = r !== 'weekly';
  $('f-untilWrap').hidden = r === 'none';
}
function openDialog(ev) {
  editing = ev || null;
  $('dlgTitle').textContent = ev ? 'Изменить событие' : 'Новое событие';
  $('f-title').value = ev ? ev.title : '';
  $('f-date').value = ev ? ev.start_date : selected;
  $('f-time').value = ev ? ev.time : '19:00';
  $('f-dur').value = String(ev && ev.duration ? ev.duration : 30);
  $('f-repeat').value = ev ? ev.repeat : 'none';
  $('f-until').value = ev && ev.until ? ev.until : '';
  $('f-value').value = ev ? ev.value_type : 'mark';
  $('f-note').value = ev ? ev.note : '';
  $('f-xp').value = String(ev && ev.xp != null ? ev.xp : 10);
  window.rpgFillNodes(ev ? ev.node_id : null);
  $('f-err').textContent = '';
  for (const c of $('f-days').querySelectorAll('input')) c.checked = !!ev && ev.repeat_days.includes(Number(c.value));
  syncRepeat();
  $('dlg').showModal();
  $('f-title').focus();
  // «Удалить» только у существующего события
  document.getElementById('f-del')?.remove();
  if (ev) $('f-cancel').before(el('button', { type: 'button', id: 'f-del', class: 'ghost', own: 1, onclick: async () => {
    if (!confirm(`Удалить «${ev.title}» вместе с историей?`)) return;
    window.playSound('event_deleted');
    await window.api.deleteEvent(ev.id);
    $('dlg').close();
  } }, 'Удалить'));
}

async function save(e) {
  e.preventDefault();
  const repeat = $('f-repeat').value;
  const ev = {
    title: $('f-title').value,
    start_date: $('f-date').value,
    time: $('f-time').value,
    duration: Number($('f-dur').value),
    repeat,
    repeat_days: repeat === 'weekly' ? [...$('f-days').querySelectorAll('input:checked')].map((c) => Number(c.value)) : [],
    until: repeat === 'none' || !$('f-until').value ? null : $('f-until').value,
    value_type: $('f-value').value,
    note: $('f-note').value,
    node_id: $('f-node').value || null,
    xp: Number($('f-xp').value),
  };
  if (editing) ev.id = editing.id;
  try {
    await window.api.saveEvent(ev);
    window.playSound('event_saved');
    selected = ev.start_date;
    $('dlg').close();
    await load();
  } catch (err) {
    window.playSound('error');
    $('f-err').textContent = String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
}

$('prev').onclick = () => { view = new Date(view.getFullYear(), view.getMonth() - 1, 1); load(); };
$('next').onclick = () => { view = new Date(view.getFullYear(), view.getMonth() + 1, 1); load(); };
$('today').onclick = () => { view = new Date(); view.setDate(1); selected = fmt(new Date()); load(); };
$('add').onclick = () => openDialog(null);
const ioDone = (r) => {
  $('ioStatus').textContent = r.message;
  if (r.ok) window.playSound('data_ok'); else if (r.message) window.playSound('error');
};
$('export').onclick = async () => ioDone(await window.api.exportData());
$('import').onclick = async () => ioDone(await window.api.importData());
$('f-repeat').onchange = syncRepeat;
$('f-cancel').onclick = () => $('dlg').close();
$('form').addEventListener('submit', save);
/* Настройки звуков */
let snd = null;
async function sndRefresh(state) {
  snd = state || (await window.api.soundsGet());
  $('s-enabled').checked = snd.settings.enabled;
  $('s-volume').value = String(Math.round(snd.settings.volume * 100));
  const list = $('s-list');
  list.replaceChildren();
  let group = null;
  for (const t of snd.triggers) {
    if (t.group !== group) { group = t.group; list.append(el('div', { class: 'sgroup' }, group)); }
    const slot = snd.settings.slots[t.id];
    const btns = el('div', { class: 'btns' });
    if (slot) {
      const vol = el('input', { type: 'range', min: 0, max: 100, value: String(Math.round(slot.volume * 100)), title: 'Громкость этого звука' });
      vol.addEventListener('change', async () => sndRefresh(await window.api.soundsSlotVolume(t.id, Number(vol.value) / 100)));
      btns.append(vol, el('button', { own: 1, title: 'Прослушать', onclick: () => window.api.previewSound(t.id) }, '▶'));
    }
    btns.append(el('button', { own: 1, onclick: async () => {
      const r = await window.api.soundsPick(t.id);
      $('s-status').textContent = r.message;
      await sndRefresh(r);
      if (r.ok) window.api.previewSound(t.id);
    } }, slot ? 'Заменить…' : 'Загрузить…'));
    if (slot) btns.append(el('button', { class: 'ghost', own: 1, title: 'Убрать звук', onclick: async () => sndRefresh(await window.api.soundsClear(t.id)) }, '✕'));
    list.append(el('div', { class: 'sitem' },
      el('div', {}, el('div', { class: 'nm' }, t.title), el('div', { class: 'file' }, slot ? slot.name : 'звук не задан')), btns));
  }
}
$('sounds').onclick = async () => { $('s-status').textContent = ''; await sndRefresh(); $('sndlg').showModal(); };
$('s-close').onclick = () => $('sndlg').close();
$('s-enabled').onchange = async () => sndRefresh(await window.api.soundsGlobal({ enabled: $('s-enabled').checked }));
$('s-volume').onchange = async () => sndRefresh(await window.api.soundsGlobal({ volume: Number($('s-volume').value) / 100 }));

buildDays();
window.api.onChanged(load);
load();
