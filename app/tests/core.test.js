'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { expandDates, snoozeTarget, snoozeLabel, occurrenceTs } = require('../core/scheduler');
const { openDb, createStore } = require('../core/store');

// 2026-10-02 — пятница. чт=1.10 и 8.10, вт=6.10, сб=3.10 и 10.10.
const at = (date, time = '00:00') => occurrenceTs(date, time);
const mk = (clockRef) => createStore(openDb(':memory:'), () => clockRef.now);

test('weekly вт/чт/сб раскрывается в нужные даты', () => {
  const ev = { start_date: '2026-10-01', repeat: 'weekly', repeat_days: [2, 4, 6], until: null };
  assert.deepEqual(expandDates(ev, '2026-10-01', '2026-10-11'), ['2026-10-01', '2026-10-03', '2026-10-06', '2026-10-08', '2026-10-10']);
});

test('разовое событие — одна дата, и только в диапазоне', () => {
  const ev = { start_date: '2026-10-05', repeat: 'none', repeat_days: [], until: null };
  assert.deepEqual(expandDates(ev, '2026-10-01', '2026-10-31'), ['2026-10-05']);
  assert.deepEqual(expandDates(ev, '2026-10-06', '2026-10-31'), []);
});

test('daily уважает until и start_date', () => {
  const ev = { start_date: '2026-10-03', repeat: 'daily', repeat_days: [], until: '2026-10-05' };
  assert.deepEqual(expandDates(ev, '2026-10-01', '2026-10-31'), ['2026-10-03', '2026-10-04', '2026-10-05']);
});

test('weekly без дней — день недели даты старта', () => {
  const ev = { start_date: '2026-10-02', repeat: 'weekly', repeat_days: [], until: null };
  assert.deepEqual(expandDates(ev, '2026-10-02', '2026-10-16'), ['2026-10-02', '2026-10-09', '2026-10-16']);
});

test('отложить: 5/10/30 минут', () => {
  const now = at('2026-10-02', '12:00');
  assert.equal(snoozeTarget(5, now), now + 5 * 60000);
  assert.equal(snoozeTarget(30, now), now + 30 * 60000);
  assert.throws(() => snoozeTarget(7, now));
});

test('отложить адаптивно: до 18:00 «Вечером» 20:00, с 18:00 «Завтра» 09:00', () => {
  const day = at('2026-10-02', '17:59');
  const eve = at('2026-10-02', '18:00');
  assert.equal(snoozeTarget('adaptive', day), at('2026-10-02', '20:00'));
  assert.equal(snoozeLabel(day), 'Вечером');
  assert.equal(snoozeTarget('adaptive', eve), at('2026-10-03', '09:00'));
  assert.equal(snoozeLabel(eve), 'Завтра');
});

test('событие не показывается раньше срока и показывается в срок', () => {
  const c = { now: at('2026-10-02', '09:00') };
  const s = mk(c);
  s.addEvent({ title: 'Тренировка', start_date: '2026-10-02', time: '10:00' });
  assert.equal(s.getDue(c.now).length, 0);
  c.now = at('2026-10-02', '10:00');
  const due = s.getDue(c.now);
  assert.equal(due.length, 1);
  assert.equal(due[0].missed, false);
});

test('пропущенные при старте: комп был выключен, помечены missed', () => {
  const c = { now: at('2026-10-01', '09:00') };
  const s = mk(c);
  s.addEvent({ title: 'Тренировка', start_date: '2026-10-01', time: '18:00', repeat: 'daily' });
  s.setMeta('last_run', at('2026-10-01', '17:00'));
  c.now = at('2026-10-02', '08:00'); // включили наутро
  const due = s.getDue(c.now);
  assert.equal(due.length, 1);
  assert.equal(due[0].date, '2026-10-01');
  assert.equal(due[0].missed, true);
});

test('событие, созданное «задним числом», не засыпает пропущенными до своего создания', () => {
  const c = { now: at('2026-10-02', '12:00') };
  const s = mk(c);
  s.setMeta('last_run', at('2026-10-02', '11:00'));
  s.addEvent({ title: 'Дзен', start_date: '2026-09-01', time: '07:00', repeat: 'daily' });
  assert.equal(s.getDue(c.now).length, 0);
});

