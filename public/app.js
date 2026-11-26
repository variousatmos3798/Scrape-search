const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

let providers = [];
let mode = 'adversarial';
let lastSteps = [];
let lastQuestion = '';

const HELP = {
  adversarial:
    'One AI answers. A different AI attacks the answer. The first AI fixes it. Repeat. A judge writes the final answer. Best with 2–3 different models.',
  townhall:
    'Every AI answers alone first. Then each sees the others’ answers (names hidden), critiques them, and revises. A moderator writes the final answer. Best with 3+ models.',
};

const nameOf = (id) => providers.find((p) => p.id === id)?.name || id;
const md = (t) => (window.marked ? marked.parse(t) : `<pre>${t.replace(/[&<]/g, (c) => ({ '&': '&amp;', '<': '&lt;' })[c])}</pre>`);

// ---------- tabs ----------
$$('.tab').forEach((b) =>
  b.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('active', x === b));
    $('#tab-ask').classList.toggle('hidden', b.dataset.tab !== 'ask');
    $('#tab-models').classList.toggle('hidden', b.dataset.tab !== 'models');
  })
);

$$('#mode button').forEach((b) =>
  b.addEventListener('click', () => {
    mode = b.dataset.mode;
    $$('#mode button').forEach((x) => x.classList.toggle('active', x === b));
    $('#adv-roles').classList.toggle('hidden', mode !== 'adversarial');
    $('#th-roles').classList.toggle('hidden', mode !== 'townhall');
    $('#mode-help').textContent = HELP[mode];
  })
);
$('#mode-help').textContent = HELP[mode];

// ---------- server calls ----------
async function api(url, body) {
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function ask(providerId, system, prompt) {
  return (await api('/api/ask', { providerId, system, prompt })).text;
}

// ---------- models tab ----------
function renderModels() {
  const list = $('#model-list');
  list.innerHTML = '';
  providers.forEach((p) => {
    const el = $('#model-tpl').content.firstElementChild.cloneNode(true);
    el.dataset.id = p.id;
    $$('[data-f]', el).forEach((f) => {
      if (f.tagName !== 'SPAN') f.value = p[f.dataset.f] || '';
    });
    const sync = () => el.classList.toggle('is-api', $('[data-f=type]', el).value === 'openai');
    $('[data-f=type]', el).addEventListener('change', sync);
    sync();
    $('[data-act=remove]', el).addEventListener('click', () => {
      readModels();
      providers = providers.filter((x) => x.id !== p.id);
      renderModels();
    });
    $('[data-act=test]', el).addEventListener('click', async () => {
      const out = $('[data-f=result]', el);
      out.textContent = 'Saving and testing…';
      out.className = 'result';
      try {
        await saveModels();
        const t = await ask(p.id, '', 'Reply with exactly: OK');
        out.textContent = `Works. Reply: ${t.slice(0, 60)}`;
        out.classList.add('ok');
      } catch (e) {
        out.textContent = e.message;
        out.classList.add('bad');
      }
    });
    list.appendChild(el);
  });
}

function readModels() {
  providers = $$('#model-list .model').map((el) => {
    const p = { id: el.dataset.id };
    $$('[data-f]', el).forEach((f) => f.tagName !== 'SPAN' && (p[f.dataset.f] = f.value.trim()));
    return p;
  });
}

async function saveModels() {
  readModels();
  providers = (await api('/api/providers', { providers })).providers;
  renderRoles();
}

$('#add-model').addEventListener('click', () => {
  readModels();
  providers.push({ id: 'm' + Date.now().toString(36), name: 'New API model', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: '', apiKey: '' });
  renderModels();
});

$('#save-models').addEventListener('click', async () => {
  try {
    await saveModels();
    renderModels();
    $('#model-status').textContent = 'Saved.';
  } catch (e) {
    $('#model-status').textContent = e.message;
  }
  setTimeout(() => ($('#model-status').textContent = ''), 3000);
});

// ---------- ask tab ----------
function fill(sel, pick) {
  const prev = sel.value;
  sel.innerHTML = providers.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  sel.value = providers.some((p) => p.id === prev) ? prev : providers[Math.min(pick, providers.length - 1)]?.id || '';
}

function renderRoles() {
  fill($('#proposer'), 0);
  fill($('#critic'), 1);
  fill($('#judge'), 2);
  fill($('#moderator'), 2);
  const checked = new Set($$('#panel input:checked').map((c) => c.value));
  const first = checked.size === 0;
  $('#panel').innerHTML = providers
    .map((p) => `<label class="check"><input type="checkbox" value="${p.id}" ${first || checked.has(p.id) ? 'checked' : ''}/> ${p.name}</label>`)
    .join('');
}

function addStepCard(s) {
  const card = document.createElement('details');
  card.className = 'step';
  card.innerHTML = `<summary><b>${s.role}</b>${s.round ? ` · round ${s.round}` : ''} <span class="who">${nameOf(s.providerId)}</span></summary><div class="body">${md(s.text)}</div>`;
  $('#steps').appendChild(card);
}

$('#run').addEventListener('click', async () => {
  const question = $('#question').value.trim();
  if (!question) return $('#question').focus();
  const rounds = Number($('#rounds').value);
  let args;
  if (mode === 'adversarial') {
    const [proposer, critic, judge] = ['#proposer', '#critic', '#judge'].map((s) => $(s).value);
    if (proposer === critic) return alert('Pick a different model to attack the answer. Using one model against itself defeats the point.');
    args = { question, proposer, critic, judge, rounds };
  } else {
    const panel = $$('#panel input:checked').map((c) => c.value);
    if (panel.length < 2) return alert('Pick at least 2 models for the panel.');
    args = { question, panel, moderator: $('#moderator').value, rounds };
  }

  $('#steps').innerHTML = '';
  $('#final').classList.add('hidden');
  $('#export-row').classList.add('hidden');
  $('#run').disabled = true;
  const t0 = Date.now();
  const tick = setInterval(() => ($('#status').textContent = `Working… ${Math.round((Date.now() - t0) / 1000)}s`), 1000);
  lastQuestion = question;
  lastSteps = [];

  try {
    await Debate[mode]({
      ...args,
      ask,
      onStep: (s) => {
        lastSteps.push(s);
        if (s.final) {
          $('#final').innerHTML = `<div class="final-head">Final answer · ${nameOf(s.providerId)}</div>${md(s.text)}`;
          $('#final').classList.remove('hidden');
        } else addStepCard(s);
      },
    });
    $('#status').textContent = `Done in ${Math.round((Date.now() - t0) / 1000)}s.`;
    $('#export-row').classList.remove('hidden');
  } catch (e) {
    $('#status').textContent = 'Error: ' + e.message;
  } finally {
    clearInterval(tick);
    $('#run').disabled = false;
  }
});

$('#copy').addEventListener('click', () => {
  const finalStep = lastSteps.find((s) => s.final);
  const body = lastSteps
    .filter((s) => !s.final)
    .map((s) => `## ${s.role}${s.round ? ` (round ${s.round})` : ''} — ${nameOf(s.providerId)}\n\n${s.text}`)
    .join('\n\n');
  const text = `# ${lastQuestion}\n\n${finalStep ? `## FINAL — ${nameOf(finalStep.providerId)}\n\n${finalStep.text}\n\n---\n\n` : ''}${body}`;
  navigator.clipboard.writeText(text);
  $('#copy').textContent = 'Copied!';
  setTimeout(() => ($('#copy').textContent = 'Copy full debate'), 2000);
});

// ---------- start ----------
api('/api/providers').then((d) => {
  providers = d.providers;
  renderModels();
  renderRoles();
});
