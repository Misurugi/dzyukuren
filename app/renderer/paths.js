'use strict';
// Вкладка «Пути»: создание Пути через нейросеть (штатно — через чат, в экспертном режиме — по API), предпросмотр, установленные Пути и их дела.
// Текст нейросети и пользователя вставляется только через textContent (функция el из app.js). Проверку ответа делает главный процесс.

let AI = null;                                   // настройки нейросети по API: { cfg, hasKey, canEncrypt, providers }, грузятся при показе вкладки и «Эксперта»
const draft = { request: '', answer: '', record: null, tab: 'disc', convertHint: false, send: null, note: null, sendNote: null }; // черновик живёт, пока открыто окно: уход с вкладки его не стирает
const ui = { form: null, create: '' };           // открытая форма навыка { pathId, discIdx, key|null } и черновик названия ручного Пути
const branchName = (id) => (S.branches.find((b) => b.id === id) || {}).name || id;
const pl = (n, one, few, many) => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many; };
const apiReady = () => !!(S.expert.on && AI && AI.cfg.enabled && AI.hasKey);

async function loadAi() { try { AI = await window.api.aiGet(); } catch (e) { AI = null; } return AI; }

// Сообщения живут в черновике: экран перерисовывается при любом изменении данных, и без этого подсказка исчезала бы под руками
const say = (r) => { draft.note = r; const b = $('pt-note'); if (b) msg(b, r); };
const saySend = (r) => { draft.sendNote = r; const b = $('pt-sendnote'); if (b) msg(b, r); };

async function copyText(text, okText) {
  const r = await window.api.clipWrite(text);
  say(r.ok ? { ok: true, message: okText } : r);
  if (r.ok) window.playSound('click');
}

function renderPaths() {
  const w = wrap('v-paths', el('h2', {}, 'Пути'),
    el('p', { class: 'dim' }, 'Путь — набор дисциплин с навыками для дерева и разовыми делами. Собери Путь сам из навыков или опиши цель нейросети и добавь её план одним нажатием. Навыки Пути появятся в ветках «Древа»; освоенное не теряется, если Путь убрать.'));
  w.append(autoCard());
  w.append(manualCard());
  w.append(createCard());
  w.append(el('h3', {}, 'УСТАНОВЛЕННЫЕ ПУТИ'));
  if (!S.paths.length) w.append(el('div', { class: 'empty' }, 'Пока нет ни одного Пути.'));
  S.paths.forEach((p) => w.append(pathCard(p)));
}

// Ручное создание: пустой Путь с названием, навыки добавляются в карточке Пути ниже.
function manualCard() {
  const card = el('div', { class: 'card' }, el('h3', {}, 'СОЗДАТЬ ПУТЬ ВРУЧНУЮ'));
  const inp = el('input', { type: 'text', id: 'pt-manual-name', maxLength: 60, placeholder: 'Название Пути, например: Испанский к лету' });
  inp.value = ui.create;
  inp.oninput = () => { ui.create = inp.value; };
  const note = el('div', { class: 'msg', role: 'status' });
  card.append(
    el('p', { class: 'dim' }, 'Путь без нейросети: название, дальше в карточке Пути добавишь дисциплины и навыки.'),
    el('div', { class: 'rowf' }, inp, el('button', { class: 'primary', id: 'pt-manual-add', own: 1, onclick: async () => {
      const r = await window.api.pathCreate(inp.value);
      if (!r.ok) { msg(note, r); window.playSound('error'); return; }
      window.playSound('event_saved');
      ui.create = '';
      await reload();
    } }, 'Создать Путь')), note);
  return card;
}

