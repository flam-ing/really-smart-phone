'use strict';
// Which AI runs each phone. Meta's Muse Spark is built in (the server's key); testers may connect their own
// provider key, then pick its model and reasoning level. Keys stay on the server and are never sent back.
const fs = require('fs');
const path = require('path');
const gemini = require('./providers/gemini');
const openaiCompatible = require('./providers/openai-compatible');
const anthropic = require('./providers/anthropic');
const grokCli = require('./providers/grok-cli');
const { spawn } = require('child_process');
const GROK_BIN = process.env.GROK_BIN || 'grok';

const CATALOG = [
  { id: 'meta', name: 'Meta · Muse', icon: 'meta-color.svg', kind: 'openai', builtIn: true, baseUrl: 'https://api.meta.ai/v1',
    reasoning: ['minimal', 'low', 'medium', 'high'], defaultModel: 'muse-spark-1.3', keep: m => /^muse-spark/.test(m) },
  { id: 'openai', name: 'OpenAI', icon: 'openai.svg', kind: 'openai', baseUrl: 'https://api.openai.com/v1',
    reasoning: ['minimal', 'low', 'medium', 'high'], keep: m => /^(gpt-|o\d)/.test(m) && !/audio|realtime|tts|transcribe|search|image|embed|instruct/.test(m) },
  { id: 'anthropic', name: 'Anthropic', icon: 'claude-color.svg', kind: 'anthropic', reasoning: null, keep: m => /^claude/.test(m) },
  { id: 'google', name: 'Google Gemini', icon: 'gemini-color.svg', kind: 'gemini', reasoning: ['low', 'medium', 'high'], keep: m => /^gemini/.test(m) && !/embedding|tts|image|aqa/.test(m) },
  { id: 'openrouter', name: 'OpenRouter', icon: 'openrouter.svg', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', reasoningStyle: 'openrouter',
    reasoning: ['low', 'medium', 'high'], keep: () => true },
  // Grok Build CLI: the tester signs in with their own grok.com account (device code, works from a phone browser).
  { id: 'grokcli', name: 'Grok Build', icon: 'grok.svg', kind: 'grokcli', signIn: true, reasoning: ['low', 'medium', 'high'], defaultModel: 'grok-4.7-build-fast', keep: m => /^grok/.test(m) },
  { id: 'xai', name: 'xAI Grok', icon: 'grok.svg', kind: 'openai', baseUrl: 'https://api.x.ai/v1', reasoning: null, keep: m => /^grok/.test(m) && !/image/.test(m) },
  // OpenAI-compatible hosts, limited to models that read images (the AI works from screenshots).
  // Several serve Meta's open-weight Llama 4.
  ...[
    ['fireworks', 'Fireworks', 'fireworks-color.svg', 'https://api.fireworks.ai/inference/v1', /llama4|llama-v4|vision|vl/i],
    ['together', 'Together', 'together-color.svg', 'https://api.together.xyz/v1', /llama-4|vision|vl/i],
    ['groq', 'Groq', 'groq.svg', 'https://api.groq.com/openai/v1', /llama-4|vision/i],
    ['mistral', 'Mistral', 'mistral-color.svg', 'https://api.mistral.ai/v1', /pixtral|mistral-(medium|small|large)/i],
    ['deepinfra', 'DeepInfra', 'deepinfra-color.svg', 'https://api.deepinfra.com/v1/openai', /llama-4|vision|vl/i],
    ['huggingface', 'Hugging Face', 'huggingface-color.svg', 'https://router.huggingface.co/v1', /llama-4|vision|vl/i],
    ['nvidia', 'NVIDIA', 'nvidia-color.svg', 'https://integrate.api.nvidia.com/v1', /llama-4|vision|vl/i],
    ['qwen', 'Qwen', 'qwen-color.svg', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', /vl|qwen3/i],
    ['kimi', 'Kimi', 'kimi.svg', 'https://api.moonshot.ai/v1', /vision|kimi/i],
  ].map(([id, name, icon, baseUrl, pattern]) => ({ id, name, icon, kind: 'openai', baseUrl, reasoning: null, keep: m => pattern.test(m) })),
];
const byId = id => CATALOG.find(p => p.id === id);

function createModels({ dataDir, env = process.env }) {
  const file = n => path.join(dataDir, `model-${n}.json`);
  const defaults = () => ({ active: 'meta', model: env.AI_MODEL || 'muse-spark-1.3', reasoning: env.AI_REASONING || 'low', keys: {} });
  const load = n => { try { return { ...defaults(), ...JSON.parse(fs.readFileSync(file(n), 'utf8')) }; } catch { return defaults(); } };
  const save = (n, cfg) => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file(n), JSON.stringify(cfg), { mode: 0o600 }); };
  const grokHome = n => path.join(dataDir, 'grok', String(n));
  const signedIn = n => fs.existsSync(path.join(grokHome(n), 'auth.json'));
  const keyFor = (cfg, id, n) => id === 'meta' ? (env.MODEL_API_KEY || env.AI_API_KEY) : id === 'grokcli' ? (signedIn(n) ? 'signed-in' : '') : cfg.keys[id];

  const cache = new Map(); // `${n}:${id}` -> { at, models }
  /** Models that take images, newest naming first, straight from the provider. */
  async function listModels(n, id, apiKey) {
    const p = byId(id);
    if (!p) throw Object.assign(new Error('Unknown provider'), { status: 400 });
    const key = apiKey || keyFor(load(n), id, n);
    if (!key) throw Object.assign(new Error(p.signIn ? 'Sign in first' : 'Add an API key first'), { status: 400 });
    const hit = cache.get(`${n}:${id}`);
    if (!apiKey && hit && Date.now() - hit.at < 10 * 60000) return hit.models;
    let ids = [];
    const get = async (url, headers) => {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error?.message || `The provider answered ${res.status}. Check the key.`), { status: 400 });
      return data;
    };
    if (p.kind === 'grokcli') {
      const { stdout } = await grokCli.runGrok(GROK_BIN, ['models'], grokHome(n), 30000);
      ids = [...stdout.matchAll(/^\s+[*-]\s+([\w.:-]+)/gm)].map(m => m[1]);
    } else if (p.kind === 'anthropic') ids = (await get('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': key, 'anthropic-version': '2023-06-01' })).data.map(m => m.id);
    else if (p.kind === 'gemini') ids = (await get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': key })).models
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
    else {
      const data = await get(`${p.baseUrl}/models`, { authorization: `Bearer ${key}` });
      ids = (Array.isArray(data) ? data : data.data || []).filter(m => id !== 'openrouter' || (m.architecture?.input_modalities || []).includes('image')).map(m => m.id);
    }
    const models = [...new Set(ids.filter(p.keep))].sort().reverse().slice(0, 80);
    cache.set(`${n}:${id}`, { at: Date.now(), models });
    return models;
  }

  /** What the page shows: every provider, which are usable, and the phone's current choice. */
  function view(n) {
    const cfg = load(n);
    return {
      active: cfg.active, model: cfg.model, reasoning: cfg.reasoning,
      providers: CATALOG.map(p => ({ id: p.id, name: p.name, icon: `icons/providers/${p.icon}`, builtIn: !!p.builtIn, signIn: !!p.signIn, connected: Boolean(keyFor(cfg, p.id, n)), reasoning: p.reasoning })),
    };
  }

  async function connect(n, id, apiKey) {
    const p = byId(id);
    if (!p || p.builtIn || p.signIn) throw Object.assign(new Error('This provider cannot take a key'), { status: 400 });
    const key = String(apiKey || '').trim();
    if (!/^[\x21-\x7e]{8,400}$/.test(key)) throw Object.assign(new Error('That does not look like an API key'), { status: 400 });
    const models = await listModels(n, id, key); // proves the key works before it is stored
    const cfg = load(n); cfg.keys[id] = key; save(n, cfg);
    return { models };
  }
  function disconnect(n, id) {
    const cfg = load(n);
    delete cfg.keys[id];
    if (id === 'grokcli') { logins.get(n)?.child.kill('SIGKILL'); logins.delete(n); fs.rmSync(grokHome(n), { recursive: true, force: true }); }
    if (cfg.active === id) Object.assign(cfg, { active: 'meta', model: defaults().model, reasoning: defaults().reasoning });
    cache.delete(`${n}:${id}`); save(n, cfg);
  }
  function choose(n, { active, model, reasoning }) {
    const cfg = load(n), previous = cfg.active, p = byId(active || cfg.active);
    if (!p || !keyFor(cfg, p.id, n)) throw Object.assign(new Error('Connect this provider first'), { status: 400 });
    cfg.active = p.id;
    if (typeof model === 'string' && /^[\w.:/@-]{1,120}$/.test(model)) cfg.model = model;
    if (!model && p.id !== previous) cfg.model = p.defaultModel || '';
    cfg.reasoning = p.reasoning?.includes(reasoning) ? reasoning : (p.reasoning?.includes(cfg.reasoning) ? cfg.reasoning : p.reasoning?.[0] || '');
    save(n, cfg);
  }

  // Device-code sign-in for Grok Build: the server runs `grok login --device-auth`, the tester opens the link
  // on any browser (their phone is fine) and confirms the code; grok then saves the login in this phone's GROK_HOME.
  const logins = new Map(); // seat -> { child, url, code, state: 'waiting' | 'done' | 'failed', email, error }
  function signIn(n, id) {
    if (!byId(id)?.signIn) return Promise.reject(Object.assign(new Error('This provider does not sign in'), { status: 400 }));
    const current = logins.get(n);
    if (current?.state === 'waiting' && current.url) return Promise.resolve({ url: current.url, code: current.code });
    current?.child.kill('SIGKILL');
    const home = grokHome(n);
    fs.mkdirSync(home, { recursive: true });
    return new Promise((resolve, reject) => {
      let settled = false, out = '';
      const settle = (fn, value) => { if (!settled) { settled = true; fn(value); } };
      const child = spawn(GROK_BIN, ['login', '--device-auth'], { cwd: home, env: grokCli.grokEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
      const entry = { child, url: '', code: '', state: 'waiting', email: '', error: '' };
      logins.set(n, entry);
      const onData = chunk => {
        out += chunk;
        const clean = out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
        const link = clean.match(/https:\/\/\S+user_code=([A-Z0-9-]+)/);
        if (link && !entry.url) { entry.url = link[0]; entry.code = link[1]; settle(resolve, { url: entry.url, code: entry.code }); }
        const who = clean.match(/Signed in as (\S+)/);
        if (who) entry.email = who[1];
      };
      child.stdout.on('data', onData); child.stderr.on('data', onData);
      const expire = setTimeout(() => child.kill('SIGKILL'), 10 * 60000);
      setTimeout(() => { if (!entry.url) { child.kill('SIGKILL'); settle(reject, Object.assign(new Error('Grok did not give a sign-in link. Try again.'), { status: 502 })); } }, 30000);
      child.on('error', () => { entry.state = 'failed'; entry.error = 'Grok Build is not installed on the server.'; settle(reject, Object.assign(new Error(entry.error), { status: 500 })); });
      child.on('close', code => {
        clearTimeout(expire);
        if (logins.get(n) !== entry) return;
        entry.state = code === 0 && signedIn(n) ? 'done' : 'failed';
        if (entry.state === 'failed' && !entry.error) entry.error = 'Sign-in did not finish. Try again.';
        cache.delete(`${n}:grokcli`);
        settle(reject, Object.assign(new Error(entry.error || 'Sign-in ended'), { status: 400 }));
      });
    });
  }
  function signInStatus(n) {
    const e = logins.get(n);
    return { state: e ? e.state : signedIn(n) ? 'done' : 'none', email: e?.email || '', error: e?.error || '' };
  }

  /** The adapter the AI uses on this phone. */
  function providerFor(n) {
    const cfg = load(n), p = byId(cfg.active) || byId('meta'), apiKey = keyFor(cfg, p.id, n), model = cfg.model || p.defaultModel;
    let ai;
    if (p.kind === 'grokcli') ai = grokCli({ home: grokHome(n), model, reasoning: cfg.reasoning, bin: GROK_BIN });
    else if (p.kind === 'anthropic') ai = anthropic({ apiKey, model });
    else if (p.kind === 'gemini') ai = gemini({ apiKey, model, reasoning: cfg.reasoning });
    else ai = openaiCompatible({ baseUrl: p.baseUrl, apiKey, model, reasoning: p.reasoning ? cfg.reasoning : '', reasoningStyle: p.reasoningStyle });
    return Object.assign(ai, { providerId: p.id, builtIn: !!p.builtIn });
  }

  return { view, listModels, connect, disconnect, choose, providerFor, signIn, signInStatus };
}

module.exports = { createModels, CATALOG };