test('первый запуск без last_run: вчерашнее не всплывает, сегодняшнее — да', () => {
  const c = { now: at('2026-10-01', '09:00') };
  const s = mk(c);
  s.addEvent({ title: 'Дзен', start_date: '2026-10-01', time: '18:00', repeat: 'daily' });
  c.now = at('2026-10-02', '19:00'); // last_run никогда не писался
  assert.deepEqual(s.getDue(c.now).map((d) => d.date), ['2026-10-02']);
});

test('простой 3 дня: пропущенное видно, даже если last_run уже перезаписан тиком', () => {
  const c = { now: at('2026-09-28', '09:00') };
  const s = mk(c);
  s.addEvent({ title: 'Дзен', start_date: '2026-09-28', time: '18:00', repeat: 'daily' });
  const since = at('2026-09-29', '10:00'); // последний запуск до простоя
  c.now = at('2026-10-02', '08:00');
  s.setMeta('last_run', c.now); // первый тик уже записал «сейчас»
  assert.deepEqual(s.getDue(c.now, since).map((d) => d.date), ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01']);
});

test('выполнено и пропущено убирают из списка, переоткрытие не нужно', () => {
  const c = { now: at('2026-10-02', '10:00') };
  const s = mk(c);
  c.now = at('2026-10-02', '09:00');
  const id = s.addEvent({ title: 'А', start_date: '2026-10-02', time: '09:30' });
  s.addEvent({ title: 'Б', start_date: '2026-10-02', time: '09:40' });
  c.now = at('2026-10-02', '10:00');
  assert.equal(s.getDue(c.now).length, 2);
  s.complete(id, '2026-10-02', 1);
  const left = s.getDue(c.now);
  assert.deepEqual(left.map((d) => d.title), ['Б']);
  s.skip(left[0].event_id, '2026-10-02');
  assert.equal(s.getDue(c.now).length, 0);
});

test('отложенное возвращается после snooze_until, не раньше', () => {
  const c = { now: at('2026-10-02', '09:00') };
  const s = mk(c);
  const id = s.addEvent({ title: 'А', start_date: '2026-10-02', time: '09:30' });
  c.now = at('2026-10-02', '09:30');
  const until = s.snooze(id, '2026-10-02', 10);
  assert.equal(until, c.now + 10 * 60000);
  assert.equal(s.getDue(c.now + 9 * 60000).length, 0);
  const back = s.getDue(until);
  assert.equal(back.length, 1);
  assert.equal(back[0].missed, false);
  assert.equal(back[0].ready, until, 'ready = момент возврата, по нему звонок различает повторное напоминание');
});

test('валидация: пустое название, кривое время, кривой день недели', () => {
  const s = mk({ now: 0 });
  assert.throws(() => s.addEvent({ title: '  ', start_date: '2026-10-02', time: '10:00' }), /Название/);
  assert.throws(() => s.addEvent({ title: 'x', start_date: '2026-10-02', time: '25:00' }), /время/);
  assert.throws(() => s.addEvent({ title: 'x', start_date: '2026-10-02', time: '10:00', repeat: 'weekly', repeat_days: [8] }), /Дни/);
});

test('календарь: статусы экземпляров и каскадное удаление', () => {
  const c = { now: at('2026-10-02', '09:00') };
  const s = mk(c);
  const id = s.addEvent({ title: 'Т', start_date: '2026-10-06', time: '19:00', repeat: 'weekly', repeat_days: [2] });
  s.complete(id, '2026-10-06', null);
  const occ = s.occurrencesInRange('2026-10-01', '2026-10-14');
  assert.deepEqual(occ.map((o) => [o.date, o.status]), [['2026-10-06', 'done'], ['2026-10-13', 'pending']]);
  s.deleteEvent(id);
  assert.equal(s.occurrencesInRange('2026-10-01', '2026-10-14').length, 0);
});

test('русский текст переживает запись в БД', () => {
  const s = mk({ now: 0 });
  const id = s.addEvent({ title: 'Иайдо: ката «Мае»', note: 'взять бокэн', start_date: '2026-10-02', time: '19:00' });
  assert.equal(s.getEvent(id).title, 'Иайдо: ката «Мае»');
});
