'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../core/ai');

const cfg = (o = {}) => ({ enabled: true, provider: 'openai', url: 'https://api.example.com/v1', model: 'gpt-x', ...o });
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

test('настройки: проверка провайдера, адреса, модели', () => {
  assert.deepEqual(A.validateConfig(cfg({ url: 'https://api.example.com/v1/' })), cfg());
  assert.throws(() => A.validateConfig(null), /объект/);
  assert.throws(() => A.validateConfig(cfg({ enabled: 'да' })), /включено/);
  assert.throws(() => A.validateConfig(cfg({ provider: 'x' })), /провайдер/);
  assert.throws(() => A.validateConfig(cfg({ model: '' })), /модель/);
  assert.doesNotThrow(() => A.validateConfig(cfg({ enabled: false, model: '' })));
  assert.throws(() => A.validateConfig(cfg({ model: 'плохая модель' })), /Модель/);
  assert.throws(() => A.validateConfig(cfg({ model: 'я'.repeat(81) })), /Модель/);
  assert.throws(() => A.validateConfig(cfg({ url: 'http://example.com' })), /https/);
  assert.doesNotThrow(() => A.validateConfig(cfg({ url: 'http://localhost:11434/v1' })));
  assert.doesNotThrow(() => A.validateConfig(cfg({ url: 'http://127.0.0.1:1234/v1' })));
  assert.throws(() => A.validateConfig(cfg({ url: 'https://user:pass@example.com' })), /логин/);
  assert.throws(() => A.validateConfig(cfg({ url: 'https://example.com/v1?key=1' })), /параметров/);
  assert.throws(() => A.validateConfig(cfg({ url: 'не ссылка' })), /ссылк/);
  assert.throws(() => A.validateConfig(cfg({ url: 'ftp://example.com' })), /https/);
  assert.throws(() => A.validateConfig(cfg({ url: 'https://example.com/' + 'a'.repeat(200) })), /символов/);
  assert.throws(() => A.validateConfig(cfg({ url: 5 })), /строка/);
});

test('чтение настроек терпимое', () => {
  assert.deepEqual(A.readConfig(null), A.DEFAULT_CONFIG);
  assert.deepEqual(A.readConfig('{битый'), A.DEFAULT_CONFIG);
  assert.deepEqual(A.readConfig(JSON.stringify(cfg())), cfg());
  assert.deepEqual(A.readConfig({ ...cfg(), provider: 'нет такого' }), A.DEFAULT_CONFIG);
});

test('ключ: длина и пробелы', () => {
  assert.equal(A.validateKey('  sk-123456789 '), 'sk-123456789');
  assert.throws(() => A.validateKey('abc'), /Ключ/);
  assert.throws(() => A.validateKey('с пробелом внутри ключа'), /Ключ/);
  assert.throws(() => A.validateKey('k'.repeat(301)), /Ключ/);
  assert.throws(() => A.validateKey(5), /строка/);
});

test('запрос OpenAI-совместимый: адрес, заголовок, тело', () => {
  const r = A.buildRequest(cfg(), 'sekret-key-1', 'ПРОМПТ');
  assert.equal(r.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(r.init.headers.authorization, 'Bearer sekret-key-1');
  const b = JSON.parse(r.init.body);
  assert.equal(b.model, 'gpt-x');
  assert.deepEqual(b.messages, [{ role: 'user', content: 'ПРОМПТ' }]);
  assert.ok(!r.init.body.includes('sekret-key-1'), 'ключ только в заголовке');
});

test('запрос Anthropic: адрес, заголовки, max_tokens', () => {
  const r = A.buildRequest(cfg({ provider: 'anthropic', url: 'https://api.anthropic.com' }), 'k-anthropic-1', 'Q');
  assert.equal(r.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(r.init.headers['x-api-key'], 'k-anthropic-1');
  assert.equal(r.init.headers['anthropic-version'], '2023-06-01');
  assert.equal(JSON.parse(r.init.body).max_tokens, 8000);
  assert.throws(() => A.buildRequest(cfg(), 'k', '  '), /Пустой/);
});

test('разбор ответов обоих провайдеров, пустой и кривой отвергаются', () => {
  assert.equal(A.extractAnswer('openai', { choices: [{ message: { content: 'привет' } }] }), 'привет');
  assert.equal(A.extractAnswer('anthropic', { content: [{ type: 'text', text: 'а' }, { type: 'tool_use' }, { type: 'text', text: 'б' }] }), 'а\nб');
  assert.throws(() => A.extractAnswer('openai', { choices: [] }), /пустой/);
  assert.throws(() => A.extractAnswer('openai', null), /пустой/);
  assert.throws(() => A.extractAnswer('openai', { choices: [{ message: { content: '  ' } }] }), /пустой/);
  assert.throws(() => A.extractAnswer('anthropic', { content: [] }), /пустой/);
});

test('ask: успех, HTTP-ошибки по-русски без ключа и тела ответа', async () => {
  const ok = await A.ask(cfg(), 'key-123456', 'Q', { fetchImpl: async () => resp(200, { choices: [{ message: { content: 'ответ' } }] }) });
  assert.equal(ok, 'ответ');
  const codes = { 401: /Ключ отвергнут/, 403: /Ключ отвергнут/, 404: /не найдены/, 429: /Слишком много/, 500: /недоступен/, 418: /ошибкой 418/ };
  for (const [st, re] of Object.entries(codes)) {
    await assert.rejects(() => A.ask(cfg(), 'key-123456', 'Q', { fetchImpl: async () => resp(Number(st), { error: { message: 'key-123456 секрет' } }) }), (e) => re.test(e.message) && !e.message.includes('key-123456'));
  }
});

test('ask: нет связи, таймаут, не JSON, огромный ответ', async () => {
  await assert.rejects(() => A.ask(cfg(), 'key-123456', 'Q', { fetchImpl: async () => { throw new TypeError('fetch failed key-123456'); } }), (e) => /Нет связи/.test(e.message) && !e.message.includes('key-123456'));
  await assert.rejects(() => A.ask(cfg(), 'key-123456', 'Q', { timeoutMs: 20, fetchImpl: (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))) }), /вовремя/);
  await assert.rejects(() => A.ask(cfg(), 'key-123456', 'Q', { fetchImpl: async () => resp(200, '<html>') }), /не JSON/);
  await assert.rejects(() => A.ask(cfg(), 'key-123456', 'Q', { fetchImpl: async () => resp(200, 'x'.repeat(A.RESPONSE_MAX + 1)) }), /слишком большой/);
});

test('ask отправляет ровно то, что собрал buildRequest', async () => {
  let seen;
  await A.ask(cfg(), 'key-123456', 'ПРОМПТ', { fetchImpl: async (url, init) => { seen = { url, init }; return resp(200, { choices: [{ message: { content: 'ok' } }] }); } });
  assert.equal(seen.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(JSON.parse(seen.init.body).messages[0].content, 'ПРОМПТ');
  assert.ok(seen.init.signal);
});
