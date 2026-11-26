'use strict';
const $ = (id) => document.getElementById(id);
const UNIT = { count: 'повторов', minutes: 'минут' };
let items = [];
const seen = new Set(); // ключи, уже показанные: красная вспышка «пропущено» играет один раз, а не при каждом обновлении списка
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function load() {
  items = await window.api.dueList();
  const label = await window.api.snoozeLabel();
  const list = $('list');
  list.replaceChildren(...items.map((d) => card(d, label)));
}

function card(d, label) {
  let item;
  const num = d.value_type !== 'mark' ? el('input', { type: 'number', min: 0, placeholder: UNIT[d.value_type] }) : null;
  const done = el('button', { class: 'primary', own: 1, onclick: async () => {
    const v = num ? Number(num.value) : null;
    if (num && !(num.value !== '' && v >= 0)) { num.focus(); window.playSound('error'); return; }
    window.playSound('done');
    done.disabled = true;
    if (!reduceMotion) { item.append(el('div', { class: 'stamp' }, '✓')); await sleep(450); } // «печать» перед закрытием
    await window.api.complete(d.event_id, d.date, v);
  } }, 'Выполнено');
  const snooze = (k) => () => { window.playSound('snooze'); window.api.snooze(d.event_id, d.date, k); };
  const btns = el('div', { class: 'btns' }, ...(num ? [num] : []), done,
    el('button', { own: 1, onclick: snooze(5) }, '5 мин'), el('button', { own: 1, onclick: snooze(10) }, '10 мин'),
    el('button', { own: 1, onclick: snooze(30) }, '30 мин'), el('button', { own: 1, onclick: snooze('adaptive') }, label),
    el('button', { class: 'ghost', own: 1, onclick: () => { window.playSound('skip'); window.api.skip(d.event_id, d.date); } }, 'Пропустить'));
  const when = `${d.date.split('-').reverse().join('.')} в ${d.time}${d.missed ? ' · пропущено' : ''}`;
  const k = `${d.event_id}|${d.date}`;
  const fresh = !seen.has(k);
  seen.add(k);
  item = el('div', { class: `item ${d.missed ? 'missed' : ''} ${fresh ? 'fresh' : ''}` },
    el('div', { class: 'name' }, d.title), el('div', { class: 'when' }, when), btns);
  return item;
}

$('close').onclick = () => window.api.dismissPopup(items.map((d) => `${d.event_id}|${d.date}`));
window.api.onChanged(load);
load();
