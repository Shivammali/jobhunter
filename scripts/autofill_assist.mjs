#!/usr/bin/env node
/**
 * autofill_assist.mjs — Human-in-the-loop browser form pre-filler (Playwright).
 *
 * Opens a target job URL in a visible (headed) Chromium window using a persistent
 * local profile (.browser-profile/) so you only log in to LinkedIn/Naukri once.
 *
 * SAFETY GUARANTEES (Non-Negotiable):
 *   - NEVER clicks Submit / Apply / Send application buttons.
 *   - NEVER fills sensitive IDs/personal fields: Aadhaar, PAN, passport, bank, UAN,
 *     DOB, gender, marital status, caste/category.
 *   - NEVER checks bond / service-agreement acknowledgement boxes.
 *   - Leaves the browser open for human review & manual Submit.
 *
 * Usage:
 *   node scripts/autofill_assist.mjs --url <job_url> [--resume <path/to/resume.pdf>]
 */

import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(ROOT, 'career-ops', 'package.json'));

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright not found in ./career-ops. Run: cd career-ops && npm install && npx playwright install chromium');
  process.exit(1);
}

let loadYaml;
try {
  ({ load: loadYaml } = require('js-yaml'));
} catch {
  // Minimal fallback parser for simple key: value YAML inside career-ops
  loadYaml = null;
}

const args = process.argv.slice(2);
const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : '';
};

const targetUrl = getArg('--url');
const resumeArg = getArg('--resume');
if (!targetUrl) {
  console.error('Usage: node scripts/autofill_assist.mjs --url <job_url> [--resume <path/to/resume.pdf>]');
  process.exit(1);
}

const profilePath = resolve(ROOT, 'career-ops', 'config', 'profile.yml');
if (!existsSync(profilePath)) {
  console.error(`Missing profile: ${profilePath}`);
  process.exit(1);
}

const rawYaml = readFileSync(profilePath, 'utf8');
let profile = {};
if (loadYaml) {
  profile = loadYaml(rawYaml) || {};
} else {
  console.warn('Warning: js-yaml not installed; loading limited basic fields.');
  const pick = (k) => {
    const m = rawYaml.match(new RegExp(`^\\s*${k}:\\s*"?([^"#\\n]+)"?`, 'm'));
    return m ? m[1].trim() : '';
  };
  profile = {
    candidate: {
      full_name: pick('full_name'),
      email: pick('email'),
      phone: pick('phone'),
      location: pick('location'),
      linkedin: pick('linkedin'),
      github: pick('github'),
      notice_period: pick('notice_period'),
      years_of_experience: pick('years_of_experience'),
    },
  };
}

const cand = profile.candidate || {};
const nameParts = String(cand.full_name || '').trim().split(/\s+/);
const firstName = nameParts[0] || '';
const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';

// Hard blocklist — NEVER auto-fill sensitive or legal-binding fields (matches career-ops/modes/in/apply.md)
const SENSITIVE_RE = /(aadhaar|aadhar|pan\b|passport|bank|account\s*no|ifsc|uan\b|date\s*of\s*birth|\bdob\b|gender|marital|caste|category|religion|disability|bond|service\s*agreement|current\s*ctc|expected\s*ctc|salary)/i;

const FIELD_MAP = [
  { re: /first\s*name|given\s*name/i, value: firstName, label: 'First name' },
  { re: /last\s*name|surname|family\s*name/i, value: lastName, label: 'Last name' },
  { re: /full\s*name|^name$/i, value: String(cand.full_name || ''), label: 'Full name' },
  { re: /e-?mail/i, value: String(cand.email || ''), label: 'Email' },
  { re: /phone|mobile|contact\s*number|whatsapp/i, value: String(cand.phone || ''), label: 'Phone' },
  { re: /linkedin/i, value: String(cand.linkedin || ''), label: 'LinkedIn' },
  { re: /github/i, value: String(cand.github || ''), label: 'GitHub' },
  { re: /portfolio|website/i, value: String(cand.portfolio_url || ''), label: 'Portfolio' },
  { re: /city|current\s*location|^location$/i, value: String(cand.location || ''), label: 'Location' },
  { re: /notice\s*period/i, value: String(cand.notice_period || ''), label: 'Notice period' },
  { re: /total\s*experience|years?\s*of\s*experience/i, value: String(cand.years_of_experience || ''), label: 'Experience' },
].filter((f) => f.value);

async function fillSafeFields(page, absResume) {
  let filledCount = 0;
  const skippedSensitive = [];

  const inputs = await page.locator('input, textarea').all();
  for (const el of inputs) {
    try {
      const visible = await el.isVisible();
      if (!visible) continue;
      const type = ((await el.getAttribute('type')) || 'text').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'password', 'checkbox', 'radio'].includes(type)) {
        continue;
      }

      const meta = await el.evaluate((node) => {
        const id = node.id ? document.querySelector(`label[for="${CSS.escape(node.id)}"]`)?.textContent : '';
        const wrapLabel = node.closest('label')?.textContent || '';
        return [
          id || '',
          wrapLabel,
          node.getAttribute('aria-label') || '',
          node.getAttribute('placeholder') || '',
          node.getAttribute('name') || '',
          node.id || '',
        ].join(' ').replace(/\s+/g, ' ').trim();
      });

      if (!meta) continue;
      if (SENSITIVE_RE.test(meta)) {
        skippedSensitive.push(meta.slice(0, 60));
        continue;
      }

      if (type === 'file' && absResume && existsSync(absResume) && /resume|cv|upload/i.test(meta)) {
        await el.setInputFiles(absResume);
        console.log(`  [UPLOAD] ${meta.slice(0, 50)} <- ${absResume}`);
        filledCount++;
        continue;
      }

      const currentVal = await el.inputValue();
      if (currentVal && currentVal.trim().length > 0) continue; // never overwrite existing data

      for (const rule of FIELD_MAP) {
        if (rule.re.test(meta)) {
          await el.fill(rule.value);
          console.log(`  [FILLED] ${rule.label} <- (${meta.slice(0, 45)})`);
          filledCount++;
          break;
        }
      }
    } catch {
      // Ignore detached/stale elements
    }
  }

  console.log(`\nSummary: pre-filled ${filledCount} safe field(s).`);
  if (skippedSensitive.length) {
    console.log('Left blank intentionally (sensitive / CTC / legal — fill manually):');
    for (const s of [...new Set(skippedSensitive)].slice(0, 10)) {
      console.log(`  - ${s}`);
    }
  }
  console.log('\nSAFETY STOP: Review EVERY field in the browser. Click Submit YOURSELF when ready.');
}

async function main() {
  const userDataDir = resolve(ROOT, '.browser-profile');
  const absResume = resumeArg ? resolve(ROOT, resumeArg) : '';
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: { width: 1280, height: 860 },
  });

  const page = context.pages()[0] || (await context.newPage());
  console.log(`Opening: ${targetUrl}`);
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });

  console.log('\nIf you need to log in (LinkedIn / Naukri) or click "Apply" to open the form, do that in the browser.');
  console.log('Press ENTER here whenever the application form is visible to pre-fill safe fields (or type "q" + ENTER to quit).');

  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    const cmd = chunk.trim().toLowerCase();
    if (cmd === 'q' || cmd === 'quit' || cmd === 'exit') break;
    await fillSafeFields(page, absResume);
    console.log('\nPress ENTER again to fill the next step (e.g. Easy Apply step 2), or type "q" to close.');
  }

  await context.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
