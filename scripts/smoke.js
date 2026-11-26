'use strict';
// Смоук реального приложения: Electron + CDP. Данные — во временном userData, боевой %APPDATA% не трогаем.
// Запуск: node scripts/smoke.js   (из корня проекта)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { openDb, createStore } = require('../app/core/store');
const { fmtDate } = require('../app/core/scheduler');
const sounds = require('../app/core/sounds');
const crypto = require('node:crypto');

const PORT = 9333;
const root = path.join(__dirname, '..');
const outDir = path.join(root, 'out');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dzy-smoke-'));
fs.mkdirSync(outDir, { recursive: true });

const ioFile = path.join(userData, 'io-test.json');
const wavFile = path.join(userData, 'test-sound.wav');
// 0.15 с синуса 440 Гц, 8 кГц, 16 бит моно
function makeWav() {
  const n = 1200, data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / 8000) * 12000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(8000, 24); h.writeUInt32LE(16000, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
fs.writeFileSync(wavFile, makeWav());
const checks = [];
const check = (name, ok, extra = '') => { checks.push(ok); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- сид: ежедневное событие, сработавшее 2 минуты назад; создано вчера ---
const now = new Date();
const yday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
const ago = new Date(now.getTime() - 2 * 60000);
const hhmm = `${String(ago.getHours()).padStart(2, '0')}:${String(ago.getMinutes()).padStart(2, '0')}`;
if (ago.getDate() !== now.getDate()) { console.log('Слишком близко к полуночи для смоука, перезапусти позже'); process.exit(2); }
const dbFile = path.join(userData, 'dzyukuren.db');
{
  const db = openDb(dbFile);
  const s = createStore(db, () => yday.getTime());
  s.addEvent({ title: 'Смоук: тренировка', start_date: fmtDate(yday), time: hhmm, repeat: 'daily' });
  s.addEvent({ title: 'Смоук: минуты', start_date: fmtDate(now), time: hhmm, repeat: 'none', value_type: 'minutes' });
  fs.mkdirSync(path.join(userData, 'sounds'));
  const stored = `${crypto.randomUUID()}.wav`;
  fs.copyFileSync(wavFile, path.join(userData, 'sounds', stored));
  for (const t of ['reminder_missed', 'done', 'snooze']) sounds.setSlot(s, t, { file: stored, name: 'seed.wav' });
  db.close();
}

async function targets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json`);
  return (await r.json()).filter((t) => t.type === 'page');
}
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pend = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
  const ready = new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  // настоящий клик мышью (hit-testing): ловит то, что element.click() не видит — перекрытия, pointer-events, disabled
  const mouse = async (sel) => {
    const rect = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    if (!rect) throw new Error(`элемент не найден: ${sel}`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  };
  // настоящий драг мышью от центра одного элемента к центру другого
  const drag = async (fromSel, toSel) => {
    const exists = await ev(`!!document.querySelector(${JSON.stringify(toSel)})`);
    if (!exists) throw new Error(`элемент не найден: ${toSel}`);
    await ev(`document.querySelector(${JSON.stringify(fromSel)}).scrollIntoView({block:'center',inline:'center'})`);
    await ev(`document.querySelector(${JSON.stringify(toSel)}).scrollIntoView({block:'nearest',inline:'nearest'})`);
    const r = async (sel) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const b=e.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`);
    const from = await r(fromSel), to = await r(toSel);
    if (!from) throw new Error(`элемент не найден: ${fromSel}`);
    if (!to) throw new Error(`элемент не найден: ${toSel}`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8, button: 'left' });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 });
  };
  const shot = async (file) => fs.writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  return { ready, ev, mouse, drag, shot, close: () => ws.close() };
}

const window_api_calibrate = (page, idsJson) => page.ev(`window.api.rpgCalibrate(${idsJson})`);
const window_api_export = (page) => page.ev(`window.api.exportData()`);

