'use strict';
// Нейросеть по API (только экспертный режим): запрос из главного процесса, окно ключа не видит.
// Здесь чистая часть: проверка настроек, сборка запроса, разбор ответа и ошибок. Ключ хранит main.js в защищённом хранилище Windows.

const PROVIDERS = {
  openai: { name: 'OpenAI-совместимый', url: 'https://api.openai.com/v1' },
  anthropic: { name: 'Anthropic', url: 'https://api.anthropic.com' },
};
const URL_MAX = 200, MODEL_MAX = 80, KEY_MIN = 8, KEY_MAX = 300, RESPONSE_MAX = 1000000, TIMEOUT_MS = 120000;
const MODEL_RE = /^[A-Za-z0-9._:/-]{1,80}$/;

const DEFAULT_CONFIG = Object.freeze({ enabled: false, provider: 'openai', url: PROVIDERS.openai.url, model: '' });

function normalizeUrl(u) {
  if (typeof u !== 'string') throw new Error('Адрес: ожидалась строка');
  const t = u.trim().replace(/\/+$/, '');
  if (!t || t.length > URL_MAX) throw new Error(`Адрес: от 1 до ${URL_MAX} символов`);
  let p;
  try { p = new URL(t); } catch (e) { throw new Error('Адрес не похож на ссылку'); }
  const local = p.hostname === 'localhost' || p.hostname === '127.0.0.1';
  if (p.protocol !== 'https:' && !(p.protocol === 'http:' && local)) throw new Error('Адрес: нужен https (http — только для localhost)');
  if (p.username || p.password) throw new Error('Адрес: логин и пароль в ссылке не нужны, ключ вводится отдельно');
  if (p.search || p.hash) throw new Error('Адрес: без параметров и якорей');
  return t;
}

function validateConfig(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('Нейросеть: ожидался объект настроек');
  if (typeof c.enabled !== 'boolean') throw new Error('Нейросеть: «включено» — да или нет');
  if (!PROVIDERS[c.provider]) throw new Error('Нейросеть: неизвестный провайдер');
  const url = normalizeUrl(c.url);
  const model = typeof c.model === 'string' ? c.model.trim() : '';
  if (c.enabled && !model) throw new Error('Нейросеть: укажи модель');
  if (model && !MODEL_RE.test(model)) throw new Error('Модель: латиница, цифры и . _ : / -, до 80 знаков');
  return { enabled: c.enabled, provider: c.provider, url, model };
}

// Чтение терпимое: битое → значения по умолчанию.
function readConfig(raw) {
  let o = raw;
  try { if (typeof raw === 'string') o = JSON.parse(raw); } catch (e) { o = null; }
  try { return validateConfig({ ...DEFAULT_CONFIG, ...(o && typeof o === 'object' ? o : {}) }); } catch (e) { return { ...DEFAULT_CONFIG }; }
}

function validateKey(k) {
  if (typeof k !== 'string') throw new Error('Ключ: ожидалась строка');
  const t = k.trim();
  if (t.length < KEY_MIN || t.length > KEY_MAX || /\s/.test(t)) throw new Error(`Ключ: ${KEY_MIN}–${KEY_MAX} знаков без пробелов`);
  return t;
}

function buildRequest(cfg, key, prompt) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Пустой запрос');
  if (cfg.provider === 'anthropic') {
    return {
      url: `${cfg.url}/v1/messages`,
      init: { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: cfg.model, max_tokens: 8000, messages: [{ role: 'user', content: prompt }] }) },
    };
  }
  return {
    url: `${cfg.url}/chat/completions`,
    init: { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: prompt }], temperature: 0.4 }) },
  };
}

function extractAnswer(provider, data) {
  let text = '';
  if (provider === 'anthropic') {
    const parts = data && Array.isArray(data.content) ? data.content : [];
    text = parts.filter((p) => p && p.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n');
  } else {
    const m = data && Array.isArray(data.choices) && data.choices[0] && data.choices[0].message;
    text = m && typeof m.content === 'string' ? m.content : '';
  }
  if (!text.trim()) throw new Error('Нейросеть вернула пустой ответ');
  return text;
}

function httpMessage(status) {
  if (status === 401 || status === 403) return 'Ключ отвергнут: проверь ключ и права доступа';
  if (status === 404) return 'Адрес или модель не найдены: проверь настройки';
  if (status === 429) return 'Слишком много запросов или кончился лимит: попробуй позже';
  if (status >= 500) return 'Сервис нейросети недоступен: попробуй позже';
  return `Сервис ответил ошибкой ${status}`;
}

async function ask(cfg, key, prompt, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const req = buildRequest(cfg, key, prompt);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let res;
    try { res = await fetchImpl(req.url, { ...req.init, signal: ctl.signal }); } catch (e) {
      throw new Error(e && e.name === 'AbortError' ? 'Нейросеть не ответила вовремя' : 'Нет связи с сервисом нейросети');
    }
    if (!res.ok) throw new Error(httpMessage(res.status));
    const raw = await res.text();
    if (raw.length > RESPONSE_MAX) throw new Error('Ответ нейросети слишком большой');
    let data;
    try { data = JSON.parse(raw); } catch (e) { throw new Error('Сервис вернул не JSON: проверь адрес'); }
    return extractAnswer(cfg.provider, data);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { PROVIDERS, DEFAULT_CONFIG, validateConfig, readConfig, validateKey, buildRequest, extractAnswer, ask, normalizeUrl, httpMessage, TIMEOUT_MS, RESPONSE_MAX };
