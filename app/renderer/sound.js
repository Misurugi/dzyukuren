'use strict';
// Общее для окон с интерфейсом: звук на триггер и звук «любой другой кнопки».
// Кнопка с data-own-sound звучит своим триггером и общий «click» не получает.
window.playSound = (trigger) => { window.api.playSound(trigger); };
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('button');
  if (b && !b.dataset.ownSound) window.playSound('click');
}, true);