function createCard() {
  const card = el('div', { class: 'card ptnew' }, el('h3', {}, 'СОЗДАТЬ ПУТЬ ЧЕРЕЗ НЕЙРОСЕТЬ'));
  const note = el('div', { class: 'msg', role: 'status', id: 'pt-note' });
  if (draft.note) msg(note, draft.note);
  const api = apiReady();

  const req = el('textarea', { id: 'pt-request', rows: 3, maxLength: 2000, placeholder: 'Что хочешь освоить? Например: выучить испанский с нуля за полгода и начать ходить на танго' });
  req.value = draft.request;
  req.oninput = () => { draft.request = req.value; };
  card.append(el('label', { class: 'dim', htmlFor: 'pt-request' }, api ? '1. Опиши цель, нейросеть ответит сама' : '1. Опиши цель и скопируй запрос'), req);

  const row = el('div', { class: 'rowf' });
  row.append(el('button', { class: api ? '' : 'primary', id: 'pt-copy', own: 1, onclick: async () => {
    const r = await window.api.pathPrompt(draft.request);
    if (!r.ok) { say(r); window.playSound('error'); return; }
    await copyText(r.text, 'Запрос скопирован. Вставь его в чат с нейросетью, а ответ целиком — в поле ниже.');
  } }, 'Скопировать запрос'));
  if (api) {
    row.append(el('button', { class: 'primary', id: 'pt-ask', own: 1, onclick: async () => {
      const r = await window.api.pathPrompt(draft.request);
      if (!r.ok) { say(r); window.playSound('error'); return; }
      draft.send = { kind: 'new', text: draft.request, prompt: r.text };
      renderPaths();
    } }, 'Спросить нейросеть (API)'));
  }
  card.append(row);
  if (draft.send) card.append(sendBox());

  const ans = el('textarea', { id: 'pt-answer', rows: 6, placeholder: 'Сюда вставь ответ нейросети целиком (JSON). Пояснения вокруг него не мешают.' });
  ans.value = draft.answer;
  ans.oninput = () => { draft.answer = ans.value; draft.record = null; };
  card.append(el('label', { class: 'dim', htmlFor: 'pt-answer' }, '2. Вставь ответ и проверь'), ans);
  const row2 = el('div', { class: 'rowf' }, el('button', { class: 'primary', id: 'pt-check', own: 1, onclick: () => checkAnswer(note) }, 'Проверить ответ'));
  if (draft.convertHint) {
    row2.append(el('button', { id: 'pt-convert', own: 1, onclick: async () => {
      const r = await window.api.pathConvertPrompt(draft.answer);
      if (!r.ok) { say(r); return; }
      await copyText(r.text, 'Запрос на преобразование скопирован: отправь его той же нейросети и вставь новый ответ.');
    } }, 'Скопировать запрос на преобразование'));
    if (api) row2.append(el('button', { id: 'pt-convert-api', own: 1, onclick: () => { draft.send = { kind: 'convert', text: draft.answer, prompt: null }; renderPaths(); } }, 'Преобразовать через API'));
  }
  card.append(row2, note);
  if (draft.record) card.append(previewBox(draft.record, note));
  return card;
}

// Перед отправкой по API показываем всё, что уйдёт: адрес, модель и полный текст запроса (REQ-7.6).
function sendBox() {
  const s = draft.send;
  const host = AI && AI.cfg ? AI.cfg.url : '';
  const ta = el('textarea', { id: 'pt-sendtext', rows: 8, readOnly: true });
  ta.value = s.prompt || 'Запрос на преобразование будет собран из вставленного ответа.';
  if (s.kind === 'convert' && !s.prompt) window.api.pathConvertPrompt(s.text).then((r) => { if (r.ok) ta.value = r.text; });
  const note = el('div', { class: 'msg', role: 'status', id: 'pt-sendnote' });
  if (draft.sendNote) msg(note, draft.sendNote);
  return el('div', { class: 'sendbox' },
    el('p', {}, el('b', {}, 'Что уйдёт в нейросеть. '), `Только этот текст, на ${host}, модель «${AI && AI.cfg ? AI.cfg.model : ''}». Фото, журнал, события и профиль не отправляются.`),
    ta,
    el('div', { class: 'rowf' },
      el('button', { class: 'primary', id: 'pt-send', own: 1, onclick: async (e) => {
        const b = e.target; b.disabled = true; saySend({ ok: true, message: 'Жду ответ нейросети…' });
        const r = await window.api.aiAsk(s.kind, s.text);
        b.disabled = false;
        if (!r.ok) { saySend(r); window.playSound('error'); return; }
        draft.send = null; draft.sendNote = null; draft.answer = r.text; draft.record = null; draft.convertHint = false;
        renderPaths();
        await checkAnswer($('pt-note'));
      } }, 'Отправить'),
      el('button', { id: 'pt-send-cancel', own: 1, onclick: () => { draft.send = null; draft.sendNote = null; renderPaths(); } }, 'Отмена')), note);
}

