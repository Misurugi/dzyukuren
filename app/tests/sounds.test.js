'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb, createStore } = require('../core/store');
const S = require('../core/sounds');

const F1 = '11111111-1111-4111-8111-111111111111.wav';
const F2 = '22222222-2222-4222-8222-222222222222.mp3';
const mk = () => createStore(openDb(':memory:'));

test('по умолчанию звуки включены, громкость 0.8, слотов нет, и тишина на любом триггере', () => {
  const st = mk();
  const s = S.load(st);
  assert.deepEqual(s, { enabled: true, volume: 0.8, slots: {} });
  assert.equal(S.resolve(s, 'reminder'), null);
});

test('слот задаётся, переживает перезагрузку настроек, перезаписывается и очищается', () => {
  const st = mk();
  S.setSlot(st, 'reminder', { file: F1, name: 'гонг.wav' });
  assert.deepEqual(S.load(st).slots.reminder, { file: F1, name: 'гонг.wav', volume: 1 });
  S.setSlot(st, 'reminder', { file: F2, name: 'колокол.mp3', volume: 0.5 });
  assert.equal(S.load(st).slots.reminder.file, F2);
  S.clearSlot(st, 'reminder');
  assert.deepEqual(S.load(st).slots, {});
});

test('громкость итога = общая × слот, общий выключатель глушит, превью — нет', () => {
  const st = mk();
  S.setSlot(st, 'done', { file: F1, name: 'a.wav', volume: 0.5 });
  S.setGlobal(st, { volume: 0.5 });
  assert.equal(S.resolve(S.load(st), 'done').volume, 0.25);
  assert.equal(S.resolve(S.load(st), 'done').mime, 'audio/wav');
  S.setGlobal(st, { enabled: false });
  assert.equal(S.resolve(S.load(st), 'done'), null);
  assert.equal(S.resolve(S.load(st), 'done', true).file, F1);
});

test('громкость зажимается в 0..1, мусор не ломает', () => {
  const st = mk();
  S.setSlot(st, 'done', { file: F1, name: 'a', volume: 7 });
  assert.equal(S.load(st).slots.done.volume, 1);
  S.setGlobal(st, { volume: -3 });
  assert.equal(S.load(st).volume, 0);
  S.setGlobal(st, { volume: 'громко' });
  assert.equal(S.load(st).volume, 0);
});

test('неизвестный триггер и недопустимое имя файла отвергаются', () => {
  const st = mk();
  assert.throws(() => S.setSlot(st, 'nope', { file: F1, name: 'a' }), /Неизвестный триггер/);
  assert.throws(() => S.clearSlot(st, 'nope'), /Неизвестный триггер/);
  for (const bad of ['../../Windows/x.wav', 'a.wav', `${F1}.exe`, '', `..\\${F1}`, F1.replace('.wav', '.txt')]) {
    assert.throws(() => S.setSlot(st, 'done', { file: bad, name: 'a' }), /Недопустимое имя/, bad);
  }
  assert.throws(() => S.setSlotVolume(st, 'skip', 0.5), /не задан/);
});

test('битые или подделанные настройки в БД читаются терпимо и не пропускают чужие пути', () => {
  const st = mk();
  st.setMeta('sounds', '{не json');
  assert.deepEqual(S.load(st), { enabled: true, volume: 0.8, slots: {} });
  st.setMeta('sounds', JSON.stringify({ enabled: false, volume: 2, slots: {
    done: { file: F1, name: 'ok.wav', volume: 0.3 },
    nope: { file: F1, name: 'x' },
    skip: { file: '../../secret.wav', name: 'x' },
    snooze: null,
  } }));
  const s = S.load(st);
  assert.equal(s.enabled, false);
  assert.equal(s.volume, 1);
  assert.deepEqual(Object.keys(s.slots), ['done']);
});

test('проверка выбранного файла: формат, пустота, размер', () => {
  assert.equal(S.validatePick('a.mp3', 100, '.MP3'), 'audio/mpeg');
  assert.equal(S.validatePick('a.ogg', S.MAX_BYTES, '.ogg'), 'audio/ogg');
  assert.throws(() => S.validatePick('a.flac', 100, '.flac'), /не поддерживается/);
  assert.throws(() => S.validatePick('a.wav', 0, '.wav'), /пустой/);
  assert.throws(() => S.validatePick('big.wav', S.MAX_BYTES + 1, '.wav'), /больше 5 МБ/);
});

test('реестр: id уникальны и у каждого есть группа и название', () => {
  const ids = S.TRIGGERS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(S.TRIGGERS.every((t) => t.group && t.title));
});
