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

function banner(text, claude) {
  document.getElementById('aijs-banner')?.remove();
  const box = document.createElement('div');
  box.id = 'aijs-banner';
  box.textContent = `${text}  (click to close)`;
  box.style.cssText = 'position:fixed;top:10px;right:10px;z-index:2147483647;max-width:360px;padding:12px 14px;background:#0f172a;color:#fff;font:13px/1.4 sans-serif;border-radius:8px;cursor:pointer;';
  box.onclick = () => box.remove();
  if (claude) {
    const btn = document.createElement('button');
    btn.textContent = 'Fill the rest with Claude';
    btn.style.cssText = 'display:block;margin-top:8px;padding:6px 10px;border:0;border-radius:6px;background:#16a34a;color:#fff;font:inherit;cursor:pointer;';
    // isTrusted: only a real click counts, not one made by the website.
    btn.onclick = (e) => { e.stopPropagation(); if (e.isTrusted) { btn.remove(); chrome.runtime.sendMessage({ type: 'aiRest', ...claude }); } };
    box.append(btn);
  }
  document.body.appendChild(box);
}

async function loaded(tabId) {
  for (let i = 0; i < 60 && (await chrome.tabs.get(tabId)).status !== 'complete'; i++) await wait(500);
  await wait(4000); // form scripts render after "complete"
}

// Tabs being filled right now, so two fills never run on one page.
const busy = new Set();