async function checkAnswer(note) {
  const r = await window.api.pathCheck(draft.answer);
  if (!r.ok) {
    draft.record = null; draft.convertHint = !!r.needConvert;
    renderPaths();
    say(r); window.playSound('error');
    return;
  }
  draft.record = r.record; draft.convertHint = false; draft.tab = 'disc';
  renderPaths();
  say({ ok: true, message: 'Ответ принят. Посмотри предпросмотр и добавь Путь, если всё верно.' });
}

function previewBox(rec, note) {
  const tabs = el('div', { class: 'ptabs' },
    ...[['disc', `Дисциплины (${rec.disciplines.length})`], ['tasks', `Список дел (${rec.tasks.length})`]].map(([k, label]) =>
      el('button', { class: draft.tab === k ? 'on' : '', 'data-k': k, own: 1, onclick: () => { draft.tab = k; renderPaths(); } }, label)));
  const body = el('div', { class: 'ptbody' });
  if (draft.tab === 'disc') {
    for (const d of rec.disciplines) {
      body.append(el('h4', {}, `${d.name} · ${branchName(d.branch)}`));
      body.append(el('ul', { class: 'ptnodes' }, ...d.nodes.map((n) => el('li', {}, el('b', {}, n.title), el('span', { class: 'dim' }, ` · ${n.xp} XP · ${n.cond.text}`),
        n.parents.length ? el('span', { class: 'dim' }, ` · после: ${n.parents.map((k) => (d.nodes.find((x) => x.key === k) || {}).title).join(', ')}`) : ''))));
    }
  } else {
    body.append(rec.tasks.length ? el('ul', { class: 'ptnodes' }, ...rec.tasks.map((t) => el('li', {}, t))) : el('div', { class: 'dim' }, 'Нейросеть не предложила разовых дел.'));
  }
  return el('div', { class: 'ptprev', id: 'pt-preview' },
    el('h4', {}, `Предпросмотр: ${rec.name}`),
    rec.assumptions.length ? el('div', { class: 'ptassume' }, el('b', {}, 'Допущения нейросети: '), rec.assumptions.join('; ')) : '',
    el('div', { class: 'ptwarn' }, 'Узлы, рекомендации и целевые значения придумала нейросеть: сверь со специалистом, особенно если это здоровье, нагрузки или деньги.'),
    tabs, body,
    el('div', { class: 'rowf' },
      el('button', { class: 'primary', id: 'pt-add', own: 1, onclick: async () => {
        const r = await window.api.pathAdd(draft.answer);
        if (!r.ok) { say(r); window.playSound('error'); return; }
        window.playSound('event_saved');
        draft.note = null; draft.request = ''; draft.answer = ''; draft.record = null; draft.convertHint = false;
        await reload();
      } }, 'Добавить Путь'),
      el('button', { id: 'pt-cancel', own: 1, onclick: () => { draft.record = null; renderPaths(); } }, 'Отмена')));
}

function pathCard(p) {
  const note = el('div', { class: 'msg', role: 'status' });
  const done = p.tasks.filter((t) => t.done).length;
  const card = el('div', { class: 'card ptcard', id: `path-${p.id}` },
    el('div', { class: 'ttl' }, el('b', {}, p.name), el('span', { class: 'dim' }, `${p.disciplines.length} ${pl(p.disciplines.length, 'дисциплина', 'дисциплины', 'дисциплин')} · ${p.nodes} ${pl(p.nodes, 'навык', 'навыка', 'навыков')} · дел ${done} из ${p.tasks.length}`)));
  card.append(pathEditor(p, note, { rerender: renderPaths, after: reload }));
  if (p.assumptions.length) card.append(el('details', {}, el('summary', {}, 'Допущения нейросети'), el('ul', { class: 'ptnodes' }, ...p.assumptions.map((a) => el('li', {}, a)))));
  card.append(el('h4', {}, 'Дела'));
  const list = el('div', { class: 'pttasks' });
  p.tasks.forEach((t) => list.append(el('div', { class: `pttask${t.done ? ' done' : ''}` },
    el('label', { class: 'inl' }, el('input', { type: 'checkbox', checked: t.done, onchange: async () => { const r = await window.api.pathTaskToggle(p.id, t.id); msg(note, r); if (r.ok) await reload(); } }), ` ${t.t}`),
    el('button', { class: 'ghost taskdel', title: 'Удалить дело', own: 1, onclick: async () => { const r = await window.api.pathTaskRemove(p.id, t.id); msg(note, r); if (r.ok) await reload(); } }, '×'))));
  if (!p.tasks.length) list.append(el('div', { class: 'dim' }, 'Дел пока нет.'));
  card.append(list);
  const inp = el('input', { type: 'text', maxLength: 120, placeholder: 'Новое дело', class: 'taskin' });
  card.append(el('div', { class: 'rowf' }, inp, el('button', { class: 'taskadd', own: 1, onclick: async () => {
    const r = await window.api.pathTaskAdd(p.id, inp.value); msg(note, r); if (r.ok) { inp.value = ''; await reload(); } else window.playSound('error');
  } }, 'Добавить дело')));
  const del = el('button', { class: 'pathdel', own: 1 }, 'Убрать Путь');
  let armed = false;
  del.onclick = async () => {
    if (!armed) { armed = true; del.textContent = 'Точно убрать? Освоенное сохранится'; return; }
    const r = await window.api.pathRemove(p.id); msg(note, r); if (r.ok) await reload();
  };
  card.append(el('div', { class: 'rowf' }, del), note);
  return card;
}

