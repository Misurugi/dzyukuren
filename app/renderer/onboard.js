'use strict';
// Первый запуск: стартовый экран «О приложении», мастер создания персонажа, профиль в шапке.
// Текст пользователя вставляется только через textContent (функция el из app.js). Всё считает ядро, окно только собирает ввод.

let wizardShown = false;   // мастер сам открывается один раз за запуск
let WZ = null;

const WSTEPS = ['Добро пожаловать', 'Персонаж', 'Ветки', 'Калибровка', 'Путь', 'Готово'];
const FEATURES = [
  ['Календарь и напоминания', 'Разовые и повторяющиеся события, окно-«свиток» поверх всего, «Отложить» на 5, 10, 30 минут или на вечер/завтра, пропущенное при старте, автозапуск и трей.', 'cal', true],
  ['Свои звуки', 'Каждому действию (напоминание, выполнено, отложено, мастер…) назначаешь собственный mp3, wav, ogg или m4a. Не задал — тишина.', 'cal', true],
  ['Ежедневные привычки', 'Шаги, сон, зарядка и свои цели. Цель дня, серия, бонус за неделю; «N раз в неделю» в экспертном режиме.', 'hab', true],
  ['Древо умений', 'Ветки в стиле «Ведьмака»: узлы открываются по условиям (разово, накопительно, серией, рекордом). Освоенное до старта лежит корнями, вперёд выходят цели.', 'tree', true],
  ['Экспертный режим', 'Регресс: невыполненное запланированное снижает опыт (с льготным днём, паузой «Отпуск» и потолком потерь). Выключен по умолчанию.', 'exp', true],
  ['Персонаж', 'Имя, подпись и фото в шапке. Школы-медальоны с бонусом к опыту появятся в одной из следующих версий.', null, true],
  ['Колесо баланса', 'Восемь сфер жизни, куда уходит время, слабая сфера даёт +25% опыта. Появится в одной из следующих версий.', null, false],
  ['Свои Пути', 'Собери Путь сам из навыков или опиши цель нейросети: приложение соберёт запрос, ты вставишь ответ (через чат; по API — в экспертном режиме), проверишь предпросмотр и добавишь Путь с навыками и делами. Готовые паки Путей появятся позже.', 'paths', true],
  ['Яндекс Календарь', 'Односторонняя выгрузка событий, чтобы видеть их на телефоне. Появится в одной из следующих версий.', null, false],
  ['Данные твои', 'Всё хранится на этом компьютере. Экспорт и импорт в JSON — для резервной копии и переноса. Только русский язык.', null, true],
];

/* ---------- аватар ---------- */
function paintAvatar(box, profile) {
  box.replaceChildren();
  if (profile.photo) {
    const img = el('img', { alt: '' });
    img.src = profile.photo;
    box.append(img);
  } else {
    box.append((profile.name || '熟').trim().charAt(0).toUpperCase());
  }
}
const avatar = (profile, big) => { const a = el('span', { class: `avatar${big ? ' big' : ''}` }); paintAvatar(a, profile); return a; };

function renderWho() {
  const p = S.profile;
  $('who').replaceChildren(avatar(p), el('span', { class: 'whoname' }, el('b', {}, p.name || 'Создать персонажа'), p.sig ? el('small', {}, p.sig) : ''));
}

