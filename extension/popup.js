const PORTAL_URL = 'http://127.0.0.1:8787';

const FIELD_LABELS = [
  ['full_name', 'Full Name'],
  ['first_name', 'First Name'],
  ['last_name', 'Last Name'],
  ['email', 'Email'],
  ['phone', 'Phone'],
  ['middle_name', 'Middle Name'],
  ['job_title', 'Current Job Title'],
  ['address', 'Street Address'],
  ['state', 'State'],
  ['postal_code', 'PIN / Zip Code'],
  ['location', 'Location'],
  ['city', 'City'],
  ['country', 'Country'],
  ['years_of_experience', 'Years of Experience'],
  ['notice_period', 'Notice Period'],
  ['notice_period_days', 'Notice Period (Days)'],
  ['relocation', 'Willing to Relocate (Yes/No)'],
  ['preferred_cities', 'Preferred Cities'],
  ['linkedin', 'LinkedIn URL'],
  ['github', 'GitHub URL'],
  ['portfolio', 'Portfolio URL'],
  ['current_ctc', 'Current CTC (optional — only if you want autofilled)'],
  ['expected_ctc', 'Expected CTC (optional — only if you want autofilled)'],
  ['needs_sponsorship', 'Needs Visa Sponsorship (Yes/No)'],
];

let state = { fields: {}, extra_qa: [], summaries: { qa: '', ba: '' } };

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 2600);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function saveLocalCache() {
  await chrome.storage.local.set({ profileData: state });
}

async function loadLocalCache() {
  const got = await chrome.storage.local.get(['profileData', 'lastTrack']);
  if (got.profileData) state = got.profileData;
  if (got.lastTrack) document.getElementById('track-sel').value = got.lastTrack;
}

async function syncFromPortal() {
  const statusEl = document.getElementById('sync-status');
  try {
    const res = await fetch(`${PORTAL_URL}/api/profile`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json();
    state = d;
    await saveLocalCache();
    statusEl.textContent = `Synced ${d.updated_at || 'now'}`;
    statusEl.className = 'status ok';
    renderAll();
  } catch {
    statusEl.textContent = 'Portal offline (using cache)';
    statusEl.className = 'status';
  }
}

async function pushToPortal() {
  await saveLocalCache();
  try {
    const res = await fetch(`${PORTAL_URL}/api/profile/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: state.fields, extra_qa: state.extra_qa }),
    });
    if (res.ok) {
      const d = await res.json();
      if (d.profile) state = d.profile;
      await saveLocalCache();
      toast('Saved & synced to Portal!');
      return;
    }
  } catch {}
  toast('Saved locally in extension (portal offline)');
}

function renderQuickChips() {
  const track = document.getElementById('track-sel').value;
  const f = state.fields || {};
  const chips = [
    ['Name', f.full_name],
    ['Email', f.email],
    ['Phone', f.phone],
    ['Location', f.location],
    ['Notice', f.notice_period],
    ['Exp', f.years_of_experience ? `${f.years_of_experience} yrs` : ''],
    ['LinkedIn', f.linkedin],
    ['Summary', (state.summaries || {})[track] || ''],
  ].filter(([, v]) => v);

  document.getElementById('quick-chips').innerHTML = chips.length
    ? chips.map(([k, v]) => `<button class="chip" data-val="${esc(v)}">${esc(k)}</button>`).join('')
    : '<span class="hint">Start the portal once to load your profile.</span>';

  document.querySelectorAll('.chip').forEach((c) => {
    c.addEventListener('click', async () => {
      await navigator.clipboard.writeText(c.dataset.val);
      toast(`Copied ${c.textContent}`);
    });
  });
}

function renderFieldsForm() {
  const f = state.fields || {};
  document.getElementById('fields-form').innerHTML = FIELD_LABELS.map(([k, lbl]) => `
    <div class="field-row">
      <label>${esc(lbl)}</label>
      <input data-field="${k}" value="${esc(f[k] || '')}" />
    </div>
  `).join('');
}

function renderQaList() {
  const list = state.extra_qa || [];
  document.getElementById('qa-list').innerHTML = list.length
    ? list.map((q, i) => `
      <div class="qa-item">
        <div><strong>${esc(q.match)}</strong> → ${esc(q.answer)}</div>
        <button class="btn sm" data-del="${i}">×</button>
      </div>
    `).join('')
    : '<p class="hint">No custom Q&A saved yet.</p>';

  document.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.extra_qa.splice(Number(btn.dataset.del), 1);
      renderQaList();
      await pushToPortal();
    });
  });
}

function renderAll() {
  renderQuickChips();
  renderFieldsForm();
  renderQaList();
}

// The PDF for the chosen track, served by the local portal.
async function loadResume(track) {
  try {
    const res = await fetch(`${PORTAL_URL}/api/resume_data?track=${track}`, { cache: 'no-store' });
    const data = await res.json();
    return res.ok && data.b64 ? data : null;
  } catch {
    return null;
  }
}

// Normal pre-fill first (with the resume), then Claude handles what is left and checks it.
async function fillWithClaude() {
  await chrome.storage.local.set({ aiReport: { state: 'running' } });
  const run = await prefillCurrentTab();
  if (!run) { await chrome.storage.local.set({ aiReport: { state: 'error', error: 'Cannot access this tab.' } }); return; }
  chrome.runtime.sendMessage({ type: 'aiFill', ...run });
}

function renderAiReport(r) {
  const el = document.getElementById('ai-report');
  el.classList.toggle('hidden', !r);
  if (!r) return;
  const list = (title, items) => (items?.length ? `<strong>${title}</strong><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  if (r.state === 'running') el.innerHTML = 'Claude is reading the form. This can take a minute; you may close this window.';
  else if (r.state === 'error') el.innerHTML = `<div class="warn">${esc(r.error)}</div>`;
  else {
    el.innerHTML = `<div class="ok">Claude filled ${r.done.length} field(s), outlined green. Check everything, then submit yourself.</div>`
      + list('Check before submitting', r.warnings)
      + list('Could not type these', r.failed)
      + list('Unknown (outlined orange, saved to unknown_values.md)', r.unknown);
  }
}

async function prefillCurrentTab() {
  const track = document.getElementById('track-sel').value;
  await chrome.storage.local.set({ lastTrack: track });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) { toast('No active tab'); return; }

  const reportEl = document.getElementById('fill-report');
  try {
    const resume = await loadResume(track);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      files: ['content.js'],
    });
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: (payload) => (window.__aiJobSearchFill ? window.__aiJobSearchFill(payload) : null),
      args: [{ ...state, track, resume }],
    });

    const filled = [];
    const skipped = [];
    const unmatched = [];
    let fieldCount = 0;
    for (const r of results || []) {
      const res = r.result;
      if (!res) continue;
      fieldCount += res.fields || 0;
      filled.push(...(res.filled || []));
      skipped.push(...(res.skippedSensitive || []));
      unmatched.push(...(res.unmatched || []));
    }

    const uFilled = [...new Set(filled)];
    const uSkipped = [...new Set(skipped)];
    const uUnmatched = [...new Set(unmatched)];

    let html = `<div class="ok">Pre-filled ${uFilled.length} field(s) — review before clicking Submit!</div>`;
    if (!uFilled.length && !fieldCount) html = '<div class="warn">No form found. Click the site\'s Apply button first, then Pre-fill.</div>';
    if (!resume) html += '<div class="warn" style="margin-top:5px;">Resume not attached: restart the portal, or check there is a PDF for this track.</div>';
    if (uFilled.length) html += `<ul>${uFilled.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    if (uSkipped.length) html += `<div class="warn" style="margin-top:5px;">Left blank (sensitive): ${uSkipped.map(esc).join(', ')}</div>`;
    if (uUnmatched.length) html += `<div style="margin-top:5px;color:#475569;"><strong>Required but unmatched</strong> (add under Saved Q&amp;A): ${uUnmatched.map(esc).join(', ')}</div>`;
    reportEl.innerHTML = html;
    reportEl.classList.remove('hidden');
    return { tabId: tab.id, frameIds: (results || []).map((r) => r.frameId), track };
  } catch (err) {
    reportEl.innerHTML = `<div class="warn">Cannot access this tab (${esc(err.message)}). Works on regular http/https pages.</div>`;
    reportEl.classList.remove('hidden');
  }
}

async function markStatus(status) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return;
  try {
    const res = await fetch(`${PORTAL_URL}/api/job/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: tab.url.toLowerCase(), status }),
    });
    if (res.ok) {
      toast(`Marked "${status}" in Portal!`);
      return;
    }
  } catch {}
  toast('Portal offline — start ./start_portal.ps1');
}