/* ---------- конструктор Пути: дисциплины и навыки. Общий для вкладки «Пути» и шага мастера ---------- */
// ctx: { rerender } — перерисовать экран (форма открылась/закрылась), { after } — данные изменились: состояние и перерисовка
function pathEditor(p, note, ctx) {
  const box = el('div', { class: 'ptedit' });
  box.dataset.path = p.id;
  const list = el('div', { class: 'ptlist' },
    el('div', { class: 'hier dim' },
      el('div', {}, el('b', {}, 'Путь'), ' — цель. Внутри — до 5 дисциплин.'),
      el('div', { class: 'h2' }, el('b', {}, 'Дисциплина'), ' — направление внутри цели, привязана к ветке Древа.'),
      el('div', { class: 'h3' }, el('b', {}, 'Навык'), ' — узел на Древе: открывается по условию и даёт опыт.')));
  p.disciplines.forEach((d, di) => list.append(discBlock(p, d, di, note, ctx)));
  if (!p.disciplines.length) list.append(el('div', { class: 'dim' }, 'Дисциплин пока нет: добавь первую, в неё лягут навыки.'));
  if (p.disciplines.length < 5) list.append(discAddForm(p, note, ctx));
  box.append(list, el('div', { class: 'ptmap' }, pathMap(p, note, ctx))); // карта справа от списка (решение Athos 18.11.2026)
  return box;
}

function discAddForm(p, note, ctx) {
  const name = el('input', { type: 'text', maxLength: 60, placeholder: 'Новая дисциплина', class: 'discin' });
  const branch = el('select', { title: 'Ветка дерева' }, ...S.branches.map((b) => el('option', { value: b.id }, b.name)));
  return el('div', { class: 'rowf' }, name, branch, el('button', { class: 'discadd', own: 1, onclick: async () => {
    const r = await window.api.pathDiscAdd(p.id, { name: name.value, branch: branch.value });
    msg(note, r);
    if (r.ok) await ctx.after(); else window.playSound('error');
  } }, '+ Дисциплина'));
}

function discBlock(p, d, di, note, ctx) {
  const box = el('div', { class: 'disc' });
  box.dataset.disc = String(di);
  const del = el('button', { class: 'ghost discdel', title: 'Удалить дисциплину с навыками', own: 1 }, '×');
  let armed = false;
  del.onclick = async () => {
    if (!armed) { armed = true; del.textContent = d.nodes.length ? `Навыков: ${d.nodes.length}. Точно?` : 'Точно?'; return; }
    const r = await window.api.pathDiscRemove(p.id, di);
    msg(note, r);
    if (r.ok) { ui.form = null; await ctx.after(); }
  };
  box.append(el('div', { class: 'discttl' }, el('b', {}, d.name), el('span', { class: 'dim' }, ` · ${branchName(d.branch)} · ${d.nodes.length} ${pl(d.nodes.length, 'навык', 'навыка', 'навыков')}`), del));
  d.nodes.forEach((n) => box.append(nodeRow(p, d, di, n, note, ctx)));
  if (ui.form && ui.form.pathId === p.id && ui.form.discIdx === di) {
    const editing = ui.form.key ? d.nodes.find((x) => x.key === ui.form.key) || null : null;
    box.append(nodeForm(p, d, di, editing, note, ctx));
  } else if (p.disciplines.reduce((a, x) => a + x.nodes.length, 0) < 60) {
    box.append(el('div', { class: 'rowf' }, el('button', { class: 'ghost', own: 1, onclick: () => { ui.form = { pathId: p.id, discIdx: di, key: null }; ctx.rerender(); } }, '+ Навык')));
  }
  return box;
}

