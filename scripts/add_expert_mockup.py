"""Вставляет макет экспертного режима (REQ-13.x) в prototype/demo_full.html. Идемпотентен: второй прогон ничего не делает."""
import shutil

P = r'D:\Kimi\Дзюкурэн\prototype\demo_full.html'
BAK = r'D:\Kimi\Дзюкурэн\out\demo_full.before_expert.html'

raw = open(P, encoding='utf-8', newline='').read()
if 'id="expert"' in raw:
    print('уже вставлено'); raise SystemExit
shutil.copy(P, BAK)
nl = '\r\n' if '\r\n' in raw else '\n'
s = raw.replace('\r\n', '\n')


def sub(old, new):
    global s
    assert s.count(old) == 1, old[:60]
    s = s.replace(old, new)


sub('    <button data-v="char">Персонаж <span class="phase">МАКЕТ</span></button>',
    '    <button data-v="expert">Эксперт <span class="phase">МАКЕТ</span></button>\n'
    '    <button data-v="char">Персонаж <span class="phase">МАКЕТ</span></button>')

HTML = '''<!-- ЭКСПЕРТНЫЙ РЕЖИМ -->
<section class="view" id="expert">
  <div class="habwrap">
    <div class="balhead"><h2>Экспертный режим</h2><span class="dim">REQ-13.x · по умолчанию выключен · для тех, кому нужна строгость</span></div>
    <div class="box" style="max-width:860px">
      <label style="font-size:15px"><input type="checkbox" id="ex-on"> <b>Включить экспертный режим</b></label>
      <p class="dim" style="margin:8px 0 0;max-width:760px">Обычно в «Дзюкурэн» нет штрафов: пропуск ничего не отнимает. Здесь можно включить строгость: невыполненное запланированное снижает опыт, а часть дел отмечается не каждый день, а «N раз в неделю». Две функции включаются независимо.</p>
    </div>
    <div id="ex-body">
    <div class="box" style="max-width:860px;margin-top:14px">
      <h3>РЕГРЕСС: НЕВЫПОЛНЕННОЕ СНИЖАЕТ ОПЫТ</h3>
      <label><input type="checkbox" id="ex-reg"> Включить регресс</label>
      <div class="row" style="display:flex;gap:18px;flex-wrap:wrap;align-items:center;margin-top:10px">
        <label class="dim">Штраф: <b id="ex-pv" style="color:var(--gold2)">50</b>% от опыта за выполнение <input type="range" id="ex-pct" min="10" max="100" step="10" value="50" style="vertical-align:middle"></label>
        <label class="dim">Льгота: <select class="fld" id="ex-grace" style="display:inline-block;width:auto;margin:0 4px"><option value="0">0</option><option value="1" selected>1</option><option value="2">2</option><option value="3">3</option></select> дн. на отметку</label>
        <label class="dim">Потолок потерь в день: <b id="ex-cv" style="color:var(--gold2)">30</b>% от опыта за 7 дней <input type="range" id="ex-cap" min="10" max="50" step="5" value="30" style="vertical-align:middle"></label>
      </div>
      <div class="row" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:6px">
        <label class="dim"><input type="checkbox" id="ex-vac"> Пауза «Отпуск / болезнь»: с</label>
        <input class="fld" type="date" id="ex-v1" style="width:auto;margin:0"><span class="dim">по</span><input class="fld" type="date" id="ex-v2" style="width:auto;margin:0">
        <span class="dim" id="ex-vst"></span>
      </div>
      <div class="hint">Что не отнимается: освоенные узлы (кю и даны) остаются; опыт узла не ниже 0; уровень героя не падает ниже уровня последнего освоенного узла. «Отложено» не считается невыполненным. Опоздал с отметкой в пределах льготы, и штрафа нет. Колесо баланса регресс не трогает.</div>
      <h3 style="margin-top:14px">ЖУРНАЛ ШТРАФОВ <span class="dim" id="ex-jt"></span></h3>
      <div id="ex-jl"></div>
      <div class="io" style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <span class="dim">Проба:</span>
        <select class="fld" id="ex-ev" style="width:auto;margin:0"></select>
        <button class="sbtn" id="ex-miss">Пропустить</button>
        <span class="dim" id="ex-sim"></span>
      </div>
    </div>
    <div class="box" style="max-width:860px;margin-top:14px">
      <h3>НЕДЕЛЬНЫЕ ЦЕЛИ: «N РАЗ В НЕДЕЛЮ»</h3>
      <label><input type="checkbox" id="ex-wk"> Включить недельные цели</label>
      <p class="dim" style="margin:8px 0">Неделя идёт с понедельника по воскресенье. Отмечать можно в любой день; пока норма недели не набрана, дело висит в «Сегодня». Итог недели подводится в воскресенье вечером или при первом запуске в новой неделе. Серия по такому делу считается неделями (+50 XP за 4 недели подряд).</p>
      <div id="ex-wl"></div>
      <div class="dim" id="ex-wsum" style="margin-top:10px;font-size:12.5px"></div>
    </div>
    <p class="dim" style="max-width:860px;font-size:12px;margin-top:14px">Макет: числа (50%, льгота 1 день, потолок 30%) — предложение, сверяются при реализации. В приложении штраф пишется отдельной записью журнала с минусом, прошлые записи не правятся.</p>
    </div>
  </div>
</section>

<!-- БАЛАНС -->'''
sub('<!-- БАЛАНС -->', HTML)

