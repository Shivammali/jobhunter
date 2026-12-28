#!/usr/bin/env node
/**
 * naukri_login_collect.mjs — Authenticated Naukri collector (READ-ONLY).
 *
 * Uses the persistent local Playwright Chromium profile (./.browser-profile/)
 * so you log in to Naukri ONCE manually (no passwords stored, no CAPTCHA bypass).
 * Once signed in, it collects:
 *   1. Your personalized Naukri Recommended Jobs (/mnjuser/recommendedjobs)
 *   2. Fresh logged-in Naukri search pages (QA & Business Analyst across preferred cities)
 *
 * Saves results to ./data/jobs_raw/naukri_logged_in.jsonl for score_and_merge.py.
 * SAFETY: Strictly read-only — NEVER applies to or submits any job.
 *
 * Usage:
 *   node scripts/naukri_login_collect.mjs
 */

import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(ROOT, 'career-ops', 'package.json'));
const { chromium } = require('playwright');

const OUT_PATH = resolve(ROOT, 'data', 'jobs_raw', 'naukri_logged_in.jsonl');
const PROFILE_DIR = resolve(ROOT, '.browser-profile');

const SEARCH_URLS = [
  'https://www.naukri.com/mnjuser/recommendedjobs',
  'https://www.naukri.com/manual-testing-jobs-in-pune?jobAge=7&experience=3',
  'https://www.naukri.com/qa-analyst-jobs-in-pune?jobAge=7&experience=3',
  'https://www.naukri.com/manual-testing-jobs-in-mumbai?jobAge=7&experience=3',
  'https://www.naukri.com/manual-testing-jobs-in-hyderabad-secunderabad?jobAge=7&experience=3',
  'https://www.naukri.com/manual-testing-jobs-in-bengaluru?jobAge=7&experience=3',
  'https://www.naukri.com/business-analyst-jobs-in-pune?jobAge=7&experience=3',
  'https://www.naukri.com/business-analyst-jobs-in-mumbai?jobAge=7&experience=3',
  'https://www.naukri.com/business-analyst-jobs-in-hyderabad-secunderabad?jobAge=7&experience=3',
  'https://www.naukri.com/business-analyst-jobs-in-bengaluru?jobAge=7&experience=3',
  'https://www.naukri.com/manual-testing-remote-jobs?jobAge=7&experience=3',
  'https://www.naukri.com/business-analyst-remote-jobs?jobAge=7&experience=3',
];

function loadExisting() {
  const map = new Map();
  if (!existsSync(OUT_PATH)) return map;
  const lines = readFileSync(OUT_PATH, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.job_url) map.set(obj.job_url.toLowerCase(), obj);
    } catch {}
  }
  return map;
}