const nodeStatusOf = (p, key) => ((S.nodes.find((x) => x.id === `${p.id}.${key}`) || {}).status) || null;

function nodeRow(p, d, di, n, note, ctx) {
  const mastered = nodeStatusOf(p, n.key) === 'mastered';
  const edit = el('button', { class: 'ghost', title: 'Править навык', own: 1, onclick: () => { ui.form = { pathId: p.id, discIdx: di, key: n.key }; ctx.rerender(); } }, '✎');
  const del = el('button', { class: 'ghost nodedel', title: 'Удалить навык', own: 1 }, '×');
  let armed = false;
  del.onclick = async () => {
    if (!armed) { armed = true; del.textContent = mastered ? 'Освоен: его XP сгорит. Точно?' : 'Точно?'; return; }
    const r = await window.api.pathNodeRemove(p.id, di, n.key);
    msg(note, r);
    if (r.ok) { ui.form = null; await ctx.after(); }
  };
  const row = el('div', { class: 'ndrow draggable', title: 'Тяни на карту: на навык — связь, на дисциплину — перенос' },
    el('span', {}, el('b', {}, n.title), el('span', { class: 'dim' }, ` · ${n.xp} XP · ${n.cond.text}`),
      n.parents.length ? el('span', { class: 'dim' }, ` · после: ${n.parents.map((k) => (d.nodes.find((x) => x.key === k) || {}).title || k).join(', ')}`) : '',
      mastered ? el('span', { class: 'dim' }, ' · освоен') : ''),
    el('span', { class: 'ndbtns' }, edit, del));
  row.dataset.id = n.key;
  row.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button') || e.target.closest('input')) return;
    const svgEl = row.closest('.ptedit').querySelector('.pvmap');
    if (svgEl) mapDragFrom(e, svgEl, p, { d, di, s: n }, note, ctx, row);
  });
  return row;
}

