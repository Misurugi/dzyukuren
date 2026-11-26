'use strict';
// Скрытое окно-плеер: единственное место, где реально играет звук.
// window.__sound — последний результат, по нему смоук проверяет, что звук не просто «отправлен», а сыграл.
const urls = new Map();
let count = 0;
window.__sound = null;

window.api.onPlay(async (m) => {
  try {
    let url = urls.get(m.file);
    if (!url) {
      if (!m.bytes) throw new Error('нет данных файла');
      url = URL.createObjectURL(new Blob([m.bytes], { type: m.mime }));
      urls.set(m.file, url);
    }
    const a = new Audio(url);
    a.volume = Math.min(1, Math.max(0, m.volume));
    await a.play();
    window.__sound = { trigger: m.trigger, played: true, volume: a.volume, n: ++count };
  } catch (e) {
    window.__sound = { trigger: m.trigger, played: false, reason: String(e && e.message || e), n: ++count };
  }
});
