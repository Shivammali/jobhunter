#!/usr/bin/env node
/**
 * render_cv_pdf.mjs — Convert a Markdown CV (e.g. career-ops/cv.md) to a clean,
 * ATS-friendly PDF using Playwright Chromium already installed in ./career-ops.
 *
 * Strips HTML comments (<!-- TODO / notes -->) automatically so internal notes
 * never appear in the exported PDF.
 *
 * Usage:
 *   node scripts/render_cv_pdf.mjs --in career-ops/cv.md --out resume/improved/QA_Resume.pdf
 */

import { readFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(ROOT, 'career-ops', 'package.json'));
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const getArg = (f) => {
  const i = args.indexOf(f);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : '';
};

const inFile = getArg('--in');
const outFile = getArg('--out');
if (!inFile || !outFile) {
  console.error('Usage: node scripts/render_cv_pdf.mjs --in <cv.md> --out <output.pdf>');
  process.exit(1);
}

const esc = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const inlineFmt = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');

function mdToHtml(md) {
  const clean = md.replace(/<!--[\s\S]*?-->/g, '').trim();
  const lines = clean.split(/\r?\n/);
  const out = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      closeList();
      continue;
    }
    if (line === '---') {
      closeList();
      out.push('<hr>');
      continue;
    }
    if (line.startsWith('#### ')) {
      closeList();
      out.push(`<h4>${inlineFmt(line.slice(5))}</h4>`);
    } else if (line.startsWith('### ')) {
      closeList();
      out.push(`<h3>${inlineFmt(line.slice(4))}</h3>`);
    } else if (line.startsWith('## ')) {
      closeList();
      out.push(`<h2>${inlineFmt(line.slice(3))}</h2>`);
    } else if (line.startsWith('# ')) {
      closeList();
      out.push(`<h1>${inlineFmt(line.slice(2))}</h1>`);
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inlineFmt(line.slice(2))}</li>`);
    } else {
      closeList();
      out.push(`<p>${inlineFmt(line)}</p>`);
    }
  }
  closeList();
  return out.join('\n');
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  @page { size: A4; margin: 7mm 11mm; }
  body {
    font-family: "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: 8.55pt;
    line-height: 1.25;
    color: #1a1a1a;
    margin: 0;
  }
  h1 {
    font-size: 17.5pt;
    margin: 0 0 2pt 0;
    color: #0f172a;
    letter-spacing: 0.2pt;
  }
  h1 + p {
    margin: 0 0 6pt 0;
    color: #334155;
    font-size: 8.8pt;
    line-height: 1.36;
  }
  h2 {
    font-size: 9.8pt;
    text-transform: uppercase;
    letter-spacing: 0.65pt;
    color: #0f172a;
    border-bottom: 1.1pt solid #cbd5e1;
    padding-bottom: 1.5pt;
    margin: 8.5pt 0 4pt 0;
    break-after: avoid;
  }
  h3 {
    font-size: 9.4pt;
    margin: 4pt 0 1pt 0;
    color: #0f172a;
    break-after: avoid;
  }
  h3 + p {
    margin: 0 0 3pt 0;
    color: #475569;
    font-size: 8.5pt;
    break-after: avoid;
  }
  h4 {
    font-size: 8.95pt;
    margin: 4.5pt 0 2pt 0;
    color: #1e293b;
    break-after: avoid;
  }
  p { margin: 1.5pt 0 3pt 0; }
  ul { margin: 1.5pt 0 4pt 0; padding-left: 14pt; }
  li { margin: 1.2pt 0; }
  hr { border: none; border-top: 0.6pt solid #e2e8f0; margin: 4.5pt 0; }
</style>
</head>
<body>
${mdToHtml(readFileSync(resolve(ROOT, inFile), 'utf8'))}
</body>
</html>`;

async function main() {
  const absOut = resolve(ROOT, outFile);
  mkdirSync(dirname(absOut), { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: absOut, format: 'A4', printBackground: true });
    console.log(`Rendered ATS PDF: ${absOut}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