// Форма навыка: создание (node = null) и правка. Условие читается как фраза; текст на Древо заполняется сам,
// пока человек его не трогал. Ошибки показываются у того поля, которое не так.
function nodeForm(p, d, di, node, note, ctx) {
  const c0 = node ? node.cond : { type: 'once', text: '' };
  let type = c0.type;
  const vals = {
    need: c0.need ?? 10,
    unit: (c0.type === 'sum' || c0.type === 'record') ? c0.unit : 'раз',
    sn: c0.type === 'streak' ? c0.n : 7,
    sunit: c0.type === 'streak' ? c0.unit : 'day',
    winU: c0.window ? c0.window.unit : '',
    winN: c0.window ? c0.window.n : 30,
  };
  const title = el('input', { type: 'text', class: 'ndtitle', maxLength: 80, placeholder: 'Название навыка', value: node ? node.title : '' });
  const xp = el('input', { type: 'number', min: '0', max: '1000', step: '10', title: 'Опыт за освоение', value: String(node ? node.xp : 50) });
  const text = el('input', { type: 'text', class: 'ndtext', maxLength: 400, value: c0.text || '' });
  let textDirty = !!node; // у существующего навыка текст уже свой; у нового заполняем сами, пока человек не вмешался
  const autoHint = el('span', { class: 'dim' }, 'заполнено само, можно править');
  text.oninput = () => { textDirty = true; autoHint.hidden = true; };
  const autoText = () => {
    if (type === 'once') return 'Отметить выполненным';
    if (type === 'sum') return `Накопить ${vals.need} ${vals.unit}${vals.winU ? ` за ${vals.winN} ${vals.winU === 'day' ? 'дней' : 'месяцев'}` : ''}`;
    if (type === 'streak') return `${vals.sn} ${vals.sunit === 'day' ? 'дней' : vals.sunit === 'week' ? 'недель' : 'месяцев'} подряд`;
    return `Достичь ${vals.need} ${vals.unit} за один подход`;
  };
  const syncText = () => { if (!textDirty) text.value = autoText(); };

  const rows = {};
  const num = (get, set, opts = {}) => {
    const i = el('input', { type: 'number', ...opts });
    i.value = String(get());
    i.oninput = () => { set(Number(i.value)); syncText(); };
    return i;
  };
  const txt = (get, set, opts = {}) => {
    const i = el('input', { type: 'text', ...opts });
    i.value = get();
    i.oninput = () => { set(i.value); syncText(); };
    return i;
  };
  const sel = (get, set, pairs) => {
    const s = el('select', {}, ...pairs.map(([v, t]) => el('option', { value: v }, t)));
    s.value = get();
    s.onchange = () => { set(s.value); paint(); };
    return s;
  };
  const needI = num(() => vals.need, (v) => { vals.need = v; }, { min: '1', step: '1', title: 'Сколько' });
  const unitI = txt(() => vals.unit, (v) => { vals.unit = v; }, { maxLength: 16, placeholder: 'раз', title: 'Единица (раз, слов, км…)' });
  const winUS = sel(() => vals.winU, (v) => { vals.winU = v; }, [['', 'без окна'], ['day', 'за N дней'], ['month', 'за N месяцев']]);
  const winNI = num(() => vals.winN, (v) => { vals.winN = v; }, { min: '1', max: '120', step: '1', title: 'Длина окна' });
  const snI = num(() => vals.sn, (v) => { vals.sn = v; }, { min: '2', max: '3650', step: '1', title: 'Длина серии' });
  const sunitS = sel(() => vals.sunit, (v) => { vals.sunit = v; syncText(); }, [['day', 'дней'], ['week', 'недель'], ['month', 'месяцев']]);
  const needR = num(() => vals.need, (v) => { vals.need = v; }, { min: '1', step: '1', title: 'Сколько' });
  const unitR = txt(() => vals.unit, (v) => { vals.unit = v; }, { maxLength: 16, placeholder: 'раз', title: 'Единица (раз, слов, км…)' });
  const winNBox = el('span', { class: 'ndwin' }, winNI);

  const group = `ndtype-${p.id}-${di}`;
  const row = (t, ...parts) => {
    const r = el('input', { type: 'radio', name: group, value: t });
    r.checked = type === t;
    r.onchange = () => { type = t; paint(); };
    const lab = el('label', { class: 'ndphrase' }, r, ...parts);
    rows[t] = { r, lab, parts };
    return lab;
  };
  const box = el('div', { class: 'ndtypes' },
    el('div', { class: 'dim' }, 'Навык осваивается, когда:'),
    row('once', ' отмечу его выполненным'),
    row('sum', ' накоплю ', needI, ' ', unitI, ' ', winUS, ' ', winNBox),
    row('streak', ' сделаю ', snI, ' ', sunitS, ' подряд'),
    row('record', ' достигну ', needR, ' ', unitR, ' за один подход'));

  function paint() {
    for (const [t, o] of Object.entries(rows)) {
      o.lab.classList.toggle('ndoff', t !== type);
      o.lab.querySelectorAll('input[type=number], input[type=text], select').forEach((i) => { i.disabled = t !== type; });
    }
    winNBox.hidden = !(type === 'sum' && vals.winU);
    // «накоплю» и «достигну» делят значения: при переключении показываем текущие
    needI.value = String(vals.need); unitI.value = vals.unit;
    needR.value = String(vals.need); unitR.value = vals.unit;
    syncText();
  }
  paint();

  const parentsBox = el('div', { class: 'ndparents' });
  const others = d.nodes.filter((x) => !node || x.key !== node.key);
  if (others.length) {
    parentsBox.append(el('span', { class: 'dim' }, 'Открывается после (до 4):'));
    for (const o of others) {
      const cb = el('input', { type: 'checkbox', value: o.key });
      cb.checked = !!node && node.parents.includes(o.key);
      parentsBox.append(el('label', { class: 'inl' }, cb, ` ${o.title}`));
    }
  }
  const rec = el('input', { type: 'text', maxLength: 400, placeholder: 'Рекомендация (необязательно)', value: node && node.rec ? node.rec : '' });
  const errTitle = el('div', { class: 'msg', role: 'status' });
  const errCond = el('div', { class: 'msg', role: 'status' });
  const errGen = el('div', { class: 'msg', role: 'status' });
  const showErr = (r) => {
    [errTitle, errCond, errGen].forEach((e) => msg(e, null));
    const m = r.message || '';
    const to = /название|xp/i.test(m) ? errTitle : /услови|unit|need|серии|окно|единиц/i.test(m) ? errCond : errGen;
    msg(to, r);
  };
  const submit = el('button', { class: 'primary', own: 1, onclick: async () => {
    const cond = { type, text: text.value };
    if (type === 'sum') { cond.need = vals.need; cond.unit = vals.unit; cond.window = vals.winU ? { unit: vals.winU, n: vals.winN } : null; }
    if (type === 'record') { cond.need = vals.need; cond.unit = vals.unit; }
    if (type === 'streak') { cond.n = vals.sn; cond.unit = vals.sunit; }
    const payload = { title: title.value, xp: Number(xp.value), cond, parents: [...parentsBox.querySelectorAll('input:checked')].map((x) => x.value), rec: rec.value };
    const r = node ? await window.api.pathNodeEdit(p.id, di, node.key, payload) : await window.api.pathNodeAdd(p.id, di, payload);
    if (!r.ok) { showErr(r); window.playSound('error'); return; }
    window.playSound('event_saved');
    ui.form = null;
    await ctx.after();
  } }, node ? 'Сохранить навык' : 'Добавить навык');
  const cancel = el('button', { own: 1, onclick: () => { ui.form = null; ctx.rerender(); } }, 'Отмена');
  return el('div', { class: 'ndform' },
    el('div', { class: 'crumbs' }, p.name, el('span', { class: 'sep' }, ' → '), d.name, el('span', { class: 'sep' }, ' → '), el('b', {}, node ? node.title : 'новый навык')),
    el('div', { class: 'rowf' }, title, el('span', { class: 'dim' }, 'Награда'), xp, el('span', { class: 'dim' }, 'XP')),
    errTitle, box,
    el('div', { class: 'ndtreedesc' }, el('span', { class: 'dim' }, 'На Древе условие выглядит так:'), text,
      textDirty ? '' : autoHint),
    errCond, parentsBox, rec,
    el('div', { class: 'rowf' }, submit, cancel), errGen);
}