// auto.js found an application form in this frame: fetch the latest details and fill it.
async function autoFill(tab, frameId) {
  if (busy.has(tab.id)) return { retry: true };
  busy.add(tab.id);
  try {
    const get = async (path) => {
      const res = await fetch(`${PORTAL_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      return res.ok ? res.json() : null;
    };
    const saved = await chrome.storage.local.get(['profileData', 'lastTrack']);
    const latest = await get('/api/profile').catch(() => null);
    if (latest) await chrome.storage.local.set({ profileData: latest });
    const profile = latest || saved.profileData;
    if (!profile?.fields?.email) return {};
    const track = /(business|functional|product|systems?)\s+analyst/i.test(tab.title) ? 'ba'
      : /\bqa\b|quality|test(er|ing)?\b/i.test(tab.title) ? 'qa' : saved.lastTrack || 'qa';
    const resume = await get(`/api/resume_data?track=${track}`).catch(() => null);
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frameId] },
      func: (p) => window.__aiJobSearchFill(p),
      args: [{ ...profile, track, resume, auto: true }],
    });
    const filled = r?.result?.filled || [];
    if (filled.length) {
      const attached = r.result.resume.length ? ` Resume: ${resume.name}.` : resume ? '' : ' Resume not attached: the portal is not running.';
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: banner, args: [
        `Filled ${filled.length} item(s).${attached} Check everything, then submit yourself.`, { frameId, track }] });
    }
    return {};
  } finally {
    busy.delete(tab.id);
  }
}

async function fillRest(tabId, frameId, track) {
  const say = (text) => chrome.scripting.executeScript({ target: { tabId }, func: banner, args: [text] }).catch(() => {});
  if (busy.has(tabId)) return;
  busy.add(tabId);
  try {
    await say('Claude is reading the form. This can take a minute.');
    await run(tabId, [frameId], track);
    const { aiReport } = await chrome.storage.local.get('aiReport');
    await say(`Done. Green boxes were filled by Claude, orange ones need you (${aiReport.unknown.length}). Check everything, then submit yourself.`);
  } catch (e) {
    await say(`Claude could not fill this: ${e.message}`);
    throw e;
  } finally {
    busy.delete(tabId);
  }
}

// Portal "Apply & Fill": open the employer's form, fill it, check it. Submit stays with the person.
async function openAndFill(url, track) {
  const get = async (path) => (await fetch(`${PORTAL_URL}${path}`, { cache: 'no-store' })).json();
  const target = (await get(`/api/apply_url?url=${encodeURIComponent(url)}`)).url;
  if (!/^https?:\/\//i.test(target || '')) throw new Error('Could not find the application page for this job.');
  const { id: tabId } = await chrome.tabs.create({ url: target });
  busy.add(tabId);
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
  } finally {
    busy.delete(tabId);
  }
}

// Gmail links cannot carry files, so the resume is added to the compose window here. Never clicks Send.
// Runs in the page's own world, so it can catch the file box Gmail creates when its attach button is used.
// Returns '' when the file shows up in the draft, otherwise what went wrong.
async function attachToGmail(resume) {
  const pause = () => new Promise((done) => setTimeout(done, 500));
  const find = async (get, tries) => {
    for (let i = 0; i < tries; i++) {
      const found = get();
      if (found) return found;
      await pause();
    }
    return null;
  };

  const button = await find(() => document.querySelector('[command="Files"], [aria-label^="Attach files"]'), 60);
  let input = document.querySelector('input[type=file][name=Filedata]');
  if (!input && button) {
    const proto = HTMLInputElement.prototype;
    const { click, showPicker } = proto;
    // While we press the button, keep the file box instead of opening the file chooser.
    proto.click = function () { if (this.type === 'file') input = this; else click.call(this); };
    proto.showPicker = function () { if (this.type === 'file') input = this; else showPicker.call(this); };
    try {
      for (const type of ['mousedown', 'mouseup', 'click']) {
        button.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
      }
      await find(() => input || (input = document.querySelector('input[type=file][name=Filedata]')), 10);
    } finally {
      Object.assign(proto, { click, showPicker });
    }
  }
  if (!input) return button ? 'Gmail gave no file box' : 'attach button not found';

  const bytes = Uint8Array.from(atob(resume.b64), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], resume.name, { type: 'application/pdf' }));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  const shown = await find(() => document.body.innerText.includes(resume.name), 40);
  return shown ? '' : 'Gmail did not accept the file';
}

// Watches the compose window and reports only a real send: the user presses Send (or Ctrl+Enter)
// and Gmail then closes the message. It never presses anything itself.
function watchSend(name, portalTab) {
  let pressed = false;
  let told = false;
  const tell = () => {
    if (told) return;
    told = true;
    chrome.runtime.sendMessage({ type: 'mailSent', name, portalTab });
  };
  const onSend = () => {
    if (pressed || told) return;
    pressed = true;
    const open = () => document.querySelector('input[name=subjectbox]');
    const had = Boolean(open());
    let tries = 0;
    const timer = setInterval(() => {
      const gone = (had && !open()) || /\b(message sent|your message has been sent)\b/i.test(document.body.innerText);
      if (gone) tell();
      if (gone || ++tries > 40) { clearInterval(timer); pressed = false; } // still open: it was not sent
    }, 500);
  };
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('[role=button], button');
    const label = button && (button.getAttribute('data-tooltip') || button.getAttribute('aria-label') || button.textContent);
    if (e.isTrusted && /^\s*send\b(?!\s*feedback)/i.test(label || '')) onSend();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSend(); }, true);
  addEventListener('pagehide', () => { if (pressed) tell(); }); // Gmail closed the window after sending
}

async function gmailDraft(url, track, name, portalTab) {
  if (!url.startsWith('https://mail.google.com/mail/')) return;
  const res = await fetch(`${PORTAL_URL}/api/resume_data?track=${track}`, { cache: 'no-store' });
  const resume = await res.json();
  const { id: tabId } = await chrome.tabs.create({ url });
  await loaded(tabId);
  if (name) await chrome.scripting.executeScript({ target: { tabId }, func: watchSend, args: [name, portalTab] });
  const [r] = resume.b64
    ? await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: attachToGmail, args: [resume] })
    : [{ result: 'the portal has no resume for this track' }];
  await chrome.scripting.executeScript({ target: { tabId }, func: banner, args: [r?.result === ''
    ? `Attached ${resume.name}. Check the draft, then send yourself.`
    : `The resume was NOT attached (${r?.result || 'script failed'}). Attach it yourself before sending.`] });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'autoFill' && sender.tab) {
    autoFill(sender.tab, sender.frameId).then(reply, () => reply({}));
    return true; // the reply comes later
  }
  if (msg.type === 'aiRest' && sender.tab) {
    fillRest(sender.tab.id, Number(msg.frameId) || 0, msg.track === 'ba' ? 'ba' : 'qa').catch((e) => report({ state: 'error', error: e.message }));
  }
  if (msg.type === 'openAndFill' && sender.url?.startsWith(`${PORTAL_URL}/`)) {
    openAndFill(msg.url, msg.track === 'ba' ? 'ba' : 'qa').catch((e) => report({ state: 'error', error: e.message }));
  }
  if (msg.type === 'gmailDraft' && sender.url?.startsWith(`${PORTAL_URL}/`)) {
    gmailDraft(msg.url, msg.track === 'ba' ? 'ba' : 'qa', msg.name, sender.tab?.id).catch((e) => report({ state: 'error', error: e.message }));
  }
  if (msg.type === 'mailSent' && sender.tab?.url?.startsWith('https://mail.google.com/') && msg.portalTab) {
    chrome.tabs.sendMessage(msg.portalTab, { type: 'mailSent', name: msg.name }).catch(() => {}); // portal closed: it asks later
  }
  if (msg.type === 'aiFill') run(msg.tabId, msg.frameIds, msg.track).catch((e) => report({ state: 'error', error: e.message }));
});
