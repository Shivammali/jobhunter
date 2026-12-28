// background.js — Runs "Fill with Claude" so it carries on if the popup is closed.
const PORTAL_URL = 'http://127.0.0.1:8787';
const report = (data) => chrome.storage.local.set({ aiReport: data });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
// Any extension call keeps this worker awake while Claude is thinking.
const keepAwake = () => chrome.runtime.getPlatformInfo();

async function run(tabId, frameIds, track) {
  const target = { tabId, frameIds };
  await report({ state: 'running' });
  await chrome.scripting.executeScript({ target, files: ['ai.js'] });
  const lists = await Promise.all(frameIds.map((frameId) => chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] }, func: (f) => window.__aiCollect(f), args: [frameId],
  })));
  const fields = lists.flatMap((r) => r[0]?.result || []);
  if (!fields.length) throw new Error('No form fields found on this page.');

  const tab = await chrome.tabs.get(tabId);
  const res = await fetch(`${PORTAL_URL}/api/ai_fill`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: tab.url, title: tab.title, track, fields }),
  });
  if (!res.ok) throw new Error(`Portal error ${res.status}. Restart the portal.`);
  const { id } = await res.json();

  let job = { state: 'running' };
  for (let i = 0; i < 150 && job.state === 'running'; i++) {
    await wait(2000);
    await keepAwake();
    job = await (await fetch(`${PORTAL_URL}/api/ai_fill?id=${id}`, { cache: 'no-store' })).json();
  }
  if (job.state !== 'done') throw new Error(job.error || 'Claude took too long.');

  const applied = await chrome.scripting.executeScript({ target, func: (p) => window.__aiApply?.(p), args: [job] });
  await report({
    state: 'done',
    done: applied.flatMap((r) => r.result?.done || []),
    failed: applied.flatMap((r) => r.result?.failed || []),
    unknown: job.unknown.map((u) => u.question),
    warnings: job.warnings,
  });
}

// Hosts whose "I'm interested" / "Apply" button only opens the form. Never click these words
// on job boards: a signed-in Apply button there can send the application at once.
const OPENS_FORM = /(zohorecruit\.(com|in)|keka\.com|greythr\.com|freshteam\.com|greenhouse\.io|lever\.co|dover\.com|bamboohr\.com)$/i;

function openForm() {
  const inputs = document.querySelectorAll('input[type=text], input[type=email], input[type=tel], input:not([type])');
  if ([...inputs].filter((e) => e.getClientRects().length).length >= 2) return false;
  const want = /^\s*(i.?m interested|apply( now| for this (job|position|role))?|apply to this job)\s*$/i;
  const btn = [...document.querySelectorAll('a, button, [role=button], input[type=button]')]
    .find((e) => e.getClientRects().length && want.test(e.textContent || e.value || ''));
  btn?.click();
  return Boolean(btn);
}

function banner(text) {
  document.getElementById('aijs-banner')?.remove();
  const box = document.createElement('div');
  box.id = 'aijs-banner';
  box.textContent = `${text}  (click to close)`;
  box.style.cssText = 'position:fixed;top:10px;right:10px;z-index:2147483647;max-width:360px;padding:12px 14px;background:#0f172a;color:#fff;font:13px/1.4 sans-serif;border-radius:8px;cursor:pointer;';
  box.onclick = () => box.remove();
  document.body.appendChild(box);
}

async function loaded(tabId) {
  for (let i = 0; i < 60 && (await chrome.tabs.get(tabId)).status !== 'complete'; i++) await wait(500);
  await wait(4000); // form scripts render after "complete"
}

// Portal "Apply & Fill": open the employer's form, fill it, check it. Submit stays with the person.
async function openAndFill(url, track) {
  const get = async (path) => (await fetch(`${PORTAL_URL}${path}`, { cache: 'no-store' })).json();
  const target = (await get(`/api/apply_url?url=${encodeURIComponent(url)}`)).url;
  if (!/^https?:\/\//i.test(target || '')) throw new Error('Could not find the application page for this job.');
  const { id: tabId } = await chrome.tabs.create({ url: target });
  const say = (text) => chrome.scripting.executeScript({ target: { tabId }, func: banner, args: [text] }).catch(() => {});
  try {
    await loaded(tabId);
    if (OPENS_FORM.test(new URL((await chrome.tabs.get(tabId)).url).hostname)) {
      await chrome.scripting.executeScript({ target: { tabId }, func: openForm });
      await loaded(tabId);
    }
    await say('Filling this form. Please wait, this can take a minute.');
    const profile = await get('/api/profile');
    const resume = await get(`/api/resume_data?track=${track}`);
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
    const first = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (p) => window.__aiJobSearchFill(p),
      args: [{ ...profile, track, resume: resume.b64 ? resume : null }],
    });
    await run(tabId, first.map((r) => r.frameId), track);
    const { aiReport } = await chrome.storage.local.get('aiReport');
    await say(`Done. Green boxes were filled by Claude, orange ones need you (${aiReport.unknown.length}). Check everything, then submit yourself.`);
  } catch (e) {
    await say(`Could not fill this page: ${e.message}`);
    throw e;
  }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === 'openAndFill' && sender.url?.startsWith(`${PORTAL_URL}/`)) {
    openAndFill(msg.url, msg.track === 'ba' ? 'ba' : 'qa').catch((e) => report({ state: 'error', error: e.message }));
  }
  if (msg.type === 'aiFill') run(msg.tabId, msg.frameIds, msg.track).catch((e) => report({ state: 'error', error: e.message }));
});
