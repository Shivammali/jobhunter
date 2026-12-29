/**
 * telegram_group_collect.mjs — Reads job posts and PDFs from Telegram groups that need a login (READ-ONLY).
 *
 * Uses Telegram Web in the Job Browser, where you sign in yourself. Reads only the groups listed under
 * telegram_groups in config/search.yml. Never opens private chats, never joins, writes or reacts,
 * and skips messages the group has protected against saving. Sender names are not stored.
 *
 * Output: data/jobs_raw/telegram_groups_raw.jsonl and PDFs in data/telegram_pdfs/.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const yaml = createRequire(resolve(ROOT, 'career-ops', 'package.json'))('js-yaml');
const RAW = resolve(ROOT, 'data', 'jobs_raw', 'telegram_groups_raw.jsonl');
const PDF_DIR = resolve(ROOT, 'data', 'telegram_pdfs');
export const TELEGRAM = 'https://web.telegram.org/k/';
const DAY = 86400;
const MAX_PDFS = 10;
// Study material is often shared too; its links would show up as fake jobs.
const NOT_JOBS_RE = /interview|question|resume|syllabus|course|training|tutorial|notes|guide|cheat\s?sheet/i;
// Members also chat in groups; only posts that read like a job opening are kept.
const JOB_RE = /hiring|opening|vacanc|walk-?\s?in|we are looking|looking for .*(engineer|tester|analyst|qa)|apply (here|now|link|at|via)|(position|role|job title|company|experience)\s*[:\-]/i;

export function telegramGroups() {
  const cfg = yaml.load(readFileSync(resolve(ROOT, 'config', 'search.yml'), 'utf8')) || {};
  return (cfg.telegram_groups || []).map((g) => String(g).replace(/^@|^https?:\/\/t(elegram)?\.me\//, '').trim()).filter((g) => /^\w{4,}$/.test(g));
}

// true = signed in, false = login page shown, null = still loading
export const telegramSignedIn = (page) => page.evaluate(() => {
  const shown = (id) => Boolean(document.getElementById(id)?.getClientRects().length);
  if (shown('auth-pages')) return false;
  return shown('page-chats') && Boolean(localStorage.getItem('user_auth')) ? true : null;
}).catch(() => null);

async function settled(page) {
  for (let i = 0; i < 60; i++) {
    const state = await telegramSignedIn(page);
    if (state !== null) return state;
    await page.waitForTimeout(500);
  }
  return false;
}

// Messages on screen now. Stops if the open chat is not a group (private chats have positive ids).
const readMessages = (page) => page.evaluate(() => [...document.querySelectorAll('.bubbles .bubble[data-mid][data-timestamp]:not(.is-date):not(.is-sponsored):not(.service)')]
  .filter((b) => (b.dataset.peerId || '').startsWith('-'))
  .map((b) => {
    const box = b.querySelector('.message')?.cloneNode(true);
    box?.querySelectorAll('.time, .reactions, .reply, .document-container, .web').forEach((e) => e.remove());
    box?.querySelectorAll('br').forEach((e) => e.replaceWith('\n'));
    const doc = b.querySelector('.document');
    // Long names are shortened on screen; the full one is in the title.
    const name = doc?.querySelector('.document-name [title]')?.title || doc?.querySelector('.document-name')?.textContent || '';
    return {
      mid: b.dataset.mid,
      id: Number(b.dataset.mid) % 4294967296,
      ts: Number(b.dataset.timestamp),
      text: (box?.textContent || '').trim(),
      links: [...new Set([...(box?.querySelectorAll('a[href^="http"]') || [])].map((a) => a.href))],
      pdf: Boolean(doc) && (/\.pdf\s*$/i.test(name) || doc.querySelector('.document-ico')?.textContent.trim().toLowerCase() === 'pdf'),
      file: name,
      locked: b.classList.contains('no-forwards'),
    };
  }));

async function savePdf(page, group, m) {
  const day = new Date(m.ts * 1000).toISOString().slice(0, 10);
  const target = resolve(PDF_DIR, `${group}_${day}_${m.id}.pdf`);
  if (existsSync(target)) return false;
  mkdirSync(PDF_DIR, { recursive: true });
  const waiting = page.waitForEvent('download', { timeout: 60000 });
  waiting.catch(() => {});
  // A plain click opens a preview, so use the message menu's Download.
  await page.locator(`.bubble[data-mid="${m.mid}"] .document`).first().click({ button: 'right', timeout: 5000 });
  await page.locator('.btn-menu.active .btn-menu-item', { hasText: /^.?Download/ }).first().click({ timeout: 5000 });
  await (await waiting).saveAs(target);
  if (readFileSync(target).subarray(0, 5).toString() !== '%PDF-') { unlinkSync(target); throw new Error('the file is not a PDF'); }
  console.log(`  Saved PDF: ${group}_${day}_${m.id}.pdf`);
  return true;
}

async function readGroup(page, group, days) {
  await page.goto('about:blank');
  await page.goto(`${TELEGRAM}#@${group}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('.bubbles .bubble[data-mid][data-timestamp]', { timeout: 45000 });
  await page.waitForTimeout(2500);
  if (!new URL(page.url()).hash.toLowerCase().includes(group.toLowerCase())) throw new Error('a different chat opened, so nothing was read');
  const down = page.locator('.bubbles-go-down:visible').first(); // start from the newest message
  if (await down.count()) { await down.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(2000); }

  const cutoff = Date.now() / 1000 - days * DAY;
  const posts = new Map();
  const seen = new Set();
  let locked = 0; let pdfs = 0; let still = 0; let oldest = Infinity;
  for (let i = 0; i < 80 && still < 5 && oldest > cutoff; i++) {
    const before = seen.size;
    for (const m of await readMessages(page)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      oldest = Math.min(oldest, m.ts);
      if (m.ts < cutoff) continue;
      if (m.locked) { locked++; continue; }
      if (m.pdf && !NOT_JOBS_RE.test(m.file) && pdfs < MAX_PDFS) {
        try { if (await savePdf(page, group, m)) pdfs++; } catch (e) {
          await page.keyboard.press('Escape'); // close a menu left open
          console.log(`  Could not save a PDF: ${e.message.split('\n')[0]}`);
        }
      }
      if (m.text.length >= 20 && JOB_RE.test(m.text)) posts.set(m.id, { channel: group, id: m.id, ts: m.ts, text: m.text.slice(0, 4000), links: m.links });
    }
    still = seen.size === before ? still + 1 : 0;
    await page.evaluate(() => { const box = document.querySelector('.bubbles .bubbles-inner')?.closest('.scrollable-y'); if (box) box.scrollTop = 0; });
    await page.waitForTimeout(1200);
  }
  console.log(`  @${group}: ${seen.size} messages read, ${posts.size} job posts, ${pdfs} new PDFs${locked ? `, ${locked} protected messages skipped` : ''}`);
  return [...posts.values()];
}

/** Returns false when you still need to sign in (the login page stays open). */
export async function collectTelegram(ctx, days = 2) {
  const groups = telegramGroups();
  if (!groups.length) { console.log('No telegram_groups in config/search.yml.'); return true; }
  const page = ctx.pages().find((p) => p.url().startsWith(TELEGRAM)) || await ctx.newPage();
  await page.bringToFront();
  if (!page.url().startsWith(TELEGRAM)) await page.goto(TELEGRAM, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (!(await settled(page))) return false;

  const keep = new Map();
  const weekAgo = Date.now() / 1000 - 7 * DAY;
  const key = (r) => `${r.channel}/${r.id}`;
  if (existsSync(RAW)) {
    for (const line of readFileSync(RAW, 'utf8').split('\n').filter(Boolean)) {
      const r = JSON.parse(line);
      if (r.ts > weekAgo) keep.set(key(r), r);
    }
  }
  for (const group of groups) {
    console.log(`Reading Telegram group @${group} (last ${days} days)`);
    try {
      for (const r of await readGroup(page, group, days)) keep.set(key(r), r);
    } catch (e) {
      console.log(`  Could not read @${group}: ${e.message.split('\n')[0]}`);
    }
  }
  mkdirSync(dirname(RAW), { recursive: true });
  writeFileSync(RAW, [...keep.values()].map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf8');
  return true;
}
