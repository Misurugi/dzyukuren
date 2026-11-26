'use strict';
// Снимки экранов для гайда (docs/guide/*.png): реальное приложение в Electron + CDP, временный userData с демо-данными.
// Боевой %APPDATA% не трогается. Запуск: node scripts/guide_shots.js   (из корня проекта)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { openDb, createStore } = require('../app/core/store');
const { fmtDate } = require('../app/core/scheduler');

const PORT = 9334;
const root = path.join(__dirname, '..');
const outDir = path.join(root, 'docs', 'guide');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dzy-guide-'));
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- демо-события: недельные тренировки, ежедневная зарядка, разовое; одно сработало две минуты назад (для окна напоминания) ---
const now = new Date();
const yday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
const ago = new Date(now.getTime() - 2 * 60000);
const hhmm = `${String(ago.getHours()).padStart(2, '0')}:${String(ago.getMinutes()).padStart(2, '0')}`;
if (ago.getDate() !== now.getDate()) { console.log('Слишком близко к полуночи, перезапусти позже'); process.exit(2); }
const plus = (d) => fmtDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + d));
{
  const db = openDb(path.join(userData, 'dzyukuren.db'));
  const s = createStore(db, () => yday.getTime());
  s.addEvent({ title: 'Тренировка айкидо', start_date: fmtDate(yday), time: '19:00', repeat: 'weekly', repeat_days: [2, 4, 6] });
  s.addEvent({ title: 'Зарядка 10 минут', start_date: fmtDate(yday), time: '07:30', repeat: 'daily' });
  s.addEvent({ title: 'Позвонить родителям', start_date: fmtDate(yday), time: '20:00', repeat: 'weekly', repeat_days: [7] });
  s.addEvent({ title: 'Книга пяти колец: глава', start_date: plus(2), time: '21:00' });
  s.addEvent({ title: 'Осмотр у врача', start_date: fmtDate(now), time: hhmm });
  db.close();
}

async function targets() { return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((t) => t.type === 'page'); }
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pend = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
  const ready = new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const shot = async (name) => { fs.writeFileSync(path.join(outDir, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); console.log('снимок', name); };
  const tall = (h) => send('Emulation.setDeviceMetricsOverride', { width: 1100, height: h, deviceScaleFactor: 1, mobile: false });
  const normal = () => send('Emulation.clearDeviceMetricsOverride');
  return { ready, ev, shot, tall, normal, close: () => ws.close() };
}

