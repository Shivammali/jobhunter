#!/usr/bin/env node
/**
 * job_browser.mjs — One shared, visible "Job Browser" for logins and applications.
 *
 * Uses the persistent local profile (./.browser-profile/) with the autofill
 * extension preloaded. You sign in yourself; passwords are never read or stored.
 * NEVER clicks Apply / Submit / Send.
 *
 * Started by the portal, which sends one command per line on stdin:
 *   https://...   open the address in a new tab
 *   collect       collect Naukri Recommended + fresh jobs (needs Naukri login)
 *
 * Usage: node scripts/job_browser.mjs [url ...]
 */
import { writeFileSync, readFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { createInterface } from 'readline';
import { collect } from './naukri_login_collect.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(ROOT, 'career-ops', 'package.json'));
const { chromium } = require('playwright');
const STATUS = resolve(ROOT, 'data', 'logins.json');
const EXT = resolve(ROOT, 'extension');

// Sites whose sign-in cookie is known, so the portal can show "Logged in" by itself.
const SESSION_COOKIES = {
  naukri: ['naukri.com', 'nauk_at'],
  linkedin: ['linkedin.com', 'li_at'],
};

const ctx = await chromium.launchPersistentContext(resolve(ROOT, '.browser-profile'), {
  channel: 'chromium',
  headless: false,
  viewport: null,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
ctx.on('close', () => process.exit(0));

async function saveStatus() {
  try {
    const cookies = await ctx.cookies();
    let state = {};
    try { state = JSON.parse(readFileSync(STATUS, 'utf8')); } catch {}
    for (const [site, [domain, name]] of Object.entries(SESSION_COOKIES)) {
      state[site] = cookies.some((c) => c.name === name && c.domain.endsWith(domain));
    }
    mkdirSync(dirname(STATUS), { recursive: true });
    writeFileSync(STATUS, JSON.stringify(state));
    return state;
  } catch {
    return {};
  }
}
setInterval(saveStatus, 3000);

async function open(url) {
  const blank = ctx.pages().find((p) => p.url() === 'about:blank');
  const page = blank || (await ctx.newPage());
  await page.bringToFront();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch((e) => console.log(`Could not open ${url}: ${e.message.split('\n')[0]}`));
}

let collecting = false;
async function handle(line) {
  const cmd = line.trim();
  if (/^https?:\/\//i.test(cmd)) return open(cmd);
  if (cmd !== 'collect' || collecting) return;
  if (!(await saveStatus()).naukri) {
    console.log('Log in to Naukri first, then click Collect again.');
    return open('https://www.naukri.com/nlogin/login');
  }
  collecting = true;
  try {
    await collect(ctx);
  } catch (e) {
    console.log(`Naukri collect failed: ${e.message.split('\n')[0]}`);
  }
  collecting = false;
}

createInterface({ input: process.stdin }).on('line', handle);
for (const arg of process.argv.slice(2)) await handle(arg);