function saveAll(map) {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  const lines = [...map.values()].map((o) => JSON.stringify(o));
  writeFileSync(OUT_PATH, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
}

async function extractCardsFromPage(page, pageUrl) {
  return await page.evaluate((srcUrl) => {
    const out = [];
    const seen = new Set();
    const selectors = [
      'article.jobTuple',
      '.srp-jobtuple-wrapper',
      '.cust-job-tuple',
      '[data-job-id]',
      '.list article',
    ];
    let cards = [];
    for (const sel of selectors) {
      const found = document.querySelectorAll(sel);
      if (found.length > cards.length) cards = found;
    }
    const now = new Date().toISOString();
    for (const card of cards) {
      const a = card.querySelector('a.title, a[href*="job-listings"], a[href*="/jd/"]');
      const href = a ? a.href : '';
      const title = a ? a.textContent.trim() : '';
      if (!title || !href || seen.has(href)) continue;
      seen.add(href);
      const comp = card.querySelector('a.comp-name, .comp-name, .subTitle, .companyInfo a')?.textContent?.trim() || '';
      const loc = card.querySelector('.locWdth, .loc-wrap, .location, li.location')?.textContent?.trim() || '';
      const exp = card.querySelector('.expwdth, .exp-wrap, .experience, li.experience')?.textContent?.trim() || '';
      const sal = card.querySelector('.sal-wrap, .salary, li.salary')?.textContent?.trim() || '';
      const desc = card.querySelector('.job-desc, .job-description, .ellipsis')?.textContent?.trim() || '';
      const tags = [...card.querySelectorAll('.tags-gt li, .tag-li, ul.has-description li')].map((el) => el.textContent.trim()).filter(Boolean).join(', ');
      out.push({
        source: 'naukri:auth',
        title,
        company: comp,
        location: loc,
        experience: exp,
        salary: sal,
        is_remote: /remote|work from home|wfh/i.test(`${loc} ${title} ${desc}`),
        job_url: href,
        job_url_direct: href,
        emails: '',
        description: [desc, tags ? `Skills: ${tags}` : '', exp ? `Exp: ${exp}` : '', sal ? `Salary: ${sal}` : ''].filter(Boolean).join(' | '),
        search_page: srcUrl,
        scraped_at: now,
      });
    }
    return out;
  }, pageUrl);
}

export async function collect(context) {
  const jobsMap = loadExisting();
  const page = await context.newPage();

  // Also passively capture Naukri's own JSON search API payloads while browsing!
  page.on('response', async (resp) => {
    try {
      const url = resp.url();
      if (!url.includes('/jobapi/v3/search') && !url.includes('/recommendedjobs')) return;
      const ct = resp.headers()['content-type'] || '';
      if (!ct.includes('json')) return;
      const data = await resp.json();
      const items = data.jobDetails || data.recommendedJobs || [];
      if (!Array.isArray(items) || !items.length) return;
      let added = 0;
      for (const it of items) {
        const title = it.title || it.designation || '';
        const jdUrl = it.jdURL
          ? (it.jdURL.startsWith('http') ? it.jdURL : `https://www.naukri.com${it.jdURL}`)
          : (it.jobId ? `https://www.naukri.com/job-listings-${it.jobId}` : '');
        if (!title || !jdUrl) continue;
        const key = jdUrl.toLowerCase();
        const locs = (it.placeholders || []).filter((p) => p.type === 'location').map((p) => p.label).join(', ');
        const exps = (it.placeholders || []).filter((p) => p.type === 'experience').map((p) => p.label).join(', ');
        const sals = (it.placeholders || []).filter((p) => p.type === 'salary').map((p) => p.label).join(', ');
        const rec = {
          source: 'naukri:auth',
          title,
          company: it.companyName || '',
          location: locs || it.location || '',
          experience: exps || '',
          salary: sals || '',
          is_remote: /remote|wfh|work from home/i.test(`${locs} ${title} ${it.jobDescription || ''}`),
          job_url: jdUrl,
          job_url_direct: jdUrl,
          emails: '',
          description: [
            (it.jobDescription || '').replace(/<[^>]+>/g, ' '),
            it.tagsAndSkills ? `Skills: ${it.tagsAndSkills}` : '',
            exps ? `Exp: ${exps}` : '',
            sals ? `Salary: ${sals}` : '',
          ].filter(Boolean).join(' | '),
          scraped_at: new Date().toISOString(),
        };
        if (!jobsMap.has(key)) added++;
        jobsMap.set(key, rec);
      }
      if (added > 0) {
        saveAll(jobsMap);
        console.log(`  [API] Captured +${added} new Naukri jobs (total: ${jobsMap.size})`);
      }
    } catch {}
  });

  for (const url of SEARCH_URLS) {
    console.log(`Visiting: ${url}`);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(3500);
      // Light scroll to trigger lazy job cards
      for (let i = 0; i < 4; i++) {
        await page.mouse.wheel(0, 900);
        await page.waitForTimeout(800);
      }
      const cards = await extractCardsFromPage(page, url);
      let added = 0;
      for (const c of cards) {
        const key = c.job_url.toLowerCase();
        if (!jobsMap.has(key)) {
          jobsMap.set(key, c);
          added++;
        }
      }
      console.log(`  [DOM] ${cards.length} cards seen, +${added} new (total: ${jobsMap.size})`);
      saveAll(jobsMap);
    } catch (err) {
      console.log(`  WARNING: ${err.message}`);
    }
  }

  saveAll(jobsMap);
  console.log(`\nDONE! Saved ${jobsMap.size} unique authenticated Naukri jobs to:\n  ${OUT_PATH}`);
  console.log('Next: click "Re-Score & Merge" in the Portal to see them ranked!');
  await page.close();
}

async function main() {
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: { width: 1320, height: 860 },
  });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto('https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded' });
  console.log('Log in to Naukri in the browser window (if not already), then press ENTER here.');
  await new Promise((res) => process.stdin.once('data', res));
  await collect(context);
  await context.close();
  process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