(async () => {
  const electronBin = require(path.join(root, 'app', 'node_modules', 'electron'));
  const child = spawn(electronBin, [path.join(root, 'app'), `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], { stdio: 'ignore' });
  try {
    let t = [];
    for (let i = 0; i < 40 && t.length < 3; i++) { await sleep(500); try { t = await targets(); } catch { /* ещё не поднялся */ } }
    const main = cdp(t.find((x) => x.url.endsWith('index.html')).webSocketDebuggerUrl);
    const pop = cdp(t.find((x) => x.url.endsWith('popup.html')).webSocketDebuggerUrl);
    await Promise.all([main.ready, pop.ready]);
    await sleep(1200);
    const q = (sel) => JSON.stringify(sel);
    const setIn = (sel, v) => main.ev(`(()=>{const i=document.querySelector(${q(sel)});i.value=${q(v)};i.dispatchEvent(new Event('input'))})()`);
    const click = (sel) => main.ev(`document.querySelector(${q(sel)}).click()`);
    const tab = async (v) => { await main.ev(`document.querySelector('#tabs [data-v=${v}]').click()`); await sleep(600); };
    const btnText = (scope, text) => main.ev(`(()=>{const b=[...document.querySelectorAll(${q(scope + ' button')})].find(b=>b.textContent.trim()===${q(text)});if(!b)return false;b.click();return true})()`);

    await pop.shot('01-popup.png');

    // ---- мастер ----
    await main.shot('02-welcome.png');
    await click('#wz-next'); await sleep(500);
    await setIn('#wz-name', 'Хиро'); await setIn('#wz-sig', 'Айкидо, иайдо и немного Duolingo');
    await sleep(300); await main.shot('03-persona.png');
    await click('#wz-next'); await sleep(700);
    await main.shot('04-branches.png');
    await click('#wz-next'); await sleep(700);
    await main.tall(1250); await sleep(300);
    await main.shot('05-calibration-empty.png');
    await click('#tpl-aikido'); await sleep(900);
    await main.ev(`(()=>{const l=[...document.querySelectorAll('#wz-body label')].find(l=>l.textContent.includes('Айкидо 2 дан'));const c=l.querySelector('input');c.checked=true;c.dispatchEvent(new Event('change'))})()`);
    await setIn('#pre-name', 'Дзюдо');
    await main.ev(`(()=>{const b=document.getElementById('pre-branch');b.value='dex';b.dispatchEvent(new Event('change'));const t=document.getElementById('pre-steps');t.value=['6 кю','5 кю','4 кю','3 кю','2 кю','1 кю','1 дан'].join(String.fromCharCode(10));t.dispatchEvent(new Event('input'))})()`);
    await click('#pre-add'); await sleep(900);
    await main.ev(`(()=>{const s=document.querySelector('#wz-body .prestep');s.value='2';s.dispatchEvent(new Event('change'))})()`);
    await click('#wz-body .preapply'); await sleep(900);
    await setIn('#ach-title', 'Шахматы, 3 разряд');
    await main.ev(`(()=>{const b=document.getElementById('ach-branch');b.value='wis';b.dispatchEvent(new Event('change'))})()`);
    await click('#ach-add'); await sleep(900);
    await main.ev(`document.getElementById('wz-body').scrollTop = 0`);
    await main.shot('06-calibration-filled.png');
    await main.normal();

    // ---- шаг «Путь»: конструктор своего Пути из кубиков ----
    await click('#wz-next'); await sleep(900);
    await setIn('#wz-path-name', 'Испанский к лету');
    await click('#wz-path-add'); await sleep(800);
    await setIn('#wz-body .discin', 'Язык');
    await main.ev(`(()=>{const s=document.querySelector('#wz-body .ptedit select');s.value='int';s.dispatchEvent(new Event('change'))})()`);
    await click('#wz-body .discadd'); await sleep(800);
    await main.ev(`[...document.querySelectorAll('#wz-body .disc button')].find(b=>b.textContent==='+ Навык').click()`); await sleep(400);
    await main.ev(`(()=>{const f=document.querySelector('#wz-body .ndform');f.querySelector('.ndtitle').value='Алфавит и чтение';const x=f.querySelector('.ndtext');x.value='Читать слова вслух без подсказок';x.dispatchEvent(new Event('input'))})()`);
    await main.ev(`[...document.querySelectorAll('#wz-body .ndform button')].find(b=>b.textContent==='Добавить навык').click()`); await sleep(800);
    await main.shot('06b-path-step.png');
    await click('#wz-next'); await sleep(900);
    await main.shot('07-done.png');
    await click('#wz-next'); await sleep(900);

    // ---- наполнение данными для остальных экранов ----
    const api = (expr) => main.ev(`window.api.${expr}`);
    await api(`habRecord('steps', 8200)`); await api(`habRecord('sleep', 7.5)`); await api(`habRecord('exercise', 12)`);
    await sleep(500);
    await api(`rpgMark('warrior.s1', 50)`); await sleep(400);
    await api(`rpgMark('warrior.s3', 60)`); await sleep(400);
    await api(`rpgMark('warrior.i1', 5)`); await sleep(400);
    await api(`rpgMark('warrior.w2', 4)`); await sleep(400);

    await tab('start'); await main.shot('08-about.png');
    await tab('cal'); await sleep(400); await main.shot('09-calendar.png');
    await click('#add'); await sleep(500);
    await main.ev(`(()=>{const set=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('change'))};set('f-title','Планка 3 минуты');set('f-time','08:00');set('f-node','warrior.s2')})()`);
    await sleep(300); await main.shot('10-event-form.png');
    await click('#f-cancel'); await sleep(300);
    await main.ev(`document.getElementById('sounds').click()`); await sleep(600);
    await main.shot('11-sounds.png');
    await main.ev(`(()=>{const d=document.querySelector('dialog[open]');if(d)d.close()})()`); await sleep(300);
    await tab('today'); await main.shot('12-today.png');
    await tab('hab'); await main.shot('13-habits.png');
    await tab('tree');
    await main.ev(`document.querySelector('#v-tree details').open = false`);
    await btnText('#v-tree .filter', (await main.ev(`[...document.querySelectorAll('#v-tree .filter button')].map(b=>b.textContent).find(x=>x.startsWith('Сила'))`)));
    await sleep(500);
    await main.ev(`document.querySelector('#v-tree svg.tree .node[data-id="warrior.s2"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(500);
    await main.tall(1250); await sleep(300);
    await main.shot('14-tree-strength.png');
    await btnText('#v-tree .filter', (await main.ev(`[...document.querySelectorAll('#v-tree .filter button')].map(b=>b.textContent).find(x=>x.startsWith('Ловкость'))`)));
    await sleep(500);
    await main.ev(`document.querySelector('#v-tree svg.tree .node[data-id="warrior.d1"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(500);
    await main.shot('15-tree-aikido.png');
    await main.ev(`document.querySelector('#v-tree details').open = true`); await sleep(500);
    await main.shot('16-tree-calibration.png');
    await main.normal();

    // ---- Пути: через чат (запрос → ответ → предпросмотр → добавить), потом отправка по API ----
    const pathJson = JSON.stringify({
      format: 'dzy-path/1', name: 'Испанский с нуля',
      assumptions: ['Занятия 3 раза в неделю по 30 минут', 'Уровень старта — нулевой'],
      disciplines: [{ name: 'Язык', branch: 'int', nodes: [
        { key: 'a1', title: 'Алфавит и чтение', parents: [], xp: 40, cond: { type: 'once', text: 'Читать слова вслух без подсказок' } },
        { key: 'a2', title: '100 слов', parents: ['a1'], xp: 60, cond: { type: 'sum', need: 100, unit: 'слов', window: null, text: 'Выучить 100 слов' } },
        { key: 'a3', title: 'Серия 14 дней', parents: ['a2'], xp: 80, cond: { type: 'streak', n: 14, unit: 'day', text: 'Заниматься 14 дней подряд' }, rec: 'По 15–30 минут в день лучше одной долгой сессии' },
      ] }],
      tasks: ['Выбрать учебник', 'Найти партнёра для разговора'],
    });
    await tab('paths');
    await setIn('#pt-request', 'Выучить испанский с нуля за полгода');
    await click('#pt-copy'); await sleep(500);
    await main.tall(900); await sleep(300);
    await main.shot('18-paths-create.png');
    await setIn('#pt-answer', 'Вот ваш план, как просили:\n' + pathJson + '\nУдачи в изучении!');
    await click('#pt-check'); await sleep(900);
    await main.tall(1450); await sleep(300);
    await main.shot('19-paths-preview.png');
    await click('#pt-add'); await sleep(900);
    await main.shot('20-paths-installed.png');
    await main.normal();
    await tab('tree');
    await btnText('#v-tree .filter', (await main.ev(`[...document.querySelectorAll('#v-tree .filter button')].map(b=>b.textContent).find(x=>x.startsWith('Интеллект'))`)));
    await sleep(500);
    const pid = await main.ev(`window.api.rpgState().then((s) => s.paths.find((p) => p.name === 'Испанский с нуля').id)`);
    await main.ev(`document.querySelector('#v-tree svg.tree .node[data-id="${pid}.a2"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(500);
    await main.tall(1100); await sleep(300);
    await main.shot('21-tree-path.png');
    await main.normal();
    await tab('exp');
    await main.ev(`(()=>{const c=document.querySelector('#v-exp input[type=checkbox]');c.checked=true;c.dispatchEvent(new Event('change'))})()`); await sleep(700);
    await main.ev(`(()=>{const l=[...document.querySelectorAll('#v-exp label')].find(l=>l.textContent.includes('Включить недельные цели'));const c=l.querySelector('input');c.checked=true;c.dispatchEvent(new Event('change'))})()`); await sleep(600);

    // ---- нейросеть по API: настройка и окно «что уйдёт» (ключ вымышленный, наружу ничего не отправляется) ----
    await main.ev(`document.getElementById('ai-enabled').checked = true`);
    await setIn('#ai-model', 'gpt-4o');
    await setIn('#ai-key', 'sk-demo-key-123456');
    await click('#ai-save'); await sleep(900);
    await main.ev(`document.getElementById('ai-panel').scrollIntoView()`); await sleep(300);
    await main.tall(1700); await sleep(300);
    await main.shot('17-expert.png');
    await main.normal();
    await tab('paths');
    await setIn('#pt-request', 'Научиться танго');
    await click('#pt-ask'); await sleep(700);
    await main.tall(1250); await sleep(300);
    await main.shot('22-paths-api-send.png');
    await main.normal();
    await click('#pt-send-cancel');
    // ---- автопланирование: включаем и смотрим календарь с событиями, которые поставило приложение ----
    await main.ev(`(()=>{const set=(id,x)=>{const e=document.getElementById(id);e.value=String(x)};document.getElementById('ap-on').checked=true;set('ap-pref','evening');set('ap-from','08:00');set('ap-to','23:00');set('ap-min',1);set('ap-max',2);set('ap-dur',45)})()`);
    await main.tall(1000); await sleep(300);
    await click('#ap-save'); await sleep(1500);
    await main.ev(`window.scrollTo(0, 0); document.getElementById('ap-card').scrollIntoView()`); await sleep(300);
    await main.shot('23-autoplan.png');
    await main.normal();
    await tab('cal'); await sleep(500);
    await main.shot('24-calendar-auto.png');
    console.log('готово');
    main.close(); pop.close();
  } catch (e) {
    console.log('ОШИБКА', e);
    process.exitCode = 1;
  } finally {
    child.kill();
  }
})();
