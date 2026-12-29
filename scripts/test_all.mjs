#!/usr/bin/env node
/**
 * test_all.mjs — End-to-end checks. Needs the portal running (start_portal.ps1).
 * Types candidate details ONLY into a local dummy form. On real employer sites it
 * only checks that the form opens; nothing is typed or submitted.
 *   node scripts/test_all.mjs [--live]    (--live adds the real-site checks)
 */
import { createRequire } from 'module';
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import http from 'http';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(resolve(ROOT, 'career-ops', 'package.json'))('playwright');
const PORTAL = 'http://127.0.0.1:8787';
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const json = async (path) => (await fetch(PORTAL + path)).json();

// ---- 1. Portal endpoints
for (const path of ['/', '/api/jobs', '/api/profile', '/api/logins']) check(`GET ${path}`, (await fetch(PORTAL + path)).ok);
for (const t of ['qa', 'ba']) { const r = await json(`/api/resume_data?track=${t}`); check(`${t.toUpperCase()} resume PDF served`, Boolean(r.b64), r.name); }
check('Other websites cannot call the portal', (await fetch(`${PORTAL}/api/ai_fill`, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' })).status === 403);
const me = (await json('/api/profile')).fields; // expected values come from your own profile
const jobs = (await json('/api/jobs')).jobs;
check('Ranked jobs present', jobs.length > 0, `${jobs.length}`);
const DONE = ['Applied', 'Interview', 'Rejected', 'Skip']; // hidden by the default "To do" filter
const todo = jobs.filter((j) => !DONE.includes(j.status));
const direct = todo.filter((j) => j.direct_form);
check('Jobs with a no-login form marked', direct.length > 0, `${direct.length}`);
const fh = direct.find((j) => j.job_url.includes('freehire.me'));
if (fh) { const u = (await json(`/api/apply_url?url=${encodeURIComponent(fh.job_url)}`)).url; check('freehire link resolves to the employer page', Boolean(u) && !u.includes('freehire.me/'), u.slice(0, 70)); }

// ---- 2. Jobs Explorer filters
const ext = resolve(ROOT, 'extension');
const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(PORTAL);
await page.locator('[data-tab="jobs"]').first().click();
await page.waitForSelector('#f-sources input');
const rows = () => page.evaluate(() => [...document.querySelectorAll('#jobs-tbody tr')].filter((r) => r.cells.length > 1).length);
check('All unfinished jobs shown by default', (await rows()) === todo.length);
await page.getByRole('button', { name: 'Clear all' }).click();
check('Source filter: Clear all', (await rows()) === 0);
await page.locator('#f-sources input[value="naukri"]').check();
check('Source filter: one source', (await rows()) === todo.filter((j) => j.source.endsWith('naukri')).length, `${await rows()} naukri`);
await page.getByRole('button', { name: 'Select all' }).click();
for (const days of [1, 3, 7]) {
  const since = new Date(Date.now() - days * 864e5).toLocaleDateString('en-CA');
  const want = todo.filter((j) => String(j.date_posted).slice(0, 10) >= since && j.date_posted).length;
  await page.selectOption('#f-posted', String(days));
  check(`Posted filter: last ${days === 1 ? '24 hours' : `${days} days`}`, (await rows()) === want, `${want} jobs since ${since}`);
}
await page.selectOption('#f-posted', '');
await page.check('#f-direct');
check('No-login forms filter', (await rows()) === direct.length, `${direct.length}`);
check('Each no-login job has Apply & Fill', (await page.getByRole('button', { name: 'Apply & Fill' }).count()) === direct.length);
check('Extension bridge active on the portal', await page.evaluate(() => document.documentElement.dataset.aijsBridge === '1'));
// The button must hand the job to the extension (message captured, nothing opened).
const sent = await page.evaluate(() => { let got; const real = window.postMessage; window.postMessage = (m) => { got = m; }; [...document.querySelectorAll('button')].find((b) => b.textContent === 'Apply & Fill').click(); window.postMessage = real; return got; });
check('Apply & Fill button sends the job', sent?.type === 'aijsOpenAndFill' && /^http/.test(sent.url), sent?.track);
check('No script errors in the portal', !errors.length, errors.join('; '));

// ---- 3. Apply & Fill through the real extension, on a local dummy form
const html = `<!doctype html><title>Dummy QA Engineer job, Pune, India</title>
<form onsubmit="document.title='SUBMITTED';return false">
<label for=fn>First Name</label><input id=fn>
<label for=ln>Last Name (if you have no first name, repeat it)</label><input id=ln>
<label for=em>Email</label><input id=em type=email>
<div><label>Mobile</label><div><input type=hidden><input style="display:none"><input id=ph type=tel></div></div>
<label for=q>Highest qualification</label><select id=q><option>Select</option><option>Diploma</option><option>B.E / B.Tech</option></select>
<label for=sp>Do you require visa sponsorship?</label><input id=sp>
<label for=emp>Are you currently employed?</label><select id=emp><option>Select</option><option>Yes</option><option>No</option></select>
<fieldset><legend>Are you willing to work from Pune?</legend><label><input type=radio name=r value=y>Yes</label><label><input type=radio name=r value=n>No</label></fieldset>
<label for=ctc>Current CTC</label><input id=ctc><label for=g>Gender</label><input id=g><label for=dob>Date of Birth</label><input id=dob>
<label for=pan>PAN number</label><input id=pan><label for=pw>Password</label><input id=pw type=password>
<div><label>Upload your Resume</label><input type=file id=res></div>
<label><input type=checkbox id=terms>I agree to the terms</label><button>Submit Application</button></form>`;
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(html); }).listen(8799);
const unknownFile = resolve(ROOT, 'data', 'unknown_values.md');
const saved = readFileSync(unknownFile, 'utf8');
await page.evaluate(() => window.postMessage({ type: 'aijsOpenAndFill', url: 'http://127.0.0.1:8799/', track: 'qa' }, location.origin));
const form = await ctx.waitForEvent('page', { timeout: 20000 }).catch(() => null);
check('Apply & Fill opens the form in a new tab', Boolean(form));
if (form) {
  await form.waitForFunction(() => /Done\.|Could not/.test(document.getElementById('aijs-banner')?.textContent || ''), null, { timeout: 240000 });
  const v = await form.evaluate(() => ({ ...Object.fromEntries([...document.querySelectorAll('[id]')].filter((e) => 'value' in e).map((e) => [e.id, e.value])),
    radio: document.querySelector('[name=r]:checked')?.value, terms: document.getElementById('terms').checked,
    file: document.getElementById('res').files[0]?.name, title: document.title, banner: document.getElementById('aijs-banner').textContent }));
  check('Fill finished', v.banner.startsWith('Done.'), v.banner.slice(0, 60));
  check('First and last name correct', v.fn === me.first_name && v.ln === me.last_name, `${v.fn} / ${v.ln}`);
  check('Email and mobile filled', v.em.includes('@') && v.ph.replace(/\D/g, '').endsWith(me.phone.replace(/\D/g, '').slice(-10)));
  check('Qualification picked from the list', v.q === 'B.E / B.Tech', v.q);
  check('Sponsorship is No for a job in India', /^no/i.test(v.sp), v.sp);
  check('Currently employed is No', v.emp === 'No', v.emp);
  check('Radio question answered Yes', v.radio === 'y');
  check('Resume attached', Boolean(v.file), v.file);
  check('CTC left blank (unknown)', v.ctc === '');
  check('Gender, DOB, PAN, password untouched', !v.g && !v.dob && !v.pan && !v.pw);
  check('Terms box not ticked', v.terms === false);
  check('Form NOT submitted', v.title !== 'SUBMITTED');
}
const other = await ctx.newPage();
await other.goto('http://127.0.0.1:8799/');
const before = ctx.pages().length;
await other.evaluate(() => window.postMessage({ type: 'aijsOpenAndFill', url: 'http://127.0.0.1:8799/', track: 'qa' }, location.origin));
await other.waitForTimeout(3000);
check('Another website cannot trigger filling', ctx.pages().length === before);
writeFileSync(unknownFile, saved); // the dummy form's questions are not real ones
srv.close();

// ---- 4. Real sites: does the form open without login? (nothing typed)
if (process.argv.includes('--live')) {
  const openForm = new Function(`${readFileSync(resolve(ext, 'background.js'), 'utf8').match(/function openForm\(\) \{[\s\S]*?\n\}/)[0]}; return openForm();`);
  const seen = new Map();
  for (const j of direct) {
    const site = j.source.split(':').pop();
    const tries = seen.get(site) || { left: 3, ok: false };
    if (tries.ok || !tries.left) continue;
    tries.left--; seen.set(site, tries);
    const p = await ctx.newPage();
    try {
      const url = (await json(`/api/apply_url?url=${encodeURIComponent(j.job_url)}`)).url;
      await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 });
      await p.waitForTimeout(5000);
      await p.evaluate(openForm);
      await p.waitForTimeout(5000);
      let n = 0;
      for (const f of p.frames()) n += await f.locator('input[type=text], input[type=email], input[type=tel], input[type=file], input:not([type])').count().catch(() => 0);
      if (n >= 3) tries.ok = true;
    } catch {}
    await p.close();
  }
  for (const [site, t] of seen) check(`Live: ${site} form opens without login`, t.ok);
}
await ctx.close();
console.log(`\n${results.filter(Boolean).length} of ${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
