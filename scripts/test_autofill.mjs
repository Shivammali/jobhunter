#!/usr/bin/env node
/**
 * test_autofill.mjs — Checks that the extension fills application forms by itself and leaves
 * other forms alone. Needs the portal running. Uses local dummy pages only; submits nothing.
 *   node scripts/test_autofill.mjs [--claude]   (--claude also presses "Fill the rest with Claude")
 */
import { createRequire } from 'module';
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import http from 'http';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(resolve(ROOT, 'career-ops', 'package.json'))('playwright');
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const me = (await (await fetch('http://127.0.0.1:8787/api/profile')).json()).fields;

const box = (id, label, extra = '') => `<div><label for=${id}>${label}</label><input id=${id} ${extra}></div>`;
const who = box('fn', 'First Name', 'autofocus') + box('em', 'Email') + box('ph', 'Phone', 'type=tel');
const cv = '<div><label for=cv>Upload Resume</label><input type=file id=cv></div>';
const form = (inner) => `<form onsubmit="document.title='SUBMITTED';return false">${inner}<button>Submit</button></form>`;
const pages = {
  apply: ['QA Engineer', `<header><input id=hs placeholder="City"></header>${form(who + box('kept', 'Last Name', 'value=Typed') + box('dob', 'Date of Birth') + cv + '<div id=more></div>')}`],
  ba: ['Business Analyst job', form(who + cv)],
  noform: ['QA Engineer', `<div>${who}${cv}</div>`],
  popup: ['QA Engineer', `<button id=open onclick="d.style.display='block'">Apply</button><div id=d style="display:none">${form(who + cv)}</div>`],
  dialog: ['Jobs', `<div role=dialog><h2>Apply to Acme</h2>${box('em', 'Email address')}${box('ph', 'Mobile phone number')}</div>`],
  frame: ['Careers', '<iframe src="/ba" width=600 height=500></iframe>'],
  tiny: ['Careers', '<iframe src="/ba" width=20 height=20></iframe>'],
  contact: ['Contact us', form(who + '<label for=m>Message</label><textarea id=m></textarea>')],
  login: ['Sign in', form(box('em', 'Email') + box('pw', 'Password', 'type=password'))],
  signup: ['Create account', form(who + cv + box('pw', 'Password', 'type=password'))],
  pay: ['Checkout', form(who + cv + box('cc', 'Card number'))],
  off: ['QA Engineer', form(who + cv)],
};
const srv = http.createServer((q, s) => { const [t, h] = pages[q.url.slice(1)] || ['', '']; s.setHeader('content-type', 'text/html'); s.end(`<!doctype html><title>${t}</title>${h}`); }).listen(8798);
const ext = resolve(ROOT, 'extension');
const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
const open = async (name) => { const p = await ctx.newPage(); await p.goto(`http://127.0.0.1:8798/${name}`); return p; };
const val = (p, id) => p.locator(`#${id}`).inputValue();
const file = (p) => p.evaluate(() => document.getElementById('cv')?.files[0]?.name || '');
const banner = (p) => p.locator('#aijs-banner');

const p = {};
for (const name of Object.keys(pages).filter((n) => n !== 'off')) p[name] = await open(name);
await p.popup.waitForTimeout(3000);
check('Hidden form is left alone', await val(p.popup, 'em') === '');
await p.popup.click('#open');
await p.popup.waitForTimeout(6000);

check('Application form filled without any click', await val(p.apply, 'fn') === me.first_name && await val(p.apply, 'em') === me.email && (await val(p.apply, 'ph')) !== '');
check('Resume attached', /qa/i.test(await file(p.apply)), await file(p.apply));
check('Typed text kept, date of birth blank', await val(p.apply, 'kept') === 'Typed' && await val(p.apply, 'dob') === '');
check('Search box in the page header untouched', await val(p.apply, 'hs') === '');
check('Business Analyst job gets the BA resume', /ba/i.test(await file(p.ba)), await file(p.ba));
check('Form without a <form> tag filled', await val(p.noform, 'em') === me.email);
check('Form opened by a button filled', await val(p.popup, 'em') === me.email);
check('"Apply to ..." pop-up filled', await val(p.dialog, 'em') === me.email);
check('Embedded form filled', await p.frame.frameLocator('iframe').locator('#em').inputValue() === me.email);
check('Tiny embedded frame ignored', await p.tiny.frames()[1].evaluate(() => document.getElementById('em').value) === '');
for (const n of ['contact', 'login', 'signup', 'pay']) check(`Left alone: ${n} form`, await val(p[n], 'em') === '');

// A cleared box stays empty; the next step of the same form is filled.
await p.apply.fill('#em', '');
await p.apply.evaluate(() => { document.getElementById('more').innerHTML = '<label for=np>Notice Period</label><input id=np>'; });
await p.apply.waitForTimeout(4500);
check('Cleared box is not filled again', await val(p.apply, 'em') === '');
check('Next step filled when it appears', await val(p.apply, 'np') === me.notice_period, me.notice_period ? '' : 'no notice period saved');
check('Nothing submitted', (await Promise.all(Object.values(p).map((x) => x.title()))).every((t) => t !== 'SUBMITTED'));
await p.ba.evaluate(() => document.querySelector('#aijs-banner button').click());
await p.ba.waitForTimeout(500);
check('A website cannot press the Claude button', await banner(p.ba).locator('button').count() === 1);

// The switch in the popup
const pop = await ctx.newPage();
await pop.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
await pop.waitForTimeout(800);
check('Popup syncs by itself, no Sync button', (await pop.textContent('#sync-status')).startsWith('Synced') && await pop.locator('#btn-sync').count() === 0);
check('Auto-fill is on by default', await pop.isChecked('#auto-fill'));
await pop.uncheck('#auto-fill');
const off = await open('off');
await off.waitForTimeout(3000);
check('Auto-fill off: nothing filled', await val(off, 'em') === '');

if (process.argv.includes('--claude')) {
  const unknown = resolve(ROOT, 'data', 'unknown_values.md');
  const saved = readFileSync(unknown, 'utf8');
  await p.ba.evaluate(() => { const d = document.createElement('div'); d.innerHTML = '<label for=deg>Highest degree</label><input id=deg>'; document.querySelector('form').prepend(d); });
  await p.ba.waitForTimeout(3500);
  await banner(p.ba).locator('button').click();
  await p.ba.waitForFunction(() => /^Done|could not/.test(document.getElementById('aijs-banner')?.textContent || ''), null, { timeout: 120000 }).catch(() => {});
  check('"Fill the rest with Claude" works', await val(p.ba, 'deg') !== '', await val(p.ba, 'deg'));
  writeFileSync(unknown, saved);
}
await ctx.close();
srv.close();
console.log(`\n${results.filter(Boolean).length} of ${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