/* ---------- нейросеть по API: блок в «Эксперте» ---------- */
function aiPanel() {
  const card = el('div', { class: 'card', id: 'ai-panel' }, el('h3', {}, 'НЕЙРОСЕТЬ ПО API ВМЕСТО ЧАТА'));
  const note = el('div', { class: 'msg', role: 'status', id: 'ai-note' });
  const fill = () => {
    if (!AI) { card.append(el('div', { class: 'dim' }, 'Настройки не загрузились.')); return; }
    const c = AI.cfg;
    const en = el('input', { type: 'checkbox', id: 'ai-enabled', checked: c.enabled });
    const prov = el('select', { id: 'ai-provider' }, ...Object.entries(AI.providers).map(([k, v]) => el('option', { value: k }, v.name)));
    prov.value = c.provider;
    const url = el('input', { type: 'text', id: 'ai-url', maxLength: 200, value: c.url });
    const model = el('input', { type: 'text', id: 'ai-model', maxLength: 80, value: c.model, placeholder: 'например: gpt-4o или claude-sonnet-5-5' });
    const key = el('input', { type: 'password', id: 'ai-key', maxLength: 300, autocomplete: 'off', placeholder: AI.hasKey ? 'ключ сохранён; оставь пустым, чтобы не менять' : 'ключ доступа' });
    prov.onchange = () => { const defaults = Object.values(AI.providers).map((v) => v.url); if (defaults.includes(url.value.trim()) || !url.value.trim()) url.value = AI.providers[prov.value].url; };
    card.append(
      el('p', { class: 'dim' }, 'Обычно Путь создаётся через чат: ты копируешь запрос и вставляешь ответ. Здесь можно включить отправку запроса напрямую. Перед каждой отправкой показывается, что именно уйдёт. Фото, журнал, события и профиль не отправляются никогда.'),
      el('label', { class: 'inl' }, en, ' Спрашивать нейросеть по API на вкладке «Пути»'),
      el('div', { class: 'rowf' }, el('span', {}, 'Провайдер'), prov),
      el('div', { class: 'rowf' }, el('span', {}, 'Адрес'), url),
      el('div', { class: 'rowf' }, el('span', {}, 'Модель'), model),
      el('div', { class: 'rowf' }, el('span', {}, 'Ключ'), key),
      el('div', { class: 'rowf' },
        el('button', { class: 'primary', id: 'ai-save', own: 1, onclick: async () => {
          const r = await window.api.aiSet({ enabled: en.checked, provider: prov.value, url: url.value, model: model.value }, key.value);
          if (r.ok) { AI = r; key.value = ''; msg(note, { ok: true, message: 'Сохранено.' }); renderTab(); } else { msg(note, r); window.playSound('error'); }
        } }, 'Сохранить'),
        el('button', { id: 'ai-clear', own: 1, disabled: !AI.hasKey, onclick: async () => {
          const r = await window.api.aiClearKey();
          if (r.ok) { AI = r; msg(note, { ok: true, message: 'Ключ удалён.' }); renderTab(); } else msg(note, r);
        } }, 'Удалить ключ'), el('span', { class: 'dim', id: 'ai-keystate' }, AI.hasKey ? 'ключ сохранён' : 'ключа нет')),
      note,
      el('div', { class: 'hint dim' }, AI.canEncrypt
        ? 'Ключ шифруется защищённым хранилищем Windows, хранится только на этом компьютере и в экспорт не попадает. Нужен доступ в интернет.'
        : 'Защищённое хранилище Windows недоступно: ключ сохранить нельзя.'));
  };
  if (AI) fill(); else loadAi().then(() => { fill(); });
  return card;
}

