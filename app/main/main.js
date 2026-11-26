'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, dialog, shell, clipboard, safeStorage } = require('electron');
const { openDb, createStore } = require('../core/store');
const { exportData, importData } = require('../core/exchange');
const sounds = require('../core/sounds');
const { loadPack } = require('../core/tree');
const { createProgress } = require('../core/progress');
const { createHabitService } = require('../core/habitService');
const { createRegress } = require('../core/regressService');
const { buildState } = require('../core/view');
const { createOnboarding } = require('../core/onboarding');
const { createAchievements } = require('../core/achievements');
const { createTemplates } = require('../core/templates');
const { createPresets } = require('../core/presets');
const { createPaths } = require('../core/paths');
const { createAutoplan } = require('../core/autoplan');
const ai = require('../core/ai');
const dataJson = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '../data', f), 'utf8'));

app.setName('dzyukuren'); // userData = %APPDATA%\dzyukuren
const TICK_MS = 30 * 1000;
const hiddenStart = process.argv.includes('--hidden');
const GUIDE_URL = 'https://github.com/Misurugi/dzyukuren/blob/main/GUIDE.md'; // справка: открывается только этот адрес, окно своего не передаёт

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let db, store, pack, habitSvc, regress, progress, onboarding, achievements, templates, presets, paths, autoplan, mainWin, popupWin, audioWin, tray, quitting = false, sinceStart = 0;
  const announced = new Set(); // ключи уже прозвонивших напоминаний (с учётом момента возврата после отложения)
  const sentFiles = new Set(); // какие файлы звуков уже отправлены окну-плееру
  const dismissed = new Set(); // ключи, которые пользователь закрыл крестиком; живут до перезапуска
  const key = (d) => `${d.event_id}|${d.date}`;

  // Рабочий пак зависит от включённых шаблонов; progress ничего не держит, кроме пака, поэтому его проще пересоздать
  // Рабочий пак: встроенный пак без выключенных шаблонов плюс узлы установленных Путей
  const activePack = () => { const b = templates.activePack(); return { ...b, nodes: b.nodes.concat(paths.nodes()) }; };
  // Кандидаты автопланирования: доступные узлы (не корни), сначала те, где прогресс уже идёт; узлы с флагом no_auto пропускаем
  const autoCandidates = () => {
    const res = progress.sync();
    return activePack().nodes.map((n, i) => ({ n, i, st: res.status.get(n.id) }))
      .filter(({ n, st }) => st && st.status === 'available' && n.kind !== 'root' && !n.no_auto)
      .sort((a, b) => b.st.progress - a.st.progress || a.i - b.i)
      .map(({ n }) => ({ id: n.id, title: n.title, value_type: n.conds.some((c) => c.type === 'record' || c.type === 'sum') ? 'count' : 'mark' }));
  };
  const runAuto = () => { try { autoplan.sync(); } catch (e) { console.error('autoplan:', e.message); } }; // автоплан не должен ронять календарь
  const rebuildProgress = () => { progress = createProgress(store, activePack(), {}, () => Date.now(), habitSvc, regress); };

  app.on('second-instance', showMain);

  app.whenReady().then(() => {
    db = openDb(path.join(app.getPath('userData'), 'dzyukuren.db'));
    store = createStore(db);
    pack = loadPack(dataJson('branches.json'));
    habitSvc = createHabitService(store, dataJson('habits.json').habits);
    regress = createRegress(store, habitSvc);
    onboarding = createOnboarding(store, pack.branches.map((b) => b.id));
    templates = createTemplates(store, pack);
    paths = createPaths(store, pack);
    rebuildProgress();
    autoplan = createAutoplan(store, { candidates: autoCandidates });
    achievements = createAchievements(store, pack);
    presets = createPresets(store, pack, achievements);
    sinceStart = Number(store.getMeta('last_run')) || 0; // до первого тика, который перезапишет last_run
    registerIpc();
    createTray();
    createAudio();
    createMain();
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true, name: 'Dzyukuren', args: ['--hidden'] });
    tick(); // сначала показать пропущенное с прошлого запуска, потом уже двигать last_run
    setInterval(tick, TICK_MS);
  });

  // Остаёмся жить в трее, пока явно не выбрали «Выход».
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => { quitting = true; });

  function createMain() {
    mainWin = new BrowserWindow({
      width: 1100, height: 760, minWidth: 820, minHeight: 600,
      show: !hiddenStart, backgroundColor: '#14110d', title: 'Дзюкурэн', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    mainWin.loadFile(path.join(__dirname, '../renderer/index.html'));
    mainWin.on('close', (e) => {
      if (!quitting) { e.preventDefault(); mainWin.hide(); }
    });
  }

  function showMain() {
    if (!mainWin) return;
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
  }

  function createTray() {
    const icon = nativeImage.createFromPath(path.join(__dirname, '../renderer/tray.png'));
    tray = new Tray(icon);
    tray.setToolTip('Дзюкурэн');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Открыть календарь', click: showMain },
      { type: 'separator' },
      { label: 'Выход', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', showMain);
  }

  function pendingToShow() {
    return store.getDue(Date.now(), sinceStart).filter((d) => !dismissed.has(key(d)));
  }

  function tick() {
    const now = Date.now();
    runAuto();
    const due = pendingToShow();
    ringNew(due);
    if (due.length) openPopup(); else if (popupWin) refreshPopup();
    store.setMeta('last_run', now);
    try { progress.sync(now); } catch (e) { console.error('sync:', e.message); } // штрафы и освоение узлов не должны ронять напоминания
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('data-changed');
  }

  // Звонок на то, что ещё не звенело: «пропущенное», если все новые уже просрочены, иначе обычное напоминание.
  function ringNew(due) {
    const fresh = due.filter((d) => !announced.has(`${key(d)}|${d.ready}`));
    if (!fresh.length) return;
    fresh.forEach((d) => announced.add(`${key(d)}|${d.ready}`));
    playSound(fresh.every((d) => d.missed) ? 'reminder_missed' : 'reminder');
  }

  // Скрытое окно-плеер: popup закрывается сразу после «Выполнено», и звук в нём оборвался бы.
  let audioReady;
  function createAudio() {
    audioWin = new BrowserWindow({
      show: false, width: 1, height: 1,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },
    });
    audioReady = new Promise((r) => audioWin.webContents.once('did-finish-load', r));
    audioWin.loadFile(path.join(__dirname, '../renderer/audio.html'));
  }

  async function playSound(trigger, preview = false) {
    const r = sounds.resolve(sounds.load(store), trigger, preview);
    if (!r) return false;
    const file = path.join(app.getPath('userData'), 'sounds', r.file);
    const msg = { trigger, file: r.file, mime: r.mime, volume: r.volume };
    if (!sentFiles.has(r.file)) {
      try { msg.bytes = fs.readFileSync(file); } catch { return false; } // файл пропал — тишина, а не падение
      sentFiles.add(r.file);
    }
    await audioReady;
    if (!audioWin.isDestroyed()) audioWin.webContents.send('play', msg);
    return true;
  }

  function soundsState() {
    return { triggers: sounds.TRIGGERS, settings: sounds.load(store) };
  }

  async function pickSound(trigger) {
    let file = process.env.DZY_TEST_SOUND_FILE || null;
    if (!file) {
      const r = await dialog.showOpenDialog(mainWin, {
        title: 'Выбери звук', properties: ['openFile'],
        filters: [{ name: 'Звуки', extensions: ['mp3', 'wav', 'ogg', 'm4a'] }],
      });
      if (r.canceled || !r.filePaths[0]) return { ok: false, message: '', ...soundsState() };
      file = r.filePaths[0];
    }
    try {
      const ext = path.extname(file);
      sounds.validatePick(path.basename(file), fs.statSync(file).size, ext);
      const dir = path.join(app.getPath('userData'), 'sounds');
      fs.mkdirSync(dir, { recursive: true });
      const stored = `${crypto.randomUUID()}${ext.toLowerCase()}`;
      fs.copyFileSync(file, path.join(dir, stored));
      const old = sounds.load(store).slots[trigger];
      sounds.setSlot(store, trigger, { file: stored, name: path.basename(file), volume: old ? old.volume : 1 });
      dropFile(old && old.file);
      return { ok: true, message: `Загружено: ${path.basename(file)}`, ...soundsState() };
    } catch (e) {
      return { ok: false, message: e.message, ...soundsState() };
    }
  }

  function dropFile(name) {
    if (!name) return;
    sentFiles.delete(name);
    try { fs.unlinkSync(path.join(app.getPath('userData'), 'sounds', name)); } catch { /* уже нет */ }
  }

  function openPopup() {
    if (popupWin && !popupWin.isDestroyed()) { refreshPopup(); return; }
    const wa = screen.getPrimaryDisplay().workArea;
    const w = 420, h = 360;
    popupWin = new BrowserWindow({
      width: w, height: h, x: wa.x + wa.width - w - 16, y: wa.y + wa.height - h - 16,
      frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false,
      backgroundColor: '#14110d', focusable: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    popupWin.setAlwaysOnTop(true, 'screen-saver');
    popupWin.loadFile(path.join(__dirname, '../renderer/popup.html'));
    popupWin.once('ready-to-show', () => popupWin.showInactive());
    popupWin.on('closed', () => { popupWin = null; });
  }

  function refreshPopup() {
    if (!popupWin || popupWin.isDestroyed()) return;
    if (!pendingToShow().length) popupWin.close();
    else popupWin.webContents.send('data-changed');
  }

  function registerIpc() {
    const h = (name, fn) => ipcMain.handle(name, (_e, ...a) => fn(...a));
    h('events:list', () => store.listEvents());
    // Событие, сохранённое человеком, становится его собственным: признак auto снимается, автоплан его больше не трогает
    h('events:save', (ev) => {
      let id = ev.id;
      if (id) store.updateEvent(id, { ...ev, auto: false }); else id = store.addEvent({ ...ev, auto: false });
      runAuto(); // своё событие может освободить узел в плане или занять слот
      return id;
    });
    h('events:delete', (id) => { autoplan.forget(id); store.deleteEvent(id); changed(); });
    h('occ:range', (from, to) => store.occurrencesInRange(from, to));
    h('due:list', () => pendingToShow());
    h('due:snoozeLabel', () => require('../core/scheduler').snoozeLabel(Date.now()));
    h('occ:complete', (id, date, value) => { store.complete(id, date, value); changed(); });
    h('occ:skip', (id, date) => { store.skip(id, date); changed(); });
    h('occ:snooze', (id, date, kind) => { store.snooze(id, date, kind); changed(); });
    h('occ:reopen', (id, date) => { store.reopen(id, date); changed(); });
    h('popup:dismiss', (keys) => { keys.forEach((k) => dismissed.add(k)); if (popupWin) popupWin.close(); });
    h('app:showMain', () => showMain());
    h('sounds:get', () => soundsState());
    h('sounds:pick', pickSound);
    h('sounds:clear', (t) => { const old = sounds.load(store).slots[t]; sounds.clearSlot(store, t); dropFile(old && old.file); return soundsState(); });
    h('sounds:slotVolume', (t, v) => { sounds.setSlotVolume(store, t, v); return soundsState(); });
    h('sounds:global', (g) => { sounds.setGlobal(store, g); return soundsState(); });
    h('sounds:play', (t) => playSound(t));
    h('sounds:preview', (t) => playSound(t, true));
    // ---- RPG: состояние и действия. Ошибки ввода уходят в окно текстом, а не исключением.
    const safe = (fn) => (...a) => { try { fn(...a); changed(); return { ok: true, message: '' }; } catch (e) { return { ok: false, message: e.message }; } };
    h('rpg:state', () => buildState({ pack: activePack(), res: progress.sync(), habitSvc, regress, store, onboarding, achievements, templates: templates.list(), presets: presets.list(), paths: paths.list(), autoplan: autoplan.summary() }));
    h('ach:add', safe((a) => { achievements.add(a); }));
    h('ach:remove', safe((id) => { achievements.remove(id); }));
    h('app:version', () => app.getVersion());
    h('app:openGuide', async () => {
      if (testFile()) return { ok: true, message: GUIDE_URL }; // смоук: браузер не открываем
      try { await shell.openExternal(GUIDE_URL); return { ok: true, message: '' }; } catch (e) { return { ok: false, message: `Не удалось открыть справку: ${e.message}` }; }
    });
    // ---- Пути: запрос к нейросети, проверка ответа, установка. Ответ нейросети — недоверенные данные (core/paths.js).
    const res = (fn) => { try { return { ok: true, message: '', ...fn() }; } catch (e) { return { ok: false, message: e.message }; } };
    h('path:prompt', (request) => res(() => ({ text: paths.prompt(request) })));
    h('path:convertPrompt', (text) => res(() => ({ text: paths.convertPrompt(text) })));
    h('path:check', (text) => { const c = paths.check(text); return c.ok ? { ok: true, message: '', record: c.record } : { ok: false, message: c.message, needConvert: c.needConvert }; });
    h('path:add', safe((text) => { paths.add(text); rebuildProgress(); }));
    h('path:remove', safe((id) => { paths.remove(id); rebuildProgress(); }));
    // ---- Ручной конструктор Пути: дисциплины и кубики. Каждая мутация проверена ядром и откатывается при ошибке.
    h('path:create', (name) => res(() => { const id = paths.create(name); rebuildProgress(); changed(); return { id }; }));
    h('path:discAdd', safe((id, d) => { paths.addDiscipline(id, d); rebuildProgress(); }));
    h('path:discRemove', safe((id, i) => { paths.removeDiscipline(id, i); rebuildProgress(); }));
    h('path:nodeAdd', (id, i, node) => res(() => { const key = paths.addNode(id, i, node); rebuildProgress(); changed(); return { key }; }));
    h('path:nodeEdit', safe((id, i, key, patch) => { paths.editNode(id, i, key, patch); rebuildProgress(); }));
    h('path:nodeRemove', safe((id, i, key) => { paths.removeNode(id, i, key); rebuildProgress(); }));
    h('path:nodeMove', safe((id, from, key, to) => { paths.moveNode(id, from, key, to); rebuildProgress(); }));
    h('path:taskAdd', safe((id, t) => { paths.addTask(id, t); }));
    h('path:taskToggle', safe((id, t) => { paths.toggleTask(id, t); }));
    h('path:taskRemove', safe((id, t) => { paths.removeTask(id, t); }));
    h('clip:write', (text) => {
      if (typeof text !== 'string' || !text || text.length > 200000) return { ok: false, message: 'Нечего копировать' };
      clipboard.writeText(text);
      return { ok: true, message: '' };
    });
    // ---- Нейросеть по API: только экспертный режим. Ключ — в защищённом хранилище Windows, окно его не видит и в экспорт он не идёт.
    const aiCfg = () => ai.readConfig(store.getMeta('ai_cfg'));
    const aiKey = () => {
      const v = store.getMeta('ai_key');
      if (!v) return null;
      try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch (e) { return null; }
    };
    const aiState = () => ({ cfg: aiCfg(), hasKey: !!store.getMeta('ai_key'), canEncrypt: safeStorage.isEncryptionAvailable(), providers: ai.PROVIDERS });
    h('ai:get', () => aiState());
    h('ai:set', (cfg, key) => {
      try {
        const v = ai.validateConfig(cfg);
        if (typeof key === 'string' && key.trim()) {
          const k = ai.validateKey(key);
          if (!safeStorage.isEncryptionAvailable()) throw new Error('Защищённое хранилище Windows недоступно: ключ не сохранён');
          store.setMeta('ai_key', safeStorage.encryptString(k).toString('base64'));
        }
        store.setMeta('ai_cfg', JSON.stringify(v));
        return { ok: true, message: '', ...aiState() };
      } catch (e) { return { ok: false, message: e.message }; }
    });
    h('ai:clearKey', () => { db.prepare("DELETE FROM meta WHERE key='ai_key'").run(); return { ok: true, message: '', ...aiState() }; });
    h('ai:ask', async (kind, text) => {
      try {
        if (!habitSvc.getExpert().on) throw new Error('Нейросеть по API доступна только в экспертном режиме');
        const cfg = aiCfg();
        if (!cfg.enabled) throw new Error('Нейросеть по API выключена в настройках экспертного режима');
        const key = aiKey();
        if (!key) throw new Error('Ключ не задан или не читается: введи его заново в экспертном режиме');
        const prompt = kind === 'convert' ? paths.convertPrompt(text) : paths.prompt(text);
        return { ok: true, message: '', text: await ai.ask(cfg, key, prompt) };
      } catch (e) { return { ok: false, message: e.message }; }
    });
    h('pre:add', safe((p) => { presets.add(p); }));
    h('pre:remove', safe((id) => { presets.remove(id); }));
    h('pre:apply', safe((id, upTo) => { presets.apply(id, upTo); }));
    h('auto:set', safe((cfg) => { autoplan.setConfig(cfg); }));
    h('tpl:set', safe((id, on) => { templates.set(id, on); rebuildProgress(); }));
    h('prof:set', safe((p) => { onboarding.setProfile(p); }));
    h('br:set', safe((p) => { onboarding.setBranchPrefs(p); }));
    h('wiz:done', safe(() => { onboarding.markDone(); }));
    h('rpg:mark', safe((nodeId, value) => {
      if (!activePack().nodes.some((n) => n.id === nodeId)) throw new Error('Такого узла нет');
      store.markNode(nodeId, value == null || value === '' ? null : Number(value));
    }));
    h('rpg:calibrate', safe((ids) => { progress.calibrate(ids); }));
    h('rpg:uncalibrate', safe((id) => { store.clearCalibration(id); }));
    h('hab:record', safe((id, value) => { habitSvc.record(id, value); }));
    h('hab:add', safe((h2) => { habitSvc.addCustom(h2); }));
    h('hab:remove', safe((id) => { habitSvc.removeCustom(id); }));
    h('hab:cadence', safe((id, n) => { habitSvc.setCadence(id, n); }));
    h('exp:set', safe((patch) => { habitSvc.setExpert(patch); progress.sync(); }));
    h('reg:forgive', safe((ref) => { regress.forgive(ref); }));
    h('reg:unforgive', safe((ref) => { regress.unforgive(ref); }));
    h('data:export', exportToFile);
    h('data:import', importFromFile);
  }

  // DZY_TEST_IO_FILE — только для смоука: подменяет файловые диалоги и подтверждение.
  const testFile = () => process.env.DZY_TEST_IO_FILE || null;

  async function exportToFile() {
    let file = testFile();
    if (!file) {
      const r = await dialog.showSaveDialog(mainWin, {
        title: 'Экспорт данных',
        defaultPath: `dzyukuren-${new Date().toLocaleDateString('sv-SE')}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (r.canceled) return { ok: false, message: '' };
      file = r.filePath;
    }
    try {
      fs.writeFileSync(file, JSON.stringify(exportData(db), null, 2), 'utf8');
      return { ok: true, message: `Сохранено: ${file}` };
    } catch (e) {
      return { ok: false, message: `Не удалось сохранить: ${e.message}` };
    }
  }

  async function importFromFile() {
    let file = testFile();
    if (!file) {
      const r = await dialog.showOpenDialog(mainWin, { title: 'Импорт данных', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (r.canceled || !r.filePaths[0]) return { ok: false, message: '' };
      file = r.filePaths[0];
    }
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    } catch (e) {
      return { ok: false, message: `Файл не прочитан: ${e.message}` };
    }
    if (!testFile()) {
      const cur = store.listEvents().length;
      const a = await dialog.showMessageBox(mainWin, {
        type: 'warning', buttons: ['Заменить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Импорт',
        message: 'Заменить все текущие данные данными из файла?',
        detail: `Сейчас в приложении событий: ${cur}. Это действие нельзя отменить — сначала можно сделать экспорт.`,
      });
      if (a.response !== 0) return { ok: false, message: '' };
    }
    try {
      const n = importData(db, data);
      dismissed.clear();
      changed();
      return { ok: true, message: `Импортировано: событий ${n.events}, выполнений ${n.occurrences}` };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  function changed() {
    runAuto();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('data-changed');
    refreshPopup();
  }
}