/* ---------- стартовый экран ---------- */
function renderStart() {
  const go = (v) => () => showTab(v);
  const feats = FEATURES.map(([title, text, to, real]) => {
    const card = el('div', { class: `fc${to ? ' link' : ''}` },
      el('span', { class: `phase${real ? ' real' : ''}` }, real ? 'РАБОТАЕТ' : 'СКОРО'), el('h4', {}, title), el('p', {}, text));
    if (to) card.onclick = go(to);
    return card;
  });
  const w = el('div', { class: 'wrap startwrap' },
    el('div', { class: 'hero2' },
      el('div', { class: 'kanji' }, '熟練'), el('h1', {}, 'Дзюкурэн'),
      el('p', { class: 'tag2' }, 'Календарь, который помнит за тебя, и путь мастера, который растёт из того, что ты реально делаешь.'),
      el('div', { class: 'cta' },
        el('button', { class: 'primary', id: 'st-wiz', own: 1, onclick: () => openWizard(0) }, S.onboarding.done ? 'Пройти мастер заново' : 'Создать персонажа'),
        el('button', { onclick: go('today') }, 'Открыть «Сегодня»'),
        el('button', { class: 'ghost', onclick: go('tree') }, 'Открыть древо'),
        el('button', { class: 'ghost', onclick: go('cal') }, 'Открыть календарь'))),
    el('h3', {}, 'КАК ЭТО РАБОТАЕТ'),
    el('div', { class: 'steps' },
      el('div', {}, el('b', {}, '1'), el('h4', {}, 'Запланируй'), el('p', {}, 'Событие в календаре — это квест: тренировка, чтение, звонок. В нужный момент выскочит окно.')),
      el('div', {}, el('b', {}, '2'), el('h4', {}, 'Отметь'), el('p', {}, '«Выполнено» записывает дело в журнал: что, когда, сколько минут. Журнал — единственный источник правды.')),
      el('div', {}, el('b', {}, '3'), el('h4', {}, 'Расти'), el('p', {}, 'Из журнала считаются опыт, серии и открытые узлы древа. Регресс — только в экспертном режиме, по умолчанию пропуск не наказывается.'))),
    el('h3', {}, 'ЧТО ВНУТРИ'),
    el('div', { class: 'feat' }, ...feats),
    el('p', { class: 'dim' }, 'Метки показывают, что уже работает, а что появится позже. Этот экран остаётся во вкладке «О приложении».'));
  $('v-start').replaceChildren(w);
}