// Wire events
document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.pane').forEach((p) => p.classList.add('hidden'));
    document.getElementById('tab-' + btn.dataset.tab).classList.remove('hidden');
  });
});

const autoBox = document.getElementById('auto-fill');
chrome.storage.local.get('autoFill').then((g) => { autoBox.checked = g.autoFill !== false; });
autoBox.addEventListener('change', () => chrome.storage.local.set({ autoFill: autoBox.checked }));
document.getElementById('btn-fill').addEventListener('click', prefillCurrentTab);
document.getElementById('btn-ai').addEventListener('click', fillWithClaude);
chrome.storage.onChanged.addListener((c) => { if (c.aiReport) renderAiReport(c.aiReport.newValue); });
chrome.storage.local.get('aiReport').then((g) => renderAiReport(g.aiReport));
document.getElementById('track-sel').addEventListener('change', renderQuickChips);
document.getElementById('btn-mark-prep').addEventListener('click', () => markStatus('Preparing'));
document.getElementById('btn-mark-applied').addEventListener('click', () => markStatus('Applied'));

document.getElementById('btn-save-fields').addEventListener('click', async () => {
  document.querySelectorAll('[data-field]').forEach((inp) => {
    state.fields[inp.dataset.field] = inp.value.trim();
  });
  await pushToPortal();
  renderQuickChips();
});

document.getElementById('btn-add-qa').addEventListener('click', async () => {
  const m = document.getElementById('qa-match').value.trim();
  const a = document.getElementById('qa-answer').value.trim();
  if (!m || !a) { toast('Enter keyword & answer'); return; }
  state.extra_qa = state.extra_qa || [];
  state.extra_qa.push({ match: m, answer: a });
  document.getElementById('qa-match').value = '';
  document.getElementById('qa-answer').value = '';
  renderQaList();
  await pushToPortal();
});

(async () => {
  await loadLocalCache();
  renderAll();
  await syncFromPortal();
})();
