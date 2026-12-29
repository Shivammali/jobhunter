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
 *   collect telegram   read the telegram_groups in config/search.yml (needs Telegram login)
 *
 * Usage: node scripts/job_browser.mjs [url ...]
 */
import { writeFileSync, readFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { createInterface } from 'readline';
import { spawn } from 'child_process';
import { collect } from './naukri_login_collect.mjs';
import { collectTelegram, telegramSignedIn, TELEGRAM } from './telegram_group_collect.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(ROOT, 'career-ops', 'package.json'));
const { chromium } = require('playwright');
const STATUS = resolve(ROOT, 'data', 'logins.json');
const EXT = resolve(ROOT, 'extension');
let telegramWaiting = false; // collect as soon as you have signed in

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
    // Telegram has no login cookie: ask its own page, when one is open.
    const tg = ctx.pages().find((p) => p.url().startsWith(TELEGRAM));
    const signedIn = tg ? await telegramSignedIn(tg) : null;
    if (signedIn !== null) state.telegram = signedIn;
    if (signedIn && telegramWaiting) { telegramWaiting = false; handle('collect telegram'); }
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

const python = resolve(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const runPython = (...args) => new Promise((done) => {
  spawn(python, args, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, PYTHONUTF8: '1' } }).on('close', done).on('error', done);
});

// Read the groups, then put the new jobs into the ranked list.
async function telegram() {
  if (!(await collectTelegram(ctx))) {
    telegramWaiting = true;
    console.log('Log in to Telegram in the Job Browser window. Collecting starts by itself after that.');
    return;
  }
  await runPython('scripts/scrape_telegram_public.py', '--groups-only');
  await runPython('scripts/parse_telegram_pdf.py');
  await runPython('scripts/score_and_merge.py');
  console.log('Telegram groups done.');
  // Close the window when nothing else is open in it. The login stays saved.
  for (const p of ctx.pages()) if (p.url().startsWith(TELEGRAM)) {
    await saveStatus();
    if (ctx.pages().every((q) => q === p || q.url() === 'about:blank')) await ctx.close();
    else await p.close();
  }
}

let collecting = false;
async function handle(line) {
  const cmd = line.trim();
  if (/^https?:\/\//i.test(cmd)) return open(cmd);
  if (collecting) return;
  if (cmd === 'collect telegram') {
    collecting = true;
    try { await telegram(); } catch (e) { console.log(`Telegram collect failed: ${e.message.split('\n')[0]}`); }
    collecting = false;
    return;
  }
  if (cmd !== 'collect') return;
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
