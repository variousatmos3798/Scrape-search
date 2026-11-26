// Council: a local app that makes different AI models debate to get better answers.
// No dependencies. Run with: node server.js
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const CONFIG_FILE = path.join(ROOT, 'config.json');
const PUBLIC_DIR = path.join(ROOT, 'public');
const CALL_TIMEOUT_MS = 10 * 60 * 1000;
const IS_WIN = process.platform === 'win32';
const MASK = '********';

// ---------- config ----------
const DEFAULT_CONFIG = {
  providers: [
    { id: 'chatgpt', name: 'ChatGPT (subscription)', type: 'codex-cli', model: '' },
    { id: 'claude', name: 'Claude (subscription)', type: 'claude-cli', model: '' },
  ],
};

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function publicProviders(cfg) {
  return cfg.providers.map((p) => ({ ...p, apiKey: p.apiKey ? MASK : '' }));
}

// ---------- running CLIs ----------
// An empty folder so CLI agents have no files to read or change.
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'council-'));

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: WORK_DIR, shell: IS_WIN, env: process.env });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${cmd} timed out`));
    }, CALL_TIMEOUT_MS);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? new Error(`"${cmd}" is not installed. See README.`) : e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ out, err });
      else reject(new Error(`${cmd} failed (code ${code}): ${(err || out).trim().slice(-1500)}`));
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

function joinPrompt(system, prompt) {
  return system ? `${system}\n\n---\n\n${prompt}` : prompt;
}

async function callClaudeCli(p, system, prompt) {
  const args = ['-p', '--output-format', 'text', '--tools', ''];
  if (system) args.push('--system-prompt', system);
  if (p.model) args.push('--model', p.model);
  const { out } = await run('claude', args, prompt);
  return out.trim();
}

async function callCodexCli(p, system, prompt) {
  const outFile = path.join(WORK_DIR, `codex-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  const args = ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--output-last-message', outFile];
  if (p.model) args.push('--model', p.model);
  args.push('-');
  const { out } = await run('codex', args, joinPrompt(system, prompt));
  let text = '';
  try {
    text = fs.readFileSync(outFile, 'utf8');
    fs.unlinkSync(outFile);
  } catch {
    text = out;
  }
  return text.trim();
}

async function callOpenAI(p, system, prompt) {
  if (!p.baseUrl) throw new Error(`${p.name}: missing base URL`);
  if (!p.model) throw new Error(`${p.name}: missing model name`);
  const url = p.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });
  const headers = { 'Content-Type': 'application/json' };
  if (p.apiKey) headers.Authorization = `Bearer ${p.apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: p.model, messages }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`${p.name}: HTTP ${res.status} ${body.slice(0, 800)}`);
  const data = JSON.parse(body);
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) return content.map((c) => c.text || '').join('').trim();
  throw new Error(`${p.name}: no answer in response`);
}

async function callProvider(p, system, prompt) {
  if (p.type === 'claude-cli') return callClaudeCli(p, system, prompt);
  if (p.type === 'codex-cli') return callCodexCli(p, system, prompt);
  if (p.type === 'openai') return callOpenAI(p, system, prompt);
  throw new Error(`Unknown provider type: ${p.type}`);
}

// ---------- http ----------
function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (d) => {
      b += d;
      if (b.length > 5e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(b ? JSON.parse(b) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function serveStatic(req, res) {
  const rel = req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  // Only accept requests from this machine's own page.
  const origin = req.headers.origin;
  if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return sendJson(res, 403, { error: 'forbidden origin' });
  }
  try {
    if (req.method === 'GET' && req.url === '/api/providers') {
      return sendJson(res, 200, { providers: publicProviders(loadConfig()) });
    }
    if (req.method === 'POST' && req.url === '/api/providers') {
      const { providers } = await readBody(req);
      const old = loadConfig();
      const merged = providers.map((p) => {
        const prev = old.providers.find((o) => o.id === p.id);
        const apiKey = p.apiKey === MASK ? prev?.apiKey || '' : p.apiKey || '';
        return { id: p.id, name: p.name, type: p.type, model: p.model || '', baseUrl: p.baseUrl || '', apiKey };
      });
      saveConfig({ ...old, providers: merged });
      return sendJson(res, 200, { providers: publicProviders(loadConfig()) });
    }
    if (req.method === 'POST' && req.url === '/api/ask') {
      const { providerId, system, prompt } = await readBody(req);
      const p = loadConfig().providers.find((x) => x.id === providerId);
      if (!p) return sendJson(res, 404, { error: `No model with id ${providerId}` });
      const started = Date.now();
      const text = await callProvider(p, system, prompt);
      return sendJson(res, 200, { text, ms: Date.now() - started });
    }
    if (req.method === 'GET') return serveStatic(req, res);
    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    sendJson(res, 500, { error: e.message || String(e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\nCouncil is running. Open http://localhost:${PORT}\n`);
});