/* ---------- автопланирование событий (решение Athos 29.10.2026) ---------- */
// durLabel/durOptions — из app.js (единый генератор длительностей)
const AP_DUR = durOptions(240);
const apLabel = durLabel;

function autoCard() {
  const a = S.autoplan;
  if (!a) return el('span');
  const c = a.cfg;
  const note = el('div', { class: 'msg', role: 'status', id: 'ap-note' });
  const on = el('input', { type: 'checkbox', id: 'ap-on', checked: c.on });
  const pref = el('select', { id: 'ap-pref', title: 'Когда ставить события' }, ...[['morning', 'Утром'], ['evening', 'Вечером'], ['any', 'В любое время']].map(([v, t]) => el('option', { value: v }, t)));
  pref.value = c.pref;
  const from = el('input', { type: 'time', id: 'ap-from', step: '900', value: c.from });
  const to = el('input', { type: 'time', id: 'ap-to', step: '900', value: c.to });
  const min = el('input', { type: 'number', id: 'ap-min', min: '1', max: '10', value: String(c.min) });
  const max = el('input', { type: 'number', id: 'ap-max', min: '1', max: '10', value: String(c.max) });
  const dur = el('select', { id: 'ap-dur', title: 'Длительность события' }, ...AP_DUR.map((m) => el('option', { value: String(m) }, apLabel(m))));
  dur.value = String(c.duration);
  return el('div', { class: 'card', id: 'ap-card' },
    el('h3', {}, 'АВТОПЛАНИРОВАНИЕ СОБЫТИЙ'),
    el('p', { class: 'dim' }, 'Приложение само ставит в календарь события-квесты для доступных узлов дерева на неделю вперёд и подстраивается под твой прогресс: освоил узел — его будущие события снимаются, слоты занимают другие узлы. События не накладываются друг на друга и на твои собственные. Отмеченные события, события, которые ты изменил или удалил сам, и узлы, для которых ты уже запланировал событие, приложение не трогает.'),
    el('label', { class: 'inl' }, on, ' Ставить события автоматически'),
    el('div', { class: 'rowf' }, el('span', {}, 'Когда'), pref, el('span', {}, 'День с'), from, el('span', {}, 'до'), to),
    el('div', { class: 'rowf' }, el('span', {}, 'Событий в день от'), min, el('span', {}, 'до'), max, el('span', {}, 'Длительность'), dur),
    el('div', { class: 'rowf' },
      el('button', { class: 'primary', id: 'ap-save', own: 1, onclick: async () => {
        const r = await window.api.autoSet({ on: on.checked, pref: pref.value, from: from.value, to: to.value, min: Number(min.value), max: Number(max.value), duration: Number(dur.value) });
        if (!r.ok) { msg(note, r); window.playSound('error'); return; }
        window.playSound('event_saved');
        await reload();
        msg($('ap-note'), { ok: true, message: 'Сохранено, расписание пересчитано.' });
      } }, 'Сохранить и пересчитать'),
      el('span', { class: 'dim', id: 'ap-status' }, c.on ? `Запланировано автоматически на ${a.horizon} дней: ${a.planned}` : 'Выключено')),
    note,
    el('div', { class: 'hint dim' }, 'Минимум — сколько событий в день приложение старается поставить, если есть доступные узлы и свободное время. Если доступных узлов меньше, ставится по числу узлов.'));
}