JS = r'''/* ---------- экспертный режим (макет REQ-13.x) ---------- */
const EXK = 'dzy-expert-demo';
const EX = { on: false, reg: false, wk: false, pct: 50, grace: 1, cap: 30, vac: false, v1: '', v2: '' };
try { Object.assign(EX, JSON.parse(localStorage.getItem(EXK) || '{}')); } catch (e) {}
const exSave = () => { try { localStorage.setItem(EXK, JSON.stringify(EX)); } catch (e) {} };
const EX_EV = [{ n: 'Тренировка айкидо (вт)', xp: 120 }, { n: 'Иайдо, кихон', xp: 90 }, { n: 'Годовой чек-ап: записаться', xp: 60 }, { n: 'Привычка «Зарядка»', xp: 15 }];
const EX_J = [{ n: 'Тренировка айкидо (сб)', d: '17.10', base: 120, f: false }, { n: 'Привычка «Сон 7 ч»', d: '19.10', base: 15, f: false }, { n: 'Иайдо, кихон', d: '21.10', base: 90, f: false }];
const EX_W = [
  { n: 'Силовая / ОФП', per: 2, done: 1, streak: 3 }, { n: 'Свободная практика иайдо', per: 1, done: 1, streak: 5 },
  { n: 'Недельный итог', per: 1, done: 0, streak: 2 }, { n: 'Шаги 7 000', per: 0, done: 5, streak: 12 }, { n: 'Дыхание / медитация', per: 3, done: 2, streak: 0 }
];
const exPen = (b) => Math.round(b * EX.pct / 100);
function drawExpert() {
  $('#ex-on').checked = EX.on; $('#ex-reg').checked = EX.reg; $('#ex-wk').checked = EX.wk; $('#ex-pct').value = EX.pct; $('#ex-pv').textContent = EX.pct;
  $('#ex-grace').value = EX.grace; $('#ex-cap').value = EX.cap; $('#ex-cv').textContent = EX.cap; $('#ex-vac').checked = EX.vac; $('#ex-v1').value = EX.v1; $('#ex-v2').value = EX.v2;
  $('#ex-body').style.opacity = EX.on ? 1 : .35; $('#ex-body').style.pointerEvents = EX.on ? '' : 'none';
  $('#ex-vst').textContent = EX.vac ? (EX.v1 && EX.v2 ? 'штрафы в эти даты не копятся' : 'укажи обе даты') : '';
  const live = EX.on && EX.reg;
  const tot = EX_J.filter((x) => !x.f).reduce((a, x) => a + exPen(x.base), 0);
  $('#ex-jt').textContent = live ? '· всего −' + tot + ' XP' : '· регресс выключен, штрафы не начисляются';
  $('#ex-jl').innerHTML = EX_J.length ? EX_J.map((x, i) => `<div style="display:flex;gap:10px;align-items:center;padding:4px 0;border-bottom:1px solid var(--edge);opacity:${live ? 1 : .5}"><span class="dim" style="width:46px">${x.d}</span><span style="flex:1">${x.n}</span><b style="color:${x.f ? 'var(--dim)' : '#d9695b'};${x.f ? 'text-decoration:line-through' : ''}">−${exPen(x.base)} XP</b><button class="sbtn" data-i="${i}">${x.f ? 'Вернуть' : 'Простить'}</button></div>`).join('') : '<div class="dim">Пока без штрафов.</div>';
  $('#ex-jl').querySelectorAll('button').forEach((b) => b.onclick = () => { EX_J[+b.dataset.i].f = !EX_J[+b.dataset.i].f; drawExpert(); });
  $('#ex-ev').innerHTML = EX_EV.map((x, i) => `<option value="${i}">${x.n} · +${x.xp} XP</option>`).join('');
  $('#ex-wl').innerHTML = EX_W.map((w, i) => {
    const per = EX.wk ? w.per : 0, got = Math.min(w.done, 7);
    const dots = per ? Array.from({ length: per }, (_, k) => `<i style="display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:4px;border:1px solid var(--gold);background:${k < w.done ? 'var(--gold)' : 'transparent'}"></i>`).join('') : `<span class="dim">каждый день, на этой неделе ${got} из 7</span>`;
    return `<div style="display:flex;gap:12px;align-items:center;padding:5px 0;border-bottom:1px solid var(--edge)"><span style="width:220px">${w.n}</span><select class="fld" data-i="${i}" style="width:auto;margin:0" ${EX.wk ? '' : 'disabled'}><option value="0"${per === 0 ? ' selected' : ''}>каждый день</option>${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}"${per === n ? ' selected' : ''}>${n} раз в неделю</option>`).join('')}</select><span style="flex:1">${dots}</span><span class="dim">серия ${w.streak}${per ? ' нед.' : ' дн.'}</span></div>`;
  }).join('');
  $('#ex-wl').querySelectorAll('select').forEach((sel) => sel.onchange = () => { EX_W[+sel.dataset.i].per = +sel.value; drawExpert(); });
  const gaps = EX.wk ? EX_W.reduce((a, w) => a + (w.per ? Math.max(0, w.per - w.done) : 0), 0) : 0;
  $('#ex-wsum').textContent = EX.wk ? `Если неделя закончится сейчас: недобрано вхождений ${gaps}` + (live && gaps ? ` → штраф за каждое по правилу регресса (${EX.pct}% от опыта за выполнение).` : '. Регресс выключен, штрафа нет.') : 'Недельные цели выключены: всё считается по дням.';
}
$('#ex-on').onchange = (e) => { EX.on = e.target.checked; exSave(); drawExpert(); };
$('#ex-reg').onchange = (e) => { EX.reg = e.target.checked; exSave(); drawExpert(); };
$('#ex-wk').onchange = (e) => { EX.wk = e.target.checked; exSave(); drawExpert(); };
$('#ex-pct').oninput = (e) => { EX.pct = +e.target.value; exSave(); drawExpert(); };
$('#ex-cap').oninput = (e) => { EX.cap = +e.target.value; exSave(); drawExpert(); };
$('#ex-grace').onchange = (e) => { EX.grace = +e.target.value; exSave(); };
$('#ex-vac').onchange = (e) => { EX.vac = e.target.checked; exSave(); drawExpert(); };
$('#ex-v1').onchange = (e) => { EX.v1 = e.target.value; exSave(); drawExpert(); };
$('#ex-v2').onchange = (e) => { EX.v2 = e.target.value; exSave(); drawExpert(); };
$('#ex-miss').onclick = () => {
  const e = EX_EV[+$('#ex-ev').value];
  if (!(EX.on && EX.reg)) { $('#ex-sim').textContent = 'Регресс выключен: пропуск ничего не отнимает.'; return; }
  EX_J.push({ n: e.n, d: 'сегодня', base: e.xp, f: false }); drawExpert();
  $('#ex-sim').textContent = `Пропущено «${e.n}»: −${exPen(e.xp)} XP (за выполнение дали бы +${e.xp}). Отметь с опозданием в пределах льготы (${EX.grace} дн.), и штрафа не будет.`;
};

/* ---------- вкладки, панель, старт ---------- */'''
sub('/* ---------- вкладки, панель, старт ---------- */', JS)
sub("  if (b.dataset.v === 'integ') drawInteg();", "  if (b.dataset.v === 'integ') drawInteg();\n  if (b.dataset.v === 'expert') drawExpert();")

open(P, 'w', encoding='utf-8', newline='').write(s.replace('\n', nl))
print('ok', len(s))