/* ---------- фото ---------- */
function readPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('Файл не выбран'));
    if (!/^image\/(jpeg|png)$/.test(file.type)) return reject(new Error('Подходят JPG и PNG'));
    if (file.size > 8 * 1024 * 1024) return reject(new Error('Файл больше 8 МБ'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Не удалось прочитать файл'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Это не картинка'));
      img.onload = () => {
        const side = Math.min(img.width, img.height), size = Math.min(256, side);
        const c = document.createElement('canvas');
        c.width = c.height = size;
        c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

/* ---------- шаблоны: готовые наборы узлов, по умолчанию выключены (мастер и «Древо») ---------- */
function templatesPanel(afterChange) {
  const box = el('div', { class: 'tpls' }, el('h3', {}, 'Готовые шаблоны'));
  const note = el('div', { class: 'msg', role: 'status' });
  for (const t of S.templates || []) {
    const cb = el('input', { type: 'checkbox', checked: t.on, id: `tpl-${t.id}` });
    cb.onchange = async () => {
      const r = await window.api.tplSet(t.id, cb.checked);
      if (!r.ok) { cb.checked = !cb.checked; msg(note, r); return; }
      await afterChange();
    };
    box.append(el('label', { class: 'inl', htmlFor: `tpl-${t.id}` }, cb, ` ${t.name} `, el('span', { class: 'dim' }, `· ${t.count} узлов`)),
      el('div', { class: 'dim tplsub' }, t.sub));
  }
  box.append(note);
  return box;
}

/* ---------- свои пресеты «уже освоено» (мастер и «Древо») ---------- */
function presetsPanel(afterChange) {
  const note = el('div', { class: 'msg', role: 'status' });
  const brName = (id) => (S.branches.find((b) => b.id === id) || {}).name || id;
  const box = el('div', { class: 'pre' },
    el('h3', {}, 'СВОИ ПРЕСЕТЫ'),
    el('p', { class: 'dim' }, 'Пресет — список ступеней, который ты описываешь один раз (например, «Дзюдо»: 6 кю … 3 дан). Потом выбираешь, до какой дошёл, и все ступени до неё записываются как твои достижения.'));
  for (const p of S.presets || []) {
    const sel = el('select', { class: 'prestep', title: 'До какой ступени дошёл' }, ...p.steps.map((s, i) => el('option', { value: String(i) }, s)));
    box.append(el('div', { class: 'preitem' }, el('b', {}, p.name), el('span', { class: 'dim' }, ` · ${brName(p.branch)} · ${p.steps.length} ступеней`),
      el('div', { class: 'rowf' }, el('span', { class: 'dim' }, 'Дошёл до:'), sel,
        el('button', { class: 'preapply', own: 1, onclick: async () => {
          const r = await window.api.preApply(p.id, Number(sel.value));
          if (!r.ok) { msg(note, r); window.playSound('error'); return; }
          window.playSound('event_saved'); await afterChange();
        } }, 'Записать'),
        el('button', { class: 'predel', own: 1, onclick: async () => {
          const r = await window.api.preRemove(p.id);
          if (!r.ok) { msg(note, r); return; }
          await afterChange();
        } }, 'Удалить пресет'))));
  }
  const name = el('input', { type: 'text', maxLength: 40, placeholder: 'Название, например: Дзюдо', id: 'pre-name' });
  const branch = el('select', { id: 'pre-branch', title: 'Ветка' }, ...S.branches.map((b) => el('option', { value: b.id }, b.name)));
  const steps = el('textarea', { id: 'pre-steps', rows: 4, placeholder: 'Ступени по одной в строке, от младшей к старшей: 6 кю, 5 кю, 1 дан' });
  box.append(el('div', { class: 'preform' }, el('div', { class: 'rowf' }, name, branch), steps,
    el('div', { class: 'rowf' }, el('button', { class: 'primary', id: 'pre-add', own: 1, onclick: async () => {
      const r = await window.api.preAdd({ name: name.value, branch: branch.value, steps: steps.value });
      if (!r.ok) { msg(note, r); window.playSound('error'); return; }
      window.playSound('event_saved'); await afterChange();
    } }, 'Создать пресет'))), note);
  return box;
}

/* ---------- свои достижения до старта (мастер и «Древо») ---------- */
function achievementsPanel(afterChange) {
  const note = el('div', { class: 'msg', role: 'status' });
  const title = el('input', { type: 'text', maxLength: 60, placeholder: 'Например: Дзюдо, 2 дан', id: 'ach-title' });
  const branch = el('select', { id: 'ach-branch', title: 'Ветка' }, ...S.branches.map((b) => el('option', { value: b.id }, b.name)));
  const mine = S.nodes.filter((n) => n.custom);
  const addBtn = el('button', { class: 'primary', id: 'ach-add', own: 1, onclick: async () => {
    const r = await window.api.achAdd({ branch: branch.value, title: title.value });
    if (!r.ok) { msg(note, r); window.playSound('error'); return; }
    window.playSound('event_saved');
    await afterChange();
  } }, 'Добавить своё');
  return el('div', { class: 'ach' },
    el('h3', {}, 'СВОИ ДОСТИЖЕНИЯ ДО СТАРТА'),
    el('p', { class: 'dim' }, 'Пояс, разряд или стиль, которых нет в списке выше. Это запись в ветке: опыта она не даёт и дерево не открывает.'),
    el('div', { class: 'rowf' }, title, branch, addBtn),
    note,
    mine.length ? el('ul', { class: 'achlist' }, ...mine.map((n) => el('li', {}, `${n.title} · ${S.branches.find((b) => b.id === n.branch).name}`))) : '');
}

/* ---------- мастер ---------- */
function openWizard(step) {
  const items = {};
  for (const b of S.branches) items[b.id] = { on: b.on, name: b.name };
  WZ = { step, name: S.profile.name, sig: S.profile.sig, photo: S.profile.photo, items, main: S.branches.find((b) => b.main).id, picked: new Set(), calibrated: 0, pathId: null };
  if (!$('wiz').open) $('wiz').showModal();
  if (step === 0) window.playSound('welcome');
  wzRender();
}

const wzErr = (t) => { const e = $('wz-err'); if (e) e.textContent = t || ''; };

async function wzFinishFlag() {
  if (!S.onboarding.done) await window.api.wizDone();
  await loadRpg();
}
async function wzExit() { // выйти в любой момент: применённое остаётся, текущий шаг не применяется
  $('wiz').close();
  await wzFinishFlag();
}

// Шаг применяется по «Далее». Возвращает текст ошибки или '' при успехе.
async function wzApply(step) {
  if (step === 1) {
    const r = await window.api.profSet({ name: WZ.name, sig: WZ.sig, photo: WZ.photo });
    return r.ok ? '' : r.message;
  }
  if (step === 2) {
    const r = await window.api.brSet({ main: WZ.main, items: WZ.items });
    return r.ok ? '' : r.message;
  }
  if (step === 3 && WZ.picked.size) {
    const r = await window.api.rpgCalibrate([...WZ.picked]);
    if (r.ok) WZ.calibrated = WZ.picked.size;
    return r.ok ? '' : r.message;
  }
  return '';
}

function wzRender() {
  const st = WZ.step, B = $('wz-body'), last = st === WSTEPS.length - 1;
  $('wz-dots').replaceChildren(...WSTEPS.map((n, i) => el('i', { class: `${i < st ? 'on' : ''} ${i === st ? 'cur' : ''}`, title: n })));
  $('wz-back').hidden = st === 0 || last;
  $('wz-skip').hidden = st === 0 || last;
  $('wz-exit').hidden = last;
  $('wz-next').textContent = st === 0 ? 'Начать' : last ? 'Открыть «Сегодня»' : 'Далее';
  B.replaceChildren();
  if (st === 0) {
    B.append(el('h2', {}, 'Создание персонажа'),
      el('p', { class: 'lead' }, 'Пять коротких шагов, около двух минут. Любой шаг можно пропустить, из мастера можно выйти в любой момент: уже сохранённое останется, остальное настроишь позже.'),
      el('div', { class: 'steps one' },
        el('div', {}, el('h4', {}, 'Персонаж'), el('p', {}, 'Имя, фото и подпись под именем.')),
        el('div', {}, el('h4', {}, 'Ветки'), el('p', {}, 'Какие ветки включить, как назвать, какая главная.')),
        el('div', {}, el('h4', {}, 'Калибровка'), el('p', {}, 'Что ты уже освоил до старта: пояса и даны. Освоенное не даёт опыта, но открывает путь дальше.')),
        el('div', {}, el('h4', {}, 'Путь'), el('p', {}, 'Свой первый Путь из навыков: они лягут на Древо.'))),
      el('p', { class: 'dim' }, 'Школа-медальон и подключение Яндекс Календаря появятся в мастере в одной из следующих версий.'));
  } else if (st === 1) {
    const ava = el('span', { class: 'avatar big' });
    const paint = () => paintAvatar(ava, { name: WZ.name, photo: WZ.photo });
    paint();
    const file = el('input', { type: 'file', accept: 'image/jpeg,image/png', hidden: true });
    file.onchange = async () => {
      const f = file.files[0]; file.value = '';
      try { WZ.photo = await readPhoto(f); wzErr(''); paint(); } catch (e) { wzErr(e.message); }
    };
    const name = el('input', { type: 'text', id: 'wz-name', maxLength: 30, value: WZ.name });
    name.oninput = () => { WZ.name = name.value; if (!WZ.photo) paint(); };
    const sig = el('input', { type: 'text', id: 'wz-sig', maxLength: 70, value: WZ.sig });
    sig.oninput = () => { WZ.sig = sig.value; };
    B.append(el('h2', {}, 'Персонаж'), el('p', { class: 'lead' }, 'Так ты будешь выглядеть в шапке.'),
      el('div', { class: 'profrow' }, ava, el('div', {},
        el('button', { type: 'button', onclick: () => file.click() }, 'Выбрать фото…'), ' ',
        el('button', { type: 'button', onclick: () => { WZ.photo = ''; paint(); } }, 'Убрать фото'),
        el('div', { class: 'dim' }, 'JPG или PNG, уменьшается до 256 px и хранится только здесь.'), file)),
      el('label', { htmlFor: 'wz-name' }, 'Имя'), name,
      el('label', { htmlFor: 'wz-sig' }, 'Подпись под именем (пояса, даны, звание — что захочешь)'), sig, el('div', { class: 'msg', id: 'wz-err', role: 'status' }));
  } else if (st === 2) {
    B.append(el('h2', {}, 'Ветки'), el('p', { class: 'lead' }, 'Галочка — ветка включена. Название можно поменять, суть остаётся. Звезда — главная ветка: она открывается первой.'));
    for (const b of S.branches) {
      const on = el('input', { type: 'checkbox', checked: WZ.items[b.id].on, title: 'Включена' });
      const nm = el('input', { type: 'text', maxLength: 24, value: WZ.items[b.id].name, title: `Название ветки (исходное: ${b.base})` });
      const star = el('input', { type: 'radio', name: 'wz-main', checked: WZ.main === b.id, title: 'Главная ветка' });
      on.onchange = () => { WZ.items[b.id].on = on.checked; wzErr(''); };
      nm.oninput = () => { WZ.items[b.id].name = nm.value; };
      star.onchange = () => { WZ.main = b.id; };
      B.append(el('div', { class: 'wzbr' }, on, el('div', {}, nm, el('small', {}, `исходное название: ${b.base}`)), el('label', { class: 'star' }, star, ' ★')));
    }
    B.append(el('div', { class: 'msg', id: 'wz-err', role: 'status' }));
  } else if (st === 3) {
    B.append(el('h2', {}, 'Калибровка'), el('p', { class: 'lead' }, 'Здесь пусто, пока ты сам не запишешь, что освоил до старта: любой пояс, разряд, навык — своими словами, в любую ветку. Если идёшь путём айкидо и иайдо, включи готовый шаблон: в нём пояса и даны уже расписаны, останется отметить свои. Освоенное опыта не даёт.'));
    B.append(templatesPanel(async () => { await refreshState(); const ids = new Set(S.nodes.map((n) => n.id)); WZ.picked.forEach((id) => { if (!ids.has(id)) WZ.picked.delete(id); }); wzRender(); }));
    const roots = S.nodes.filter((n) => n.kind === 'root');
    for (const b of S.branches) {
      const rs = roots.filter((r) => r.branch === b.id);
      if (!rs.length) continue;
      B.append(el('h3', {}, b.name.toUpperCase()));
      for (const r of rs) {
        const done = r.status === 'mastered';
        const cb = el('input', { type: 'checkbox', checked: done, disabled: done });
        cb.onchange = () => (cb.checked ? WZ.picked.add(r.id) : WZ.picked.delete(r.id));
        B.append(el('label', { class: 'inl' }, cb, ` ${r.title} `, done ? el('span', { class: 'dim' }, r.custom ? '(своё, освоено)' : '(освоено)') : ''), el('br'));
      }
    }
    B.append(presetsPanel(async () => { await refreshState(); wzRender(); }), achievementsPanel(async () => { await refreshState(); wzRender(); }));
    B.append(el('div', { class: 'msg', id: 'wz-err', role: 'status' }));
  } else if (st === 4) {
    B.append(el('h2', {}, 'Свой Путь'),
      el('p', { class: 'lead' }, 'Путь — цель, разложенная на навыки: они лягут на Древо в свои ветки и будут открываться по твоим условиям. Собери первый Путь сам: добавь дисциплину, в неё — навыки. Шаг можно пропустить: конструктор и нейросеть живут на вкладке «Пути».'));
    const note = el('div', { class: 'msg', role: 'status' });
    const wizAfter = async () => { await refreshState(); wzRender(); };
    const p = S.paths.find((x) => x.id === WZ.pathId);
    if (!p) {
      const name = el('input', { type: 'text', maxLength: 60, placeholder: 'Название Пути, например: Испанский к лету', id: 'wz-path-name' });
      B.append(el('div', { class: 'rowf' }, name, el('button', { class: 'primary', id: 'wz-path-add', own: 1, onclick: async () => {
        const r = await window.api.pathCreate(name.value);
        if (!r.ok) { msg(note, r); window.playSound('error'); return; }
        window.playSound('event_saved');
        WZ.pathId = r.id;
        await wizAfter();
      } }, 'Создать Путь')));
      if (S.paths.length) B.append(el('p', { class: 'dim' }, `У тебя уже ${S.paths.length} ${pl(S.paths.length, 'Путь', 'Пути', 'Путей')} — править их можно на вкладке «Пути». Здесь собирается новый.`));
    } else {
      B.append(el('h3', {}, p.name), pathEditor(p, note, { rerender: wzRender, after: wizAfter }));
    }
    B.append(note);
    B.append(el('div', { class: 'msg', id: 'wz-err', role: 'status' }));
  } else {
    const p = S.profile, main = S.branches.find((b) => b.main), on = S.branches.filter((b) => b.on);
    const mine = WZ.pathId ? S.paths.find((x) => x.id === WZ.pathId) : null;
    B.append(el('h2', {}, 'Готово'),
      el('p', { class: 'lead' }, 'Персонаж создан. Всё это можно поменять позже: имя и подпись — по нажатию на имя в шапке, мастер — на вкладке «О приложении».'),
      el('div', { class: 'pcard' }, avatar(p, true), el('div', {},
        el('h2', {}, p.name || 'Без имени'), el('div', { class: 'dim' }, p.sig),
        el('div', { class: 'sum' }, `Главная ветка: ${main.name}`, el('br'), `Ветки: ${on.map((b) => b.name).join(', ')}`, el('br'),
          `Освоено до старта: ${S.nodes.filter((n) => n.kind === 'root' && n.status === 'mastered').length} из ${S.nodes.filter((n) => n.kind === 'root').length}`,
          ...(mine ? [el('br'), `Свой Путь: «${mine.name}» — ${mine.nodes} ${pl(mine.nodes, 'навык', 'навыка', 'навыков')}`] : [])))));
  }
}

$('wz-next').onclick = async () => {
  const st = WZ.step;
  if (st === WSTEPS.length - 1) { $('wiz').close(); window.playSound('wizard_done'); await wzFinishFlag(); showTab('today'); return; }
  if (st === 1 && !(WZ.name || '').trim()) { wzErr('Введи имя или нажми «Пропустить шаг».'); return; }
  if (st === 2 && !Object.values(WZ.items).some((v) => v.on)) { wzErr('Включи хотя бы одну ветку или нажми «Пропустить шаг».'); return; }
  const err = await wzApply(st);
  if (err) { wzErr(err); window.playSound('error'); return; }
  if (st >= 1 && st <= 3) await refreshState();
  WZ.step++;
  wzRender();
};
$('wz-back').onclick = () => { if (WZ.step > 0) { WZ.step--; wzRender(); } };
$('wz-skip').onclick = () => { if (WZ.step < WSTEPS.length - 1) { WZ.step++; wzRender(); } };
$('wz-exit').onclick = wzExit;
$('wiz').addEventListener('cancel', (e) => { e.preventDefault(); wzExit(); }); // Esc = выйти из мастера
$('who').onclick = () => openWizard(1);
window.api.version().then((v) => { $('ver').textContent = `v${v}`; });
$('help').onclick = async () => {
  const r = await window.api.openGuide();
  if (r.ok) return;
  const b = $('help'), was = b.textContent;
  b.textContent = '!'; b.title = r.message;
  setTimeout(() => { b.textContent = was; }, 3000);
};

// Обновить состояние, не трогая открытый экран мастера (после «Далее» данные нужны на следующих шагах и в шапке).
async function refreshState() {
  S = await window.api.rpgState();
  renderLevel();
}

// Вызывается после каждой загрузки состояния: при первом запуске открывает «О приложении» и мастер поверх.
window.onboardCheck = () => {
  if (wizardShown || S.onboarding.done) return;
  wizardShown = true;
  showTab('start');
  openWizard(0);
};

// Запуск: подписка на изменения и первая загрузка состояния.
window.api.onChanged(loadRpg);
loadRpg();