(async () => {
  const electronBin = require(path.join(root, 'app', 'node_modules', 'electron'));
  const child = spawn(electronBin, [path.join(root, 'app'), `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], { stdio: 'ignore', env: { ...process.env, DZY_TEST_IO_FILE: ioFile, DZY_TEST_SOUND_FILE: wavFile } });
  let exited = false; child.on('exit', () => (exited = true));
  try {
    let t = [];
    for (let i = 0; i < 40 && t.length < 3; i++) { await sleep(500); try { t = await targets(); } catch { /* ещё не поднялся */ } }
    check('поднялись окна: календарь, popup, плеер', t.length === 3, t.map((x) => path.basename(x.url)).join(', '));
    const main = cdp(t.find((x) => x.url.endsWith('index.html')).webSocketDebuggerUrl);
    const pop = cdp(t.find((x) => x.url.endsWith('popup.html')).webSocketDebuggerUrl);
    const audio = cdp(t.find((x) => x.url.endsWith('audio.html')).webSocketDebuggerUrl);
    await Promise.all([main.ready, pop.ready, audio.ready]);
    const snd = () => audio.ev('window.__sound');
    await sleep(800);

    // ---------- первый запуск: стартовый экран и мастер создания персонажа (чистая БД, мастер ещё не пройден) ----------
    const ctl = (sel) => JSON.stringify(sel);
    const setIn = (sel, v) => main.ev(`(()=>{const i=document.querySelector(${ctl(sel)});i.value=${ctl(v)};i.dispatchEvent(new Event('input'))})()`);
    const clickSel = (sel) => main.ev(`document.querySelector(${ctl(sel)}).click()`);
    const wzTitle = () => main.ev(`document.querySelector('#wz-body h2').textContent`);
    const st0 = await main.ev(`window.api.rpgState()`);
    check('первый запуск: мастер ещё не пройден', st0.onboarding.done === false);
    check('первый запуск: мастер открыт поверх экрана «О приложении»', (await main.ev(`document.getElementById('wiz').open && !document.getElementById('v-start').hidden`)) === true);
    check('«О приложении»: карточки функций и пометки «работает / скоро»', (await main.ev(`document.querySelectorAll('#v-start .fc').length`)) >= 8 && (await main.ev(`document.querySelectorAll('#v-start .phase:not(.real)').length`)) >= 2);
    check('мастер, шаг 1: «Создание персонажа», шесть точек', (await wzTitle()) === 'Создание персонажа' && (await main.ev(`document.querySelectorAll('#wz-dots i').length`)) === 6);
    check('шаг 1: «Назад», «Пропустить» скрыты, кнопка «Начать»', (await main.ev(`document.getElementById('wz-back').hidden && document.getElementById('wz-skip').hidden && document.getElementById('wz-next').textContent === 'Начать'`)) === true);
    await clickSel('#wz-next'); await sleep(300);
    check('шаг 2: «Персонаж»', (await wzTitle()) === 'Персонаж');
    await clickSel('#wz-next'); await sleep(300);
    check('шаг 2: без имени «Далее» не пускает, текст понятный', /Введи имя/.test(await main.ev(`document.getElementById('wz-err').textContent`)) && (await wzTitle()) === 'Персонаж');
    await setIn('#wz-name', 'Смоук-мастер'); await setIn('#wz-sig', 'айкидо, тест');
    await clickSel('#wz-next'); await sleep(600);
    const st1 = await main.ev(`window.api.rpgState()`);
    check('шаг 2: имя и подпись сохранены', st1.profile.name === 'Смоук-мастер' && st1.profile.sig === 'айкидо, тест', JSON.stringify(st1.profile));
    check('шапка показывает имя, подпись и букву в аватаре', (await main.ev(`document.getElementById('who').textContent`)).includes('Смоук-мастер') && (await main.ev(`document.querySelector('#who .avatar').textContent`)) === 'С');
    check('шаг 3: «Ветки», по строке на ветку', (await wzTitle()) === 'Ветки' && (await main.ev(`document.querySelectorAll('#wz-body .wzbr').length`)) === 5);
    await main.ev(`(()=>{const r=[...document.querySelectorAll('#wz-body .wzbr')];
      const nm=r[0].querySelector('input[type=text]'); nm.value='Тело'; nm.dispatchEvent(new Event('input'));
      const on=r[1].querySelector('input[type=checkbox]'); on.checked=false; on.dispatchEvent(new Event('change'));
      const st=r[3].querySelector('input[type=radio]'); st.checked=true; st.dispatchEvent(new Event('change'));})()`);
    await clickSel('#wz-next'); await sleep(600);
    const st2 = await main.ev(`window.api.rpgState()`);
    const brOf = (s, id) => s.branches.find((b) => b.id === id);
    check('шаг 3: главная ветка встала первой, переименование и выключение сохранены', st2.branches[0].id === 'wis' && brOf(st2, 'str').name === 'Тело' && brOf(st2, 'str').base === 'Сила' && brOf(st2, 'dex').on === false, JSON.stringify(st2.branches.map((b) => [b.id, b.name, b.on, b.main])));
    check('шаг 4: «Калибровка», по умолчанию пусто: корней пака нет, есть выключенный шаблон «Айкидо и иайдо»', (await wzTitle()) === 'Калибровка' && (await main.ev(`document.querySelectorAll('#wz-body input[type=checkbox]').length`)) === 1 && (await main.ev(`document.getElementById('tpl-aikido').checked`)) === false);
    check('по умолчанию в состоянии нет узлов шаблона, шаблон выключен', await main.ev(`window.api.rpgState().then((s)=>s.nodes.filter((n)=>n.branch==='dex').length===0 && s.templates.length===1 && s.templates[0].on===false)`));
    await main.ev(`document.getElementById('tpl-aikido').click()`); await sleep(800);
    check('включение шаблона открыло корни айкидо и иайдо в списке мастера', (await wzTitle()) === 'Калибровка' && (await main.ev(`document.querySelectorAll('#wz-body input[type=checkbox]').length`)) === 9 && (await main.ev(`document.getElementById('tpl-aikido').checked`)) === true);
    // свои достижения до старта: запись (название и ветка), опыта не даёт, дерево не открывает
    const customOf = (s) => s.nodes.filter((n) => n.custom);
    await setIn('#ach-title', 'Шахматы, разряд');
    await main.ev(`(()=>{const b=document.getElementById('ach-branch');b.value='wis';b.dispatchEvent(new Event('change'))})()`);
    check('в форме достижения нет полей «год» и «считать равным»', (await main.ev(`document.getElementById('ach-year') === null && document.getElementById('ach-equals') === null`)) === true);
    await clickSel('#ach-add'); await sleep(700);
    const st4 = await main.ev(`window.api.rpgState()`);
    const chess = customOf(st4).find((n) => n.title === 'Шахматы, разряд');
    check('«своё достижение» добавлено: корень «Мудрости», освоен, опыта нет', !!chess && chess.branch === 'wis' && chess.status === 'mastered' && chess.id === 'user.u1' && st4.level.xp === st0.level.xp, JSON.stringify(chess && [chess.id, chess.branch, chess.status]));
    check('мастер остался на «Калибровке», список своих достижений виден', (await wzTitle()) === 'Калибровка' && (await main.ev(`document.querySelectorAll('#wz-body .achlist li').length`)) === 1);
    await setIn('#ach-title', 'Кендо, 2 дан');
    await main.ev(`(()=>{const b=document.getElementById('ach-branch');b.value='dex';b.dispatchEvent(new Event('change'))})()`);
    await clickSel('#ach-add'); await sleep(700);
    const st5 = await main.ev(`window.api.rpgState()`);
    check('достижение в «Ловкости» сохранено, корни пака не тронуты', customOf(st5).some((n) => n.title === 'Кендо, 2 дан' && n.branch === 'dex') && st5.nodes.filter((n) => n.kind === 'root' && !n.custom && n.status === 'mastered').length === 0);
    await setIn('#ach-title', 'кендо, 2 дан');
    await main.ev(`(()=>{const b=document.getElementById('ach-branch');b.value='dex';b.dispatchEvent(new Event('change'))})()`);
    await clickSel('#ach-add'); await sleep(500);
    check('дубль в ветке отвергнут понятным текстом', /уже есть/.test(await main.ev(`document.querySelector('#wz-body .ach .msg').textContent`)));
    // свои пресеты «уже освоено»: описать ступени один раз, отметить, до какой дошёл
    await setIn('#pre-name', 'Дзюдо');
    await main.ev(`(()=>{const b=document.getElementById('pre-branch');b.value='soc';b.dispatchEvent(new Event('change'));const t=document.getElementById('pre-steps');t.value='6 кю\\n5 кю\\n4 кю';t.dispatchEvent(new Event('input'))})()`);
    await clickSel('#pre-add'); await sleep(800);
    const stP = await main.ev(`window.api.rpgState()`);
    check('пресет «Дзюдо» создан, три ступени, виден в мастере', stP.presets.length === 1 && stP.presets[0].steps.length === 3 && (await main.ev(`document.querySelectorAll('#wz-body .preitem').length`)) === 1, JSON.stringify(stP.presets));
    await main.ev(`(()=>{const s=document.querySelector('#wz-body .prestep');s.value='1';s.dispatchEvent(new Event('change'))})()`);
    await clickSel('#wz-body .preapply'); await sleep(900);
    const stQ = await main.ev(`window.api.rpgState()`);
    check('«Дошёл до 5 кю» записал 6 и 5 кю достижениями «Круга», опыт не изменился', stQ.nodes.filter((n) => n.custom && n.branch === 'soc').map((n) => n.title).join('|') === '6 кю|5 кю' && stQ.level.xp === st0.level.xp);
    await clickSel('#wz-body .preapply'); await sleep(600);
    check('повтор того же пресета отвергнут понятным текстом', /уже записаны/.test(await main.ev(`document.querySelector('#wz-body .pre .msg').textContent`)));
    await clickSel('#wz-body .predel'); await sleep(700);
    const stR = await main.ev(`window.api.rpgState()`);
    check('пресет удалён, записанные достижения остались', stR.presets.length === 0 && stR.nodes.filter((n) => n.custom && n.branch === 'soc').length === 2);
    await clickSel('#wz-skip'); await sleep(300);
    check('шаг 5: «Свой Путь», форма создания', (await wzTitle()) === 'Свой Путь' && (await main.ev(`document.getElementById('wz-path-name') !== null`)) === true);
    await setIn('#wz-path-name', 'Смоук-путь');
    await clickSel('#wz-path-add'); await sleep(700);
    check('Путь создан в мастере, открыт конструктор дисциплин', (await main.ev(`(()=>{const h=document.querySelector('#wz-body h3');return !!h && h.textContent==='Смоук-путь' && document.querySelectorAll('#wz-body .discadd').length===1})()`)) === true);
    await setIn('#wz-body .discin', 'База');
    await clickSel('#wz-body .discadd'); await sleep(700);
    check('дисциплина добавлена, кнопка «+ Навык» видна', (await main.ev(`document.querySelectorAll('#wz-body .disc').length`)) === 1 && (await main.ev(`[...document.querySelectorAll('#wz-body .disc button')].some(b=>b.textContent==='+ Навык')`)) === true);
    await main.mouse('#wz-body .disc > .rowf > button'); await sleep(300);
    check('«+ Навык» открывает форму настоящим кликом мыши (не .click() — ghost-кнопки ловили pointer-events-коллизией)', (await main.ev(`document.querySelector('#wz-body .ndform') !== null`)) === true);
    // регрессия 18.11: строки условия выбираются настоящим кликом, включая приглушённые поля (disabled глотал клик, а класс .off пересекался с глобальным pointer-events:none)
    await main.mouse('#wz-body .ndform .ndphrase:nth-of-type(2) input[type=number]'); await sleep(300);
    check('клик мышью по приглушённому полю выбирает строку условия, текст заполняется сам', await main.ev(`(()=>{const l=document.querySelectorAll('#wz-body .ndform .ndphrase')[1];return !l.classList.contains('ndoff') && document.querySelector('#wz-body .ndform .ndtext').value==='Накопить 10 раз'})()`));
    await main.mouse('#wz-body .ndform .ndphrase:nth-of-type(1)'); await sleep(300);
    check('клик мышью по строке возвращает «отмечу выполненным»', await main.ev(`(()=>{const l=document.querySelectorAll('#wz-body .ndform .ndphrase')[0];return !l.classList.contains('ndoff') && document.querySelector('#wz-body .ndform .ndtext').value==='Отметить выполненным'})()`));
    await main.ev(`(()=>{const f=document.querySelector('#wz-body .ndform');const t=f.querySelector('.ndtitle');t.value='Смоук-навык';t.dispatchEvent(new Event('input'));const x=f.querySelector('.ndtext');x.value='отметить выполненным';x.dispatchEvent(new Event('input'))})()`);
    await main.ev(`[...document.querySelectorAll('#wz-body .ndform button')].find(b=>b.textContent==='Добавить навык').click()`); await sleep(800);
    const stW = await main.ev(`window.api.rpgState()`);
    check('навык добавлен: в Пути, на дереве без пометки нейросети, ключ назначило приложение', stW.paths.length === 1 && stW.paths[0].disciplines[0].nodes.length === 1 && stW.paths[0].disciplines[0].nodes[0].key === 'u1' && stW.nodes.some((n) => n.path === stW.paths[0].id && n.ai === false && n.title === 'Смоук-навык' && n.status === 'available'), JSON.stringify(stW.paths));
    await main.ev(`[...document.querySelectorAll('#wz-body .ndrow button')].find(b=>b.textContent==='✎').click()`); await sleep(300);
    await main.ev(`(()=>{const f=document.querySelector('#wz-body .ndform');const t=f.querySelector('.ndtitle');t.value='Смоук-навык 2';t.dispatchEvent(new Event('input'))})()`);
    await main.ev(`[...document.querySelectorAll('#wz-body .ndform button')].find(b=>b.textContent==='Сохранить навык').click()`); await sleep(800);
    check('навык переименован, ключ не изменился', await main.ev(`window.api.rpgState().then(s=>{const n=s.paths[0].disciplines[0].nodes[0];return n.title==='Смоук-навык 2' && n.key==='u1'})`));
    await main.ev(`document.querySelector('#wz-body .ndrow .nodedel').click()`); await sleep(200);
    await main.ev(`document.querySelector('#wz-body .ndrow .nodedel').click()`); await sleep(800);
    check('навык удалён с двойного нажатия', (await main.ev(`window.api.rpgState().then(s=>s.paths[0].disciplines[0].nodes.length)`)) === 0);
    await clickSel('#wz-next'); await sleep(400);
    check('шаг 6: «Готово», видны имя, главная ветка и созданный Путь', (await wzTitle()) === 'Готово' && /Смоук-мастер/.test(await main.ev(`document.getElementById('wz-body').textContent`)) && /Главная ветка: Мудрость/.test(await main.ev(`document.getElementById('wz-body').textContent`)) && /Свой Путь: «Смоук-путь»/.test(await main.ev(`document.getElementById('wz-body').textContent`)));
    check('шаг 6: кнопка «Открыть «Сегодня»», «Выйти из мастера» скрыта', (await main.ev(`document.getElementById('wz-exit').hidden && document.getElementById('wz-next').textContent.startsWith('Открыть')`)) === true);
    await clickSel('#wz-next'); await sleep(700);
    const st3 = await main.ev(`window.api.rpgState()`);
    check('мастер закрылся, открыт экран «Сегодня», флаг «пройден» записан', (await main.ev(`!document.getElementById('wiz').open && !document.getElementById('v-today').hidden`)) === true && st3.onboarding.done === true);
    await main.ev(`showTab('tree')`); await sleep(400);
    const treeBtns = await main.ev(`[...document.querySelectorAll('#v-tree .filter button')].map(b=>b.textContent)`);
    check('«Древо»: выключенная ветка скрыта, переименованная видна, главная первая', treeBtns.length === 4 && treeBtns[0].startsWith('Мудрость') && treeBtns.some((x) => x.startsWith('Тело')) && !treeBtns.some((x) => x.startsWith('Ловкость')), treeBtns.join(' | '));
    check('«Древо»: своё достижение нарисовано освоенным корнем в «Мудрости»', (await main.ev(`document.querySelector('#v-tree svg.tree .node.root.done[data-id="user.u1"]') !== null`)) === true);
    await main.ev(`document.querySelector('#v-tree svg.tree .node[data-id="user.u1"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(300);
    check('карточка своего достижения: «своё», без условий, есть «Удалить запись»', (await main.ev(`(()=>{const c=document.getElementById('node-user.u1');return !!c && c.textContent.includes('своё') && !!([...c.querySelectorAll('button')].find(b=>b.textContent==='Удалить запись'))})()`)) === true);
    await main.ev(`[...document.querySelectorAll('#node-user\\\\.u1 button')].find(b=>b.textContent==='Удалить запись').click()`); await sleep(700);
    const st6 = await main.ev(`window.api.rpgState()`);
    check('удаление убрало запись «Шахматы», «Кендо» осталась', !customOf(st6).some((n) => n.title === 'Шахматы, разряд') && customOf(st6).some((n) => n.title === 'Кендо, 2 дан') && customOf(st6).length === 3, 'Кендо и две ступени пресета');
    // вернуть ветки как были, чтобы остальной сценарий шёл по исходному дереву
    const back = { main: 'str', items: Object.fromEntries(st3.branches.map((b) => [b.id, { on: true, name: b.base }])) };
    check('настройки веток возвращаются', (await main.ev(`window.api.brSet(${JSON.stringify(back)})`)).ok === true);
    const bad = await main.ev(`window.api.brSet({ main: 'str', items: { str: { on: false, name: 'Сила' } } })`);
    check('кривые настройки веток отвергнуты понятным текстом', bad.ok === false && bad.message.length > 5, bad.message);
    const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    check('фото в профиле: принято, в шапке картинка', (await main.ev(`window.api.profSet({ name: 'Смоук-мастер', sig: 'айкидо, тест', photo: ${ctl(PNG1)} })`)).ok === true);
    await sleep(300);
    await main.ev(`window.api.rpgState().then(()=>loadRpg())`); await sleep(500);
    check('шапка: фото показано картинкой', (await main.ev(`document.querySelector('#who .avatar img') !== null`)) === true);
    const badPhoto = await main.ev(`window.api.profSet({ name: 'x', sig: '', photo: 'https://example.com/a.png' })`);
    check('чужая ссылка вместо фото отвергнута', badPhoto.ok === false && /JPG и PNG/.test(badPhoto.message), badPhoto.message);
    await main.ev(`window.api.profSet({ name: 'Смоук-мастер', sig: 'айкидо, тест', photo: '' }).then(()=>loadRpg())`); await sleep(500);
    await main.ev(`showTab('start')`); await sleep(300);
    await clickSel('#st-wiz'); await sleep(400);
    check('мастер можно открыть заново с экрана «О приложении»', (await main.ev(`document.getElementById('wiz').open`)) === true && (await wzTitle()) === 'Создание персонажа');
    await clickSel('#wz-exit'); await sleep(500);
    check('«Выйти из мастера» закрывает его, повторно сам не открывается', (await main.ev(`(window.onboardCheck(), !document.getElementById('wiz').open)`)) === true);
    await main.ev(`showTab('cal')`); await sleep(300);

    const items = await pop.ev(`[...document.querySelectorAll('.item .name')].map(n=>n.textContent)`);
    check('popup показал оба события', items.length === 2, items.join(' | '));
    check('popup пометил пропущенное', await pop.ev(`document.querySelectorAll('.item.missed').length`) === 2);
    await pop.shot(path.join(outDir, 'smoke_popup.png'));
    const s1 = await snd();
    check('на пропущенное сыграл звук reminder_missed (play() выполнился)', s1 && s1.trigger === 'reminder_missed' && s1.played === true, JSON.stringify(s1));
    check('громкость = общая 0.8 × слот 1', s1 && Math.abs(s1.volume - 0.8) < 1e-9, String(s1 && s1.volume));

    // «Выполнено» для события с минутами без числа — не должно пройти; с числом — пройдёт
    await pop.ev(`[...document.querySelectorAll('.item')].find(i=>i.textContent.includes('минуты')).querySelector('.primary').click()`);
    await sleep(500);
    check('минуты без числа не закрываются', (await pop.ev(`document.querySelectorAll('.item').length`)) === 2);
    await pop.ev(`(()=>{const i=[...document.querySelectorAll('.item')].find(i=>i.textContent.includes('минуты'));i.querySelector('input').value='25';i.querySelector('.primary').click()})()`);
    await sleep(220);
    check('при «Выполнено» на карточке ставится печать', (await pop.ev(`document.querySelectorAll('.stamp').length`)) === 1);
    await pop.shot(path.join(outDir, 'smoke_popup_stamp.png'));
    await sleep(1000);
    check('минуты с числом закрылись', (await pop.ev(`document.querySelectorAll('.item').length`)) === 1);
    const s2 = await snd();
    check('на «Выполнено» сыграл done', s2.trigger === 'done' && s2.played && s2.n > s1.n, JSON.stringify(s2));
    // отложить на 10 мин оставшееся → popup закрывается сам
    await pop.ev(`[...document.querySelectorAll('.btns button')].find(b=>b.textContent==='10 мин').click()`);
    await sleep(1500);
    check('после отложения popup закрылся', (await targets()).length === 2);
    const s3 = await snd();
    check('на «Отложить» сыграл snooze, хотя popup закрылся сразу', s3.trigger === 'snooze' && s3.played && s3.n > s2.n, JSON.stringify(s3));

    // календарь: создать недельное событие через форму
    await main.ev(`document.getElementById('add').click()`);
    await sleep(300);
    await main.ev(`(()=>{
      const set=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('change'))};
      set('f-title','Смоук: вт/чт/сб'); set('f-time','19:00'); set('f-repeat','weekly');
      for(const c of document.querySelectorAll('#f-days input')) c.checked=['2','4','6'].includes(c.value);
      document.getElementById('f-save').click();
    })()`);
    await sleep(800);
    const chips = await main.ev(`[...document.querySelectorAll('.chip')].filter(c=>c.textContent.includes('вт/чт/сб')).length`);
    check('недельное событие попало в календарь (≥4 чипов за 6 недель)', chips >= 4, `чипов: ${chips}`);
    // пустое название → ошибка в форме
    await main.ev(`document.getElementById('add').click()`);
    await sleep(300);
    await main.ev(`document.getElementById('f-save').click()`);
    await sleep(500);
    const err = await main.ev(`document.getElementById('f-err').textContent`);
    check('пустое название даёт понятную ошибку', /Название обязательно/.test(err), err);
    await sleep(300);
    check('на ошибку звук не задан → тишина (счётчик не вырос)', (await snd()).n === s3.n);
    await main.ev(`document.getElementById('f-cancel').click()`);
    await main.shot(path.join(outDir, 'smoke_calendar.png'));

    // настройки звуков: загрузка, превью, ошибка файла, выключатель, очистка
    const soundsDir = path.join(userData, 'sounds');
    const rows = () => main.ev(`document.querySelectorAll('#s-list .sitem').length`);
    const rowBtn = (title, label) => main.ev(`(()=>{const r=[...document.querySelectorAll('#s-list .sitem')].find(r=>r.querySelector('.nm').textContent===${JSON.stringify(title)});return [...r.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)}).click()})()`);
    const rowFile = (title) => main.ev(`[...document.querySelectorAll('#s-list .sitem')].find(r=>r.querySelector('.nm').textContent===${JSON.stringify(title)}).querySelector('.file').textContent`);
    await main.ev(`document.getElementById('sounds').click()`);
    await sleep(500);
    check('диалог звуков показал 12 триггеров', (await rows()) === 12, String(await rows()));
    await main.shot(path.join(outDir, 'smoke_sounds.png'));
    check('у триггера без звука «звук не задан»', (await rowFile('Пришло напоминание')) === 'звук не задан');
    check('у засеянного триггера имя файла', (await rowFile('Выполнено')) === 'seed.wav');
    const filesBefore = fs.readdirSync(soundsDir).length;
    await rowBtn('Пришло напоминание', 'Загрузить…');
    await sleep(900);
    check('загрузка записала слот', (await rowFile('Пришло напоминание')) === 'test-sound.wav', await rowFile('Пришло напоминание'));
    check('файл скопирован в каталог звуков', fs.readdirSync(soundsDir).length === filesBefore + 1);
    const s4 = await snd();
    check('после загрузки сразу играет превью', s4.trigger === 'reminder' && s4.played, JSON.stringify(s4));
    fs.writeFileSync(wavFile, '');
    await rowBtn('Событие сохранено', 'Загрузить…');
    await sleep(500);
    const st = await main.ev(`document.getElementById('s-status').textContent`);
    check('пустой файл отвергнут понятным текстом', /пустой/.test(st), st);
    check('после отказа слот не появился', (await rowFile('Событие сохранено')) === 'звук не задан');
    fs.writeFileSync(wavFile, makeWav());
    await main.ev(`(()=>{const c=document.getElementById('s-enabled');c.checked=false;c.dispatchEvent(new Event('change'))})()`);
    await sleep(500);
    const nOff = (await snd()).n;
    await main.ev(`window.api.playSound('done')`);
    await sleep(400);
    check('при выключенных звуках обычный триггер молчит', (await snd()).n === nOff);
    await main.ev(`window.api.previewSound('done')`);
    await sleep(500);
    check('превью при выключенных звуках всё равно играет', (await snd()).n === nOff + 1);
    await main.ev(`(()=>{const c=document.getElementById('s-enabled');c.checked=true;c.dispatchEvent(new Event('change'))})()`);
    await sleep(400);
    await rowBtn('Пришло напоминание', '✕');
    await sleep(500);
    check('очистка убрала слот и удалила файл', (await rowFile('Пришло напоминание')) === 'звук не задан' && fs.readdirSync(soundsDir).length === filesBefore);
    await main.ev(`document.getElementById('s-close').click()`);

    // экспорт → мусорный импорт отвергается → удаление → импорт восстанавливает
    await main.ev(`document.getElementById('export').click()`);
    await sleep(600);
    const exported = fs.existsSync(ioFile) ? JSON.parse(fs.readFileSync(ioFile, 'utf8')) : null;
    check('экспорт записал файл с тремя событиями', !!exported && exported.events.length === 3, exported ? String(exported.events.length) : 'нет файла');
    const status1 = await main.ev(`document.getElementById('ioStatus').textContent`);
    check('экспорт показал статус', /Сохранено/.test(status1), status1);
    fs.writeFileSync(ioFile, '{"format":"other"}');
    await main.ev(`document.getElementById('import').click()`);
    await sleep(600);
    const status2 = await main.ev(`document.getElementById('ioStatus').textContent`);
    check('мусорный импорт отвергнут понятным текстом', /Файл не подходит/.test(status2), status2);
    check('после отказа данные на месте', (await main.ev(`window.api.listEvents().then(l=>l.length)`)) === 3);
    fs.writeFileSync(ioFile, JSON.stringify(exported));
    const weeklyId = exported.events.find((e) => e.title.includes('вт/чт/сб')).id;
    await main.ev(`window.api.deleteEvent(${weeklyId})`);
    await sleep(400);
    check('событие удалено', (await main.ev(`window.api.listEvents().then(l=>l.length)`)) === 2);
    await main.ev(`document.getElementById('import').click()`);
    await sleep(800);
    check('импорт вернул событие', (await main.ev(`window.api.listEvents().then(l=>l.length)`)) === 3);
    const chips2 = await main.ev(`[...document.querySelectorAll('.chip')].filter(c=>c.textContent.includes('вт/чт/сб')).length`);
    check('календарь перерисовался после импорта', chips2 >= 4, `чипов: ${chips2}`);

    // что реально записано в БД
    const db = openDb(dbFile);
    const occ = db.prepare('SELECT e.title, o.status, o.value, o.snooze_until FROM occurrences o JOIN events e ON e.id=o.event_id ORDER BY e.id').all();
    db.close();
    console.log('БД occurrences:', JSON.stringify(occ));
    check('в БД: минуты=25 done', occ.some((o) => o.title.includes('минуты') && o.status === 'done' && o.value === 25));
    check('в БД: тренировка snoozed с будущим сроком', occ.some((o) => o.title.includes('тренировка') && o.status === 'snoozed' && o.snooze_until > Date.now()));
    // ---------- RPG-экраны (фаза 2) ----------
    const tab = async (v) => { await main.ev(`document.querySelector('#tabs [data-v=${v}]').click()`); await sleep(500); };
    const btn = (scope, text) => main.ev(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`);
    const noOverflow = (id) => main.ev(`(()=>{const e=document.getElementById(${JSON.stringify(id)});return e.scrollWidth<=e.clientWidth+1})()`);
    const rpg = () => main.ev(`window.api.rpgState()`);

    check('в шапке есть кнопка кнопка «?» со справкой', (await main.ev(`document.getElementById('help') !== null && document.getElementById('help').title.includes('Справка')`)) === true);
    const helpRes = await main.ev(`window.api.openGuide()`);
    check('справка отдаёт адрес гайда на GitHub (в смоуке браузер не открывается)', helpRes.ok === true && helpRes.message === 'https://github.com/Misurugi/dzyukuren/blob/main/GUIDE.md', JSON.stringify(helpRes));
    const pkgVer = require('../app/package.json').version;
    check('в шапке видна версия из package.json', (await main.ev(`document.getElementById('ver').textContent`)) === `v${pkgVer}`, pkgVer);
    check('вкладки: о приложении, календарь, сегодня, привычки, древо, пути, эксперт', (await main.ev(`document.querySelectorAll('#tabs button').length`)) === 7);
    let r0 = await rpg();
    check('состояние: 47 узлов пака с включённым шаблоном (+ свои достижения), 5 веток, 4 привычки, уровень 1', r0.nodes.filter((n) => !n.custom).length === 47 && r0.nodes.length === 47 + r0.nodes.filter((n) => n.custom).length && r0.nodes.some((n) => n.custom) && r0.branches.length === 5 && r0.habits.length === 4 && r0.level.level === 1, JSON.stringify(r0.level));

    await tab('today');
    check('«Сегодня»: четыре привычки на экране', (await main.ev(`document.querySelectorAll('#v-today .card .ttl b').length`)) >= 4);
    check('«Сегодня»: календарь скрыт, экран виден', (await main.ev(`document.getElementById('v-cal').hidden && !document.getElementById('v-today').hidden`)) === true);
    check('«Сегодня»: без горизонтальной прокрутки', await noOverflow('v-today'));
    await main.shot(path.join(outDir, 'smoke_today.png'));


    // ---------- Пути через чат: запрос, проверка ответа, предпросмотр, установка, дела, удаление ----------
    const pathDoc = (name, branch, prefix) => JSON.stringify({
      format: 'dzy-path/1', name, assumptions: ['Занятия 3 раза в неделю'],
      disciplines: [{ name: 'Основы', branch, nodes: [
        { key: `${prefix}1`, title: `${name}: старт`, parents: [], xp: 40, cond: { type: 'once', text: 'Сделать первый шаг' } },
        { key: `${prefix}2`, title: `${name}: серия`, parents: [`${prefix}1`], xp: 60, cond: { type: 'streak', n: 7, unit: 'day', text: 'Семь дней подряд' }, rec: 'Не перегружайся' },
      ] }],
      tasks: ['Выбрать учебник', 'Найти партнёра'],
    });
    await tab('paths');
    // Путь, собранный в мастере: карточка ручного создания на месте, Путь убирается с двойного нажатия
    check('«Пути»: карточка «Создать Путь вручную» и Путь из мастера', (await main.ev(`document.getElementById('pt-manual-name') !== null && document.querySelector('#v-paths .ptcard') !== null`)) === true);
    const mpId = await main.ev(`window.api.rpgState().then(s=>(s.paths.find(p=>p.name==='Смоук-путь')||{}).id||'')`);
    check('Путь из мастера найден в состоянии', /^p[0-9a-z]+$/.test(mpId), mpId);
    await main.ev(`document.querySelector(${ctl('#path-' + mpId + ' .pathdel')}).click()`); await sleep(200);
    await main.ev(`document.querySelector(${ctl('#path-' + mpId + ' .pathdel')}).click()`); await sleep(800);
    check('Путь из мастера убран, список снова пуст', (await rpg()).paths.length === 0);
    check('«Пути»: форма создания, список пуст, кнопки API нет (экспертный режим выключен)', (await main.ev(`document.getElementById('pt-request') !== null && document.getElementById('pt-answer') !== null && document.getElementById('pt-ask') === null && document.querySelector('#v-paths .empty') !== null`)) === true);
    await clickSel('#pt-copy'); await sleep(400);
    check('пустой запрос не копируется, текст понятный', /Опиши/.test(await main.ev(`document.getElementById('pt-note').textContent`)));
    await setIn('#pt-request', 'Выучить испанский с нуля');
    await clickSel('#pt-copy'); await sleep(500);
    check('запрос скопирован, пользователю сказано, куда его вставить', /Запрос скопирован/.test(await main.ev(`document.getElementById('pt-note').textContent`)));
    const pr = await main.ev(`window.api.pathPrompt('Выучить испанский с нуля')`);
    check('в запросе есть правила, просьба «без вопросов», пример JSON и справочник', pr.ok && /не задавай уточняющих вопросов/.test(pr.text) && /"format": "dzy-path\/1"/.test(pr.text) && /Справочник:/.test(pr.text) && /Выучить испанский с нуля/.test(pr.text));
    await setIn('#pt-answer', 'Вот план: 1) учить слова 2) ходить на танго. Удачи!');
    await clickSel('#pt-check'); await sleep(600);
    check('ответ без JSON отвергнут, предложен запрос на преобразование', /нет JSON/.test(await main.ev(`document.getElementById('pt-note').textContent`)) && (await main.ev(`document.getElementById('pt-convert') !== null`)) === true);
    await clickSel('#pt-convert'); await sleep(500);
    const convNote = await main.ev(`document.getElementById('pt-note').textContent`);
    check('запрос на преобразование скопирован', /преобразование скопирован/.test(convNote), convNote);
    check('ничего не добавилось из чужого текста', (await rpg()).paths.length === 0);
    await setIn('#pt-answer', 'Вот ваш план:\n' + pathDoc('Испанский', 'int', 'e') + '\nНадеюсь, подойдёт');
    await clickSel('#pt-check'); await sleep(700);
    check('JSON среди пояснений извлечён, предпросмотр показан с допущениями и пометкой «сверь со специалистом»', (await main.ev(`(()=>{const p=document.getElementById('pt-preview');return !!p && p.textContent.includes('Занятия 3 раза в неделю') && p.textContent.includes('сверь со специалистом') && p.textContent.includes('Испанский: старт')})()`)) === true);
    check('до «Добавить» в дереве ничего нет', (await rpg()).nodes.filter((n) => n.ai).length === 0);
    await btn('#pt-preview .ptabs', 'Список дел (2)'); await sleep(400);
    check('вкладка «Список дел» показывает дела', (await main.ev(`document.getElementById('pt-preview').textContent.includes('Найти партнёра')`)) === true);
    await clickSel('#pt-add'); await sleep(900);
    const rp = await rpg();
    const ptId = rp.paths[0] && rp.paths[0].id;
    check('Путь добавлен: два узла «Интеллекта», помечены нейросетью, пока доступен только первый', rp.paths.length === 1 && rp.nodes.filter((n) => n.ai).length === 2 && rp.nodes.filter((n) => n.ai && n.branch === 'int').length === 2 && rp.nodes.find((n) => n.title === 'Испанский: старт').status === 'available' && rp.nodes.find((n) => n.title === 'Испанский: серия').status === 'locked', JSON.stringify(rp.paths.map((x) => [x.id, x.nodes])));
    check('id узлов назначило приложение (p…), а не нейросеть', rp.nodes.filter((n) => n.ai).every((n) => /^p[0-9a-z]+\.[a-z0-9_]+$/.test(n.id)) && !!ptId);
    check('карточка Пути: дисциплина, дела 0 из 2, форма добавления дела', (await main.ev(`(()=>{const c=document.getElementById(${JSON.stringify('path-' + ptId)});return !!c && c.textContent.includes('Основы') && c.textContent.includes('дел 0 из 2') && !!c.querySelector('.taskin')})()`)) === true);
    await setIn(`#path-${ptId} .taskin`, 'Скачать приложение');
    await clickSel(`#path-${ptId} .taskadd`); await sleep(700);
    check('дело добавлено', (await rpg()).paths[0].tasks.some((t) => t.t === 'Скачать приложение'));
    await setIn(`#path-${ptId} .taskin`, 'скачать ПРИЛОЖЕНИЕ');
    await clickSel(`#path-${ptId} .taskadd`); await sleep(500);
    check('дубль дела отвергнут понятным текстом', /уже есть/.test(await main.ev(`document.querySelector(${JSON.stringify('#path-' + ptId + ' .msg')}).textContent`)));
    await main.ev(`document.querySelector(${JSON.stringify('#path-' + ptId + ' .pttask input[type=checkbox]')}).click()`); await sleep(700);
    check('дело отмечено выполненным', (await rpg()).paths[0].tasks[0].done === true);
    await main.ev(`document.querySelector(${JSON.stringify('#path-' + ptId + ' .taskdel')}).click()`); await sleep(700);
    check('дело удалено', (await rpg()).paths[0].tasks.length === 2);
    await tab('tree');
    await btn('#v-tree .filter', (await main.ev(`[...document.querySelectorAll('#v-tree .filter button')].map(b=>b.textContent).find(x=>x.startsWith('Интеллект'))`)));
    await sleep(500);
    await main.ev(`document.querySelector('#v-tree svg.tree .node[data-id=${JSON.stringify(ptId + '.e1')}]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(500);
    check('узел Пути нарисован в дереве, карточка предупреждает «сверь со специалистом»', (await main.ev(`document.querySelectorAll('#v-tree svg.tree .node').length`)) >= 7 && (await main.ev(`document.querySelector('#v-tree .aitag') !== null && document.querySelector('#v-tree .aitag').textContent.includes('Испанский') && document.querySelector('#v-tree .aitag').textContent.includes('сверь со специалистом')`)) === true);
    await tab('paths');
    await setIn('#pt-answer', pathDoc('Испанский', 'int', 'q'));
    await clickSel('#pt-check'); await sleep(600);
    await clickSel('#pt-add'); await sleep(700);
    check('тот же Путь второй раз не добавляется', /уже добавлен/.test(await main.ev(`document.getElementById('pt-note').textContent`)) && (await rpg()).paths.length === 1);
    await setIn('#pt-answer', '{"name":"Плохой","disciplines":[{"name":"Д","branch":"zzz","nodes":[{"key":"k","title":"<b>x</b>","xp":10,"cond":{"type":"once","text":"ок"}}]}]}');
    await clickSel('#pt-check'); await sleep(600);
    check('кривой JSON (чужая ветка) отвергнут с причиной, предпросмотра нет', /ветка/.test(await main.ev(`document.getElementById('pt-note').textContent`)) && (await main.ev(`document.getElementById('pt-preview') === null`)) === true);
    await setIn('#pt-answer', pathDoc('Опасный <script>', 'int', 'x'));
    await clickSel('#pt-check'); await sleep(600);
    check('HTML в названии отвергнут', /теги/.test(await main.ev(`document.getElementById('pt-note').textContent`)));
    await main.ev(`document.querySelector(${JSON.stringify('#path-' + ptId + ' .pathdel')}).click()`); await sleep(300);
    check('«Убрать Путь» просит подтверждения вторым нажатием', (await rpg()).paths.length === 1 && /Точно убрать/.test(await main.ev(`document.querySelector(${JSON.stringify('#path-' + ptId + ' .pathdel')}).textContent`)));
    await main.ev(`document.querySelector(${JSON.stringify('#path-' + ptId + ' .pathdel')}).click()`); await sleep(800);
    const rq = await rpg();
    check('Путь убран вместе с узлами', rq.paths.length === 0 && rq.nodes.filter((n) => n.ai).length === 0);

    // ---- карта Пути: фон ветки, навыки, связывание и перенос настоящим драгом ----
    await setIn('#pt-manual-name', 'Смоук-карта');
    await clickSel('#pt-manual-add'); await sleep(700);
    const mcId = await main.ev(`window.api.rpgState().then(s=>(s.paths.find(p=>p.name==='Смоук-карта')||{}).id||'')`);
    check('Путь для карты создан', /^p[0-9a-z]+$/.test(mcId), mcId);
    await setIn(`#path-${mcId} .discin`, 'А');
    await clickSel(`#path-${mcId} .discadd`); await sleep(600);
    await setIn(`#path-${mcId} .discin`, 'Б');
    await main.ev(`(()=>{const s=document.querySelector(${ctl('#path-' + mcId + ' .ptedit .ptlist > .rowf select')});s.selectedIndex=1;s.dispatchEvent(new Event('change'))})()`);
    await clickSel(`#path-${mcId} .discadd`); await sleep(600);
    const addSkill = async (disc, name) => {
      // настоящий клик мышью, не .click(): ghost-кнопки уже ловили pointer-events-коллизией (0.7.0)
      await main.mouse(`#path-${mcId} .disc[data-disc="${disc}"] > .rowf > button`); await sleep(300);
      await main.ev(`(()=>{const f=document.querySelector(${ctl('#path-' + mcId + ' .ndform')});const t=f.querySelector('.ndtitle');t.value=${ctl(name)};t.dispatchEvent(new Event('input'))})()`);
      await main.ev(`[...document.querySelectorAll(${ctl('#path-' + mcId + ' .ndform button')})].find(b=>b.textContent==='Добавить навык').click()`); await sleep(700);
    };
    await addSkill('0', 'Раз');
    await addSkill('0', 'Два');
    check('карта: вкладки веток и два ромба навыков', (await main.ev(`document.querySelectorAll(${ctl('#path-' + mcId + ' .maptabs button')}).length >= 4 && document.querySelectorAll(${ctl('#path-' + mcId + ' g.pvskill')}).length === 2`)) === true);
    check('карта: фон ветки из узлов Древа', (await main.ev(`document.querySelectorAll(${ctl('#path-' + mcId + ' g.tnode')}).length`)) > 0);
    await main.drag(`#path-${mcId} g.pvskill[data-id="u1"]`, `#path-${mcId} g.pvskill[data-id="u2"]`); await sleep(800);
    check('драг на карте связал навыки (перетащенный открывается после цели)', await main.ev(`window.api.rpgState().then(s=>{const n=s.paths[0].disciplines[0].nodes[0];return n.parents.length===1 && n.parents[0]==='u2'})`));
    await main.drag(`#path-${mcId} g.pvskill[data-id="u2"]`, `#path-${mcId} g.pvskill[data-id="u1"]`); await sleep(600);
    check('круг на карте отвергнут, связи не изменились', await main.ev(`window.api.rpgState().then(s=>{const d=s.paths[0].disciplines[0];return d.nodes[0].parents.length===1 && d.nodes[1].parents.length===0})`));
    await main.mouse(`#path-${mcId} .pvmap line.pvedge`); await sleep(700);
    check('клик по стрелке снял связь', await main.ev(`window.api.rpgState().then(s=>s.paths[0].disciplines[0].nodes[0].parents.length===0)`));
    await main.drag(`#path-${mcId} g.pvskill[data-id="u2"]`, `#path-${mcId} .disc[data-disc="1"]`); await sleep(900);
    check('драг на дисциплину перенёс навык и переключил ветку карты', await main.ev(`window.api.rpgState().then(s=>{const p=s.paths[0];return p.disciplines[0].nodes.length===1 && p.disciplines[1].nodes.length===1 && p.disciplines[1].nodes[0].key==='u2'})`) && (await main.ev(`(()=>{const g=document.querySelectorAll(${ctl('#path-' + mcId + ' g.pvskill')});return g.length===1 && g[0].getAttribute('data-id')==='u2'})()`)));
    await main.ev(`document.querySelector(${ctl('#path-' + mcId + ' .pathdel')}).click()`); await sleep(200);
    await main.ev(`document.querySelector(${ctl('#path-' + mcId + ' .pathdel')}).click()`); await sleep(800);
    check('Путь карты убран', (await rpg()).paths.length === 0);
    await main.shot(path.join(outDir, 'smoke_paths.png'));

    // привычка: запись значения через интерфейс
    await tab('hab');
    await main.ev(`(()=>{const c=[...document.querySelectorAll('#v-hab .card')].find(c=>c.textContent.includes('Шаги'));const i=c.querySelector('input[type=number]');i.value='8000';[...c.querySelectorAll('button')].find(b=>b.textContent==='Записать').click()})()`);
    await sleep(700);
    let r1 = await rpg();
    const steps = r1.habits.find((h) => h.id === 'steps');
    check('привычка «Шаги»: запись засчитана (цель 7 000)', steps.today.value === 8000 && steps.today.met === true && steps.earned === 15, JSON.stringify(steps.today));
    check('XP привычки вошёл в общий', r1.level.xp === 15 && r1.parts.habitsXp === 15, JSON.stringify(r1.parts));
    await main.ev(`(()=>{const c=[...document.querySelectorAll('#v-hab .card')].find(c=>c.textContent.includes('Шаги'));const i=c.querySelector('input[type=number]');i.value='-5';[...c.querySelectorAll('button')].find(b=>b.textContent==='Записать').click()})()`);
    await sleep(500);
    check('привычка: отрицательное значение отвергнуто понятным текстом', /число от 0/.test(await main.ev(`[...document.querySelectorAll('#v-hab .msg')].map(m=>m.textContent).join('|')`)));
    check('«Привычки»: без горизонтальной прокрутки', await noOverflow('v-hab'));

    // дерево: калибровка, запись рекорда, освоение
    await tab('tree');
    check('«Древо»: пять веток в фильтре', (await main.ev(`document.querySelectorAll('#v-tree .filter button').length`)) === 5);
    await main.ev(`document.querySelector('#v-tree details').open = true`);
    await main.ev(`(()=>{const l=[...document.querySelectorAll('#v-tree details label')].find(l=>l.textContent.includes('Айкидо 3 дан'));const c=l.querySelector('input');c.checked=true;c.dispatchEvent(new Event('change'))})()`);
    await btn('#v-tree details', 'Применить калибровку');
    await sleep(700);
    let r2 = await rpg();
    const mastered = (id) => r2.nodes.find((n) => n.id === id).status === 'mastered';
    check('калибровка «3 дан» освоила и 1, 2 дан, и кю', mastered('warrior.a1') && mastered('warrior.a2') && mastered('warrior.a3') && mastered('warrior.a4'));
    check('калибровка не освоила чужие корни', !mastered('warrior.y1') && !mastered('warrior.d0'));
    check('калибровка XP не даёт', r2.level.xp === 15, String(r2.level.xp));
    // шаблон выключается и включается, освоенное в нём не пропадает
    await main.ev(`document.querySelector('#v-tree details').open = true`);
    await main.ev(`document.getElementById('tpl-aikido').click()`); await sleep(800);
    const rOff = await rpg();
    check('шаблон выключен в «Древе»: узлы «Ловкости» скрыты, остались только свои записи', rOff.nodes.filter((n) => n.branch === 'dex' && !n.custom).length === 0 && rOff.templates[0].on === false);
    await main.ev(`document.querySelector('#v-tree details').open = true`);
    await main.ev(`document.getElementById('tpl-aikido').click()`); await sleep(800);
    r2 = await rpg();
    check('шаблон включён снова: освоенные 1–3 дан и кю на месте', r2.templates[0].on === true && mastered('warrior.a4') && mastered('warrior.a1'));
    // снятие калибровки из UI: карточка корня предлагает «Снять отметку», снимается только этот узел
    await main.ev(`(()=>{const b=[...document.querySelectorAll('#v-tree .filter button')].find(b=>b.textContent.startsWith('Ловкость'));b.click()})()`);
    await sleep(400);
    await main.ev(`document.querySelector('#v-tree svg.tree .node[data-id="warrior.a4"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(400);
    check('у калиброванного корня есть «Снять отметку»', await main.ev(`(()=>{const c=document.getElementById('node-warrior.a4');return !!c && [...c.querySelectorAll('button')].some(b=>b.textContent==='Снять отметку')})()`));
    await main.ev(`(()=>{const c=document.getElementById('node-warrior.a4');[...c.querySelectorAll('button')].find(b=>b.textContent==='Снять отметку').click()})()`);
    await sleep(800);
    check('отметка снята: «3 дан» снова не освоен, предок «2 дан» остался', await main.ev(`window.api.rpgState().then(s=>{const st=(id)=>s.nodes.find(n=>n.id===id).status;return st('warrior.a4')!=='mastered' && st('warrior.a3')==='mastered'})`));
    await main.ev(`window.api.rpgCalibrate(['warrior.a4'])`); await sleep(700);
    check('калибровка возвращена для дальнейших проверок', await main.ev(`window.api.rpgState().then(s=>s.nodes.find(n=>n.id==='warrior.a4').status==='mastered')`));
    await main.ev(`(()=>{const b=[...document.querySelectorAll('#v-tree .filter button')].find(b=>b.textContent.startsWith('Сила'));b.click()})()`);
    await sleep(300);
    const nodeCount = () => main.ev(`document.querySelectorAll('#v-tree svg.tree .node').length`);
    check('«Древо»: рисунок ветки «Сила» — 10 узлов, корней нет', (await nodeCount()) === 10 && (await main.ev(`document.querySelector('#v-tree .rootsbtn') === null`)), String(await nodeCount()));
    check('«Древо»: у узлов есть статусы и связи', (await main.ev(`document.querySelectorAll('#v-tree svg.tree .node.avail').length`)) >= 2 && (await main.ev(`document.querySelectorAll('#v-tree svg.tree .edge').length`)) >= 10);
    check('«Древо»: рисунок не шире экрана', (await main.ev(`(()=>{const s=document.querySelector('#v-tree svg.tree').getBoundingClientRect();return s.width<=document.getElementById('v-tree').clientWidth+1})()`)) === true);
    check('«Древо»: до выбора узла карточки нет, подсказка есть', (await main.ev(`document.querySelector('#v-tree .treedetail .card') === null && document.querySelector('#v-tree .treedetail').textContent.includes('Выбери узел')`)) === true);
    await main.ev(`document.querySelector('#v-tree svg.tree .node[data-id="warrior.s1"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await sleep(300);
    check('«Древо»: клик по узлу открывает карточку и подсвечивает узел', (await main.ev(`document.getElementById('node-warrior.s1') !== null && document.querySelector('#v-tree svg.tree .node.sel[data-id="warrior.s1"]') !== null`)) === true);

    // «Что дальше», масштаб, планирование из карточки
    const nextN = await main.ev(`document.querySelectorAll('#v-tree .nextbtn').length`);
    check('«Древо»: «Что дальше» — от 1 до 3 кнопок', nextN >= 1 && nextN <= 3, String(nextN));
    await main.ev(`document.querySelector('#v-tree .zoomin').click()`);
    await sleep(300);
    check('масштаб +: рисунок шире естественного, страница не прокручивается вбок', (await main.ev(`(()=>{const s=document.querySelector('#v-tree svg.tree');return s.style.width.endsWith('px')&&s.getBoundingClientRect().width>0})()`)) === true && (await noOverflow('v-tree')));
    check('масштаб: подпись кнопки показывает проценты', /120%/.test(await main.ev(`document.querySelector('#v-tree .zoomfit').textContent`)));
    await main.ev(`document.querySelector('#v-tree .zoomfit').click()`);
    await sleep(300);
    check('масштаб «вписать» возвращает рисунок по ширине', (await main.ev(`document.querySelector('#v-tree svg.tree').style.width === ''`)) === true);
    check('карточка доступного узла предлагает запланировать', (await main.ev(`document.querySelector('#v-tree .treedetail .planner') !== null`)) === true);
    await main.ev(`document.querySelector('#v-tree .planbtn').click()`);
    await sleep(900);
    const planned = (await main.ev(`window.api.listEvents()`)).find((e) => e.node_id === 'warrior.s1');
    check('«Запланировать» создало событие, привязанное к узлу', !!planned && planned.title === 'Отжимания ×50' && planned.xp === 10, JSON.stringify(planned && [planned.title, planned.xp]));
    check('после планирования карточка показывает «уже есть» и не предлагает дубль', (await main.ev(`document.querySelector('#v-tree .treedetail .planned') !== null && document.querySelector('#v-tree .treedetail .planner') === null`)) === true);
    await sleep(400);
    await main.ev(`(()=>{const c=document.getElementById('node-warrior.s1');const i=c.querySelector('input[type=number]');i.value='30';[...c.querySelectorAll('button')].find(b=>b.textContent==='Записать').click()})()`);
    await sleep(600);
    check('рекорд 30 из 50: узел ещё не освоен', (await rpg()).nodes.find((n) => n.id === 'warrior.s1').status === 'available');
    await main.ev(`(()=>{const c=document.getElementById('node-warrior.s1');const i=c.querySelector('input[type=number]');i.value='50';[...c.querySelectorAll('button')].find(b=>b.textContent==='Записать').click()})()`);
    await sleep(700);
    let r3 = await rpg();
    check('рекорд 50: «Отжимания ×50» освоены, +80 XP', r3.nodes.find((n) => n.id === 'warrior.s1').status === 'mastered' && r3.level.xp === 95, String(r3.level.xp));
    check('дети освоенного узла открылись', r3.nodes.find((n) => n.id === 'warrior.s2').status === 'available');
    check('«Древо»: освоенному узлу играет анимация (fresh + кольцо), у связи есть draw', (await main.ev(`document.querySelector('#v-tree svg.tree .node.fresh[data-id="warrior.s1"]') !== null && document.querySelector('#v-tree svg.tree .ring') !== null`)) === true);
    check('«Древо»: узел s1 стал золотым, s2 доступен', (await main.ev(`document.querySelector('#v-tree svg.tree .node.done[data-id="warrior.s1"]') !== null && document.querySelector('#v-tree svg.tree .node.avail[data-id="warrior.s2"]') !== null`)) === true);
    check('шкала уровня в шапке обновилась', /Уровень 1 · 95 \/ 1 500/.test(await main.ev(`document.getElementById('lvl').textContent`).then((x) => x.replace(/\s/g, ' '))), await main.ev(`document.getElementById('lvl').textContent`));
    check('«Древо»: без горизонтальной прокрутки', await noOverflow('v-tree'));
    await main.shot(path.join(outDir, 'smoke_tree.png'));

    // событие-квест: привязка к узлу и XP через форму
    await tab('cal');
    await main.ev(`document.getElementById('add').click()`);
    await sleep(300);
    check('в форме события XP скрыт, пока узел не выбран', (await main.ev(`document.getElementById('f-xpWrap').hidden`)) === true);
    check('в форме события список узлов: пусто + 39 не-корней', (await main.ev(`document.querySelectorAll('#f-node option').length`)) === 40);
    await main.ev(`(()=>{
      const set=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('change'))};
      set('f-title','Смоук: планка'); set('f-time','07:30'); set('f-node','warrior.s2');
      document.getElementById('f-xp').value='25';
      document.getElementById('f-save').click();
    })()`);
    await sleep(800);
    const quest = (await main.ev(`window.api.listEvents()`)).find((e) => e.title === 'Смоук: планка');
    check('событие сохранено с узлом и XP', !!quest && quest.node_id === 'warrior.s2' && quest.xp === 25, JSON.stringify(quest && [quest.node_id, quest.xp]));

    // экспертный режим
    await tab('exp');
    check('«Эксперт»: пока режим выключен, панели недоступны', (await main.ev(`document.querySelector('#v-exp .off') !== null`)) === true);
    await main.mouse('#v-exp input[type=checkbox]');
    await sleep(700);
    check('главный выключатель включил режим настоящим кликом', (await rpg()).expert.on === true);
    check('панели стали доступны при сфокусированном чекбоксе', (await main.ev(`document.querySelector('#v-exp .off') === null`)) === true);
    await main.ev(`(()=>{const l=[...document.querySelectorAll('#v-exp label')].find(l=>l.textContent.includes('Включить недельные цели'));const c=l.querySelector('input');c.checked=true;c.dispatchEvent(new Event('change'))})()`);
    await sleep(600);
    check('недельные цели включены', (await rpg()).expert.weekly === true);
    await main.ev(`(()=>{const i=[...document.querySelectorAll('#v-exp input[type=text]')][0];i.value='Плавание';[...document.querySelectorAll('#v-exp button')].find(b=>b.textContent==='Добавить цель').click()})()`);
    await sleep(700);
    let r4 = await rpg();
    const swim = r4.habits.find((h) => h.title === 'Плавание');
    check('своя цель «Плавание 3 раза в неделю» заведена и считается неделями', !!swim && swim.custom && swim.cadence.type === 'week' && swim.cadence.times === 3, JSON.stringify(swim && swim.cadence));
    await main.ev(`(()=>{const i=[...document.querySelectorAll('#v-exp input[type=text]')][0];i.value='плавание';[...document.querySelectorAll('#v-exp button')].find(b=>b.textContent==='Добавить цель').click()})()`);
    // тик (30 с) перерисовывает вкладку и может стереть сообщение между кликом и чтением: повторяем попытку, пока не поймаем (дубль всё равно не добавляется)
    let dupMsg = '';
    for (let i = 0; i < 6 && !/уже есть/.test(dupMsg); i++) {
      await main.ev(`(()=>{const i=[...document.querySelectorAll('#v-exp input[type=text]')][0];i.value='плавание';[...document.querySelectorAll('#v-exp button')].find(b=>b.textContent==='Добавить цель').click()})()`);
      for (let j = 0; j < 8 && !/уже есть/.test(dupMsg); j++) { await sleep(100); dupMsg = await main.ev(`[...document.querySelectorAll('#v-exp .msg')].map(m=>m.textContent).join('|')`); }
    }
    check('дубль цели отвергнут понятным текстом', /уже есть/.test(dupMsg), dupMsg);
    check('дубль цели не добавился в состояние', (await rpg()).habits.filter((h) => h.title.toLowerCase() === 'плавание').length === 1);
    await main.ev(`(()=>{const l=[...document.querySelectorAll('#v-exp label')].find(l=>l.textContent.includes('Включить регресс'));const c=l.querySelector('input');c.checked=true;c.dispatchEvent(new Event('change'))})()`);
    await sleep(600);
    check('регресс включён', (await rpg()).expert.regress === true);

    // ---------- нейросеть по API (экспертный режим): локальный сервер вместо настоящего ----------
    const http = require('node:http');
    const apiLog = [];
    let apiMode = 'ok';
    const server = http.createServer((rq2, rs2) => {
      let body = '';
      rq2.on('data', (c) => (body += c));
      rq2.on('end', () => {
        apiLog.push({ url: rq2.url, auth: rq2.headers.authorization, body });
        if (apiMode === 'denied') { rs2.writeHead(401, { 'content-type': 'application/json' }); rs2.end('{"error":{"message":"bad key test-key-123456"}}'); return; }
        rs2.writeHead(200, { 'content-type': 'application/json' });
        rs2.end(JSON.stringify({ choices: [{ message: { content: 'Готово:\n```json\n' + pathDoc('Танго', 'dex', 't') + '\n```' } }] }));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const apiUrl = `http://127.0.0.1:${server.address().port}/v1`;
    await tab('exp');
    check('«Эксперт»: блок нейросети по API есть, по умолчанию выключен, ключа нет', (await main.ev(`document.getElementById('ai-panel') !== null && document.getElementById('ai-enabled').checked === false && /ключа нет/.test(document.getElementById('ai-keystate').textContent)`)) === true);
    await main.ev(`(()=>{const e=document.getElementById('ai-enabled');e.checked=true})()`);
    await setIn('#ai-url', 'http://example.com/v1');
    await setIn('#ai-model', 'test-model');
    await setIn('#ai-key', 'test-key-123456');
    await clickSel('#ai-save'); await sleep(600);
    check('http-адрес не из localhost отвергнут понятным текстом', /https/.test(await main.ev(`document.getElementById('ai-note').textContent`)));
    await setIn('#ai-url', apiUrl);
    await clickSel('#ai-save'); await sleep(800);
    const aiSt = await main.ev(`window.api.aiGet()`);
    check('настройки нейросети сохранены, ключ задан и в окно не возвращается', aiSt.cfg.enabled === true && aiSt.cfg.model === 'test-model' && aiSt.cfg.url === apiUrl && aiSt.hasKey === true && !JSON.stringify(aiSt).includes('test-key-123456'), JSON.stringify(aiSt.cfg));
    const dbk = openDb(dbFile);
    const keyRow = dbk.prepare(`SELECT value FROM meta WHERE key = 'ai_key'`).get();
    const allMeta = JSON.stringify(dbk.prepare('SELECT key, value FROM meta').all());
    dbk.close();
    check('в БД ключ лежит зашифрованным, открытого текста нет нигде', !!keyRow && keyRow.value.length > 20 && !allMeta.includes('test-key-123456'));
    await window_api_export(main);
    const exp2 = fs.readFileSync(ioFile, 'utf8');
    check('в экспорт не попадают ни ключ, ни настройки нейросети', !exp2.includes('test-key-123456') && !exp2.includes('ai_key') && !exp2.includes('test-model'));
    await tab('paths');
    check('при включённом API на вкладке «Пути» появилась кнопка «Спросить нейросеть (API)»', (await main.ev(`document.getElementById('pt-ask') !== null`)) === true);
    await setIn('#pt-request', 'Научиться танго');
    await clickSel('#pt-ask'); await sleep(600);
    check('перед отправкой показан полный текст запроса, адрес и модель; ничего ещё не отправлено', (await main.ev(`(()=>{const t=document.getElementById('pt-sendtext');const b=document.querySelector('.sendbox');return !!t && t.value.includes('Научиться танго') && t.value.includes('dzy-path/1') && b.textContent.includes('test-model') && b.textContent.includes('Фото, журнал')})()`)) === true && apiLog.length === 0);
    await clickSel('#pt-send-cancel'); await sleep(300);
    check('«Отмена» закрывает окно отправки, ничего не отправлено', (await main.ev(`document.querySelector('.sendbox') === null`)) === true && apiLog.length === 0);
    await clickSel('#pt-ask'); await sleep(400);
    await clickSel('#pt-send'); await sleep(1500);
    check('запрос ушёл на сервер: адрес chat/completions, ключ в заголовке, в теле только запрос', apiLog.length === 1 && apiLog[0].url === '/v1/chat/completions' && apiLog[0].auth === 'Bearer test-key-123456' && JSON.parse(apiLog[0].body).model === 'test-model' && JSON.parse(apiLog[0].body).messages[0].content.includes('Научиться танго') && !apiLog[0].body.includes('test-key-123456'));
    check('ответ нейросети (JSON в блоке с пояснением) проверен сам, показан предпросмотр', (await main.ev(`(()=>{const p=document.getElementById('pt-preview');return !!p && p.textContent.includes('Танго: старт') && p.textContent.includes('Ловкость')})()`)) === true);
    await clickSel('#pt-add'); await sleep(900);
    const rt = await rpg();
    check('Путь от нейросети по API добавлен в «Ловкость»', rt.paths.length === 1 && rt.nodes.some((n) => n.ai && n.branch === 'dex' && n.title === 'Танго: старт'));
    apiMode = 'denied';
    await setIn('#pt-request', 'Ещё один путь');
    await clickSel('#pt-ask'); await sleep(400);
    await clickSel('#pt-send'); await sleep(1200);
    const denied = await main.ev(`document.getElementById('pt-sendnote').textContent`);
    check('отказ сервиса показан понятно, без ключа и без текста ошибки сервиса', /Ключ отвергнут/.test(denied) && !denied.includes('test-key-123456') && !denied.includes('bad key'), denied);
    await clickSel('#pt-send-cancel'); await sleep(300);
    await main.ev(`document.querySelector('#v-paths .pathdel').click()`); await sleep(300);
    await main.ev(`document.querySelector('#v-paths .pathdel').click()`); await sleep(800);
    await tab('exp');
    await clickSel('#ai-clear'); await sleep(700);
    const dbk2 = openDb(dbFile);
    const keyLeft = dbk2.prepare(`SELECT 1 FROM meta WHERE key = 'ai_key'`).get();
    dbk2.close();
    check('ключ удалён: «ключа нет», в БД записи нет', (await main.ev(`/ключа нет/.test(document.getElementById('ai-keystate').textContent)`)) === true && !keyLeft);
    await main.ev(`(()=>{const c=document.querySelector('#v-exp input[type=checkbox]');c.checked=false;c.dispatchEvent(new Event('change'))})()`); await sleep(700);
    const gate = await main.ev(`window.api.aiAsk('new', 'что-нибудь')`);
    check('при выключенном экспертном режиме API-запрос отвергнут главным процессом', gate.ok === false && /экспертн/.test(gate.message), JSON.stringify(gate));
    await main.ev(`(()=>{const c=document.querySelector('#v-exp input[type=checkbox]');c.checked=true;c.dispatchEvent(new Event('change'))})()`); await sleep(700);
    server.close();
    check('«Эксперт»: без горизонтальной прокрутки', await noOverflow('v-exp'));
    await main.shot(path.join(outDir, 'smoke_expert.png'));


    // ---------- автопланирование событий ----------
    const todayStr = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
    const mm = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const autos = async () => { const n = new Date(); const nm = n.getHours() * 60 + n.getMinutes(); return (await main.ev(`window.api.listEvents()`)).filter((e) => e.auto && (e.start_date > todayStr || (e.start_date === todayStr && mm(e.time) > nm))); };
    await tab('paths');
    check('«Пути»: карточка автопланирования есть, по умолчанию выключена, событий автоплан не создал', (await main.ev(`document.getElementById('ap-card') !== null && document.getElementById('ap-on').checked === false && /Выключено/.test(document.getElementById('ap-status').textContent)`)) === true && (await autos()).length === 0);
    const setAp = (o) => main.ev(`(()=>{const v=${JSON.stringify(o)};const set=(id,x)=>{const e=document.getElementById(id);if(x!==undefined)e.value=String(x)};
      if(v.on!==undefined)document.getElementById('ap-on').checked=v.on;set('ap-pref',v.pref);set('ap-from',v.from);set('ap-to',v.to);set('ap-min',v.min);set('ap-max',v.max);set('ap-dur',v.dur)})()`);
    await setAp({ on: true, pref: 'morning', from: '08:00', to: '22:00', min: 5, max: 2, dur: 45 });
    await clickSel('#ap-save'); await sleep(700);
    check('минимум больше максимума отвергнут понятным текстом, события не созданы', /минимум/.test(await main.ev(`document.getElementById('ap-note').textContent`)) && (await autos()).length === 0);
    await setAp({ on: true, pref: 'morning', from: '08:00', to: '22:00', min: 1, max: 2, dur: 45 });
    await clickSel('#ap-save'); await sleep(1200);
    let au = await autos();
    check('автопланирование включено: на неделю вперёд поставлены события (до 2 в день), все с узлом, длительностью 45 минут и признаком «авто»', au.length >= 12 && au.length <= 14 && au.every((e) => e.node_id && e.duration === 45 && e.repeat === 'none'), String(au.length));
    const days = {};
    au.forEach((e) => { (days[e.start_date] = days[e.start_date] || []).push(e); });
    const allEv = await main.ev(`window.api.listEvents()`);
    const overlap = Object.values(allEv.reduce((a, e) => { (a[e.start_date] = a[e.start_date] || []).push(e); return a; }, {})).some((arr) => arr.some((x, i) => arr.some((y, j) => i < j && x.repeat === 'none' && y.repeat === 'none' && mm(x.time) < mm(y.time) + y.duration && mm(y.time) < mm(x.time) + x.duration)));
    check('события в границах дня 08:00–22:00, шаг 15 минут, без наложений друг на друга', au.every((e) => mm(e.time) >= 480 && mm(e.time) + e.duration <= 22 * 60 && mm(e.time) % 15 === 0) && !overlap && Object.values(days).every((d) => d.length <= 2));
    check('«Утром»: на завтра первое событие в начале дня', (await autos()).filter((e) => e.start_date > todayStr).every((e) => mm(e.time) < 12 * 60), au.map((e) => e.time).join(','));
    check('статус на карточке показывает число запланированных', new RegExp(`автоматически на 7 дней: ${au.length}`).test(await main.ev(`document.getElementById('ap-status').textContent`)), await main.ev(`document.getElementById('ap-status').textContent`));
    const w2events = au.filter((e) => e.node_id === 'warrior.w2');
    check('для доступного узла «Дыхание / медитация» события стоят', w2events.length >= 1);
    await main.ev(`window.api.rpgMark('warrior.w2', 10)`); await sleep(1200);
    check('узел освоен: его будущие события сняты, слоты заняты другими узлами', (await main.ev(`window.api.rpgState().then((x)=>x.nodes.find((n)=>n.id==='warrior.w2').status)`)) === 'mastered' && (await autos()).every((e) => e.node_id !== 'warrior.w2') && (await autos()).length >= au.length - 1, `было ${au.length}, у w2 ${w2events.length}, стало ${(await autos()).length}`);
    const c1 = (await autos()).find((e) => e.node_id === 'warrior.c1');
    if (c1) {
      await main.ev(`window.api.saveEvent({ title: 'Звонок вручную', start_date: ${JSON.stringify(c1.start_date)}, time: '07:00', node_id: 'warrior.c1' })`); await sleep(1000);
      check('узел, для которого человек поставил своё событие, из автоплана исчез', (await autos()).every((e) => e.node_id !== 'warrior.c1'));
    } else check('узел «Звонок близким» в автоплане не попал (пропуск проверки)', true);
    const victim = (await autos()).find((e) => e.start_date > todayStr);
    await main.ev(`window.api.deleteEvent(${victim.id})`); await sleep(1000);
    check('событие, удалённое человеком, не возвращается (тот же узел в тот же день)', !(await autos()).some((e) => e.node_id === victim.node_id && e.start_date === victim.start_date));
    const mine = (await autos()).find((e) => e.start_date > todayStr);
    await main.ev(`window.api.saveEvent({ id: ${mine.id}, title: ${JSON.stringify(mine.title)}, start_date: ${JSON.stringify(mine.start_date)}, time: '07:15', node_id: ${JSON.stringify(mine.node_id)}, duration: 45 })`); await sleep(1000);
    const after = (await main.ev(`window.api.listEvents()`)).find((e) => e.id === mine.id);
    check('изменённое человеком событие больше не «авто» и остаётся как есть', !!after && after.auto === false && after.time === '07:15');
    const clash = (await autos()).find((e) => e.start_date > todayStr);
    await main.ev(`window.api.saveEvent({ title: 'Моё важное', start_date: ${JSON.stringify(clash.start_date)}, time: ${JSON.stringify(clash.time)}, duration: 60 })`); await sleep(1200);
    const moved = (await main.ev(`window.api.listEvents()`)).find((e) => e.id === clash.id);
    const mineEv = (await main.ev(`window.api.listEvents()`)).find((e) => e.title === 'Моё важное');
    check('на автособытие легло моё событие: оно переехало на следующий свободный слот, осталось «авто», с узлом', !!moved && moved.auto === true && moved.node_id === clash.node_id && (moved.start_date !== clash.start_date || moved.time !== clash.time) && !(moved.start_date === mineEv.start_date && mm(moved.time) < mm(mineEv.time) + 60 && mm(mineEv.time) < mm(moved.time) + moved.duration), `${clash.start_date} ${clash.time} → ${moved && moved.start_date} ${moved && moved.time}`);
    await tab('cal');
    check('форма события: длительность с шагом 15 минут, 32 варианта, по умолчанию 30', (await main.ev(`document.querySelectorAll('#f-dur option').length`)) === 32);
    await tab('paths');
    await setAp({ on: true, pref: 'evening', from: '08:00', to: '23:00', min: 1, max: 1, dur: 30 });
    await clickSel('#ap-save'); await sleep(1200);
    au = await autos();
    check('смена настроек пересобрала расписание: вечером, по 1 в день, по 30 минут', au.length >= 6 && au.every((e) => e.duration === 30 && mm(e.time) >= 18 * 60 || e.start_date === todayStr), au.map((e) => e.time).join(','));
    await setAp({ on: false });
    await clickSel('#ap-save'); await sleep(1000);
    check('выключили: будущие события автоплана сняты, собственные события человека остались', (await autos()).length === 0 && (await main.ev(`window.api.listEvents()`)).some((e) => e.title === 'Звонок вручную' || e.id === mine.id));

    // что реально лежит в БД после RPG-сценария
    const db2 = openDb(dbFile);
    const mastered2 = db2.prepare('SELECT node_id, source FROM node_state ORDER BY node_id').all().map((r) => `${r.node_id}:${r.source}`);
    const hab = db2.prepare(`SELECT value FROM activity_log WHERE node_id = 'habit:steps' AND kind = 'done'`).all().map((r) => r.value);
    const cfg = db2.prepare(`SELECT key FROM meta WHERE key LIKE 'cfg:%' ORDER BY key`).all().map((r) => r.key);
    db2.close();
    console.log('БД node_state:', mastered2.join(', '));
    check('в БД: калибровка и авто-освоение', mastered2.includes('warrior.a4:calibration') && mastered2.includes('warrior.s1:auto'));
    check('в БД: одна запись «Шагов» (отказ ничего не записал)', hab.length === 1 && hab[0] === 8000, JSON.stringify(hab));
    check('в БД: настройки лежат под cfg:', cfg.includes('cfg:expert') && cfg.includes('cfg:habits_custom') && cfg.includes('cfg:regress_since'), cfg.join(','));

    // REQ-3.5: «Вернуть» у выполненного вхождения — кнопка есть, статус и запись журнала снимаются (после проверок БД выше)
    await main.ev(`showTab('cal')`); await sleep(500);
    const didReopen = await main.ev(`(()=>{const c=[...document.querySelectorAll('#dayList .occ')].find(c=>c.textContent.includes('Смоук: минуты'));const b=c&&[...c.querySelectorAll('button')].find(b=>b.textContent==='Вернуть');if(!b)return false;b.click();return true})()`);
    await sleep(800);
    check('«Вернуть» у выполненного вхождения есть в карточке дня', didReopen === true);
    check('вхождение снова «не отмечено», записи журнала нет', await main.ev(`window.api.occRange(${ctl(fmtDate(now))}, ${ctl(fmtDate(now))}).then(l=>{const o=l.find(x=>x.title.includes('минуты'));return o && o.status==='pending' && o.value==null})`));

    check('приложение не упало', !exited);
    main.close(); pop.close(); audio.close();
  } catch (e) {
    check('смоук без исключений', false, String(e));
  } finally {
    child.kill();
    await sleep(500);
    fs.rmSync(userData, { recursive: true, force: true });
  }
  const bad = checks.filter((x) => !x).length;
  console.log(`\nИтого: ${checks.length - bad}/${checks.length}`);
  process.exit(bad ? 1 : 0);
})();
