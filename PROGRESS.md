# AI Job Search — Portable Blueprint & Progress Tracker

> **Last updated:** 2026-12-29
> **To set this up on another computer:** get the **whole folder** (not this file alone), then double-click `SETUP.bat` (Windows). This file records how the system works and what has been built. It is not enough to rebuild the code.
> **Privacy Rule:** NEVER put personal data (names, CV contents, phone, email, CTC, API keys, cookies, browser sessions, or Telegram sessions) inside this file. All personal data lives strictly in local-only files (`./resume/`, `./career-ops/cv.md`, `./career-ops/cv-ba.md`, `./career-ops/config/profile.yml`, `./data/`, `./.browser-profile/`).
> **Golden Rule (Non-Negotiable):** Strictly **human-in-the-loop**. Forms are pre-filled automatically and recruiter emails are drafted automatically — **only the human clicks Submit or Send**. No script or agent may ever auto-submit an application or auto-send an email.

---

## 0. Instructions for an AI Agent Opening This File

1. Enforce the **Golden Rule**: never auto-submit applications, never auto-send emails, never fill Aadhaar/PAN/passport/bank/UAN/DOB/gender/marital status/caste/bond checkboxes.
2. All code is in this folder, including `career-ops`, `freehire` and `JobSpy`. **Do not clone them again and do not recreate scripts.** If `scripts/`, `portal/` or `extension/` is missing, ask the user to get the whole folder.
3. To install, run `SETUP.bat` (Section 5) and fix whatever it reports as `FAIL`. `SETUP.bat -CheckOnly` checks without installing.
4. Ask the user for **their own** CV(s), target roles/locations, notice period/CTC, and Telegram PDF source (Section 6). Never assume or reuse another person's data.
5. Keep Section 8 updated whenever custom scripts or setup change.

---

## 1. Goal & Multi-Role Workflow

Build a **local, private** job-search and application-prep pipeline supporting **multiple target role tracks** (e.g., QA Engineer & Business Analyst) for the same candidate:
1. **Naukri** — scraped locally via `JobSpy` (works well from a residential IP; datacenter IPs hit `406 recaptcha`).
2. **LinkedIn** — scraped locally via `JobSpy` (+ optional alert email import via `career-ops/linkedin-import.mjs`).
3. **Daily Telegram channel PDF** — drop PDFs into `./data/telegram_pdfs/`; extractor pulls visible text, embedded `/URI` hyperlink annotations, and recruiter email addresses.
4. *(Optional)* **`freehire` public API** (`https://freehire.me/api/v1/jobs`, no key needed for personal use) and `career-ops` India providers (`instahyre`, `internshala`, `keka`, `darwinbox`, `ripplehire`, `turbohire`).
5. **Dual-CV Scoring & Ranking** — merges & deduplicates every source, scores each posting against each role track, and recommends which CV to use.
6. **ATS PDF Resume Export** — renders clean, 1-page ATS-friendly PDFs from Markdown CVs via Playwright Chromium (`scripts/render_cv_pdf.mjs`) without fabricating facts or skills.
7. **Recruiter Email Drafting (Draft-Only)** — creates `.md` + `.eml` drafts in `./data/email_drafts/` (never auto-sends). Optionally pair with the official Antigravity **Gmail plugin** to save/review drafts directly in Gmail.
8. **Headed Browser Form Pre-Filler (No Auto-Submit)** — opens job URLs in a persistent visible Chromium window, pre-fills safe fields, skips sensitive/CTC/legal fields, and waits for the human to review and click Submit.

---

## 2. What Gets Installed

`SETUP.bat` installs whatever is missing. Nothing here needs to be installed by hand.

| Tool | Version | Why It Is Needed |
| --- | --- | --- |
| Node.js (with `npm`) | `^22.19.0 \|\| >=23.4.0` | `career-ops`, Playwright PDF & autofill |
| `uv` | Latest | Creates the Python environment |
| Python | `3.12` (inside `./.venv`) | `JobSpy`, PDF parsing, scoring, drafts, portal |
| Python libraries | `JobSpy`, `pypdf`, `pdfplumber`, `pyyaml`, `requests`, `beautifulsoup4`, `pandas` | Scraping and parsing |
| Playwright Chromium | Set by `career-ops/package-lock.json` | PDFs and automated browser |
| Claude Code | Latest | **Fill with Claude** (needs the user's own Claude sign-in) |
| `git` | Any modern | Updates and the portal's Git Sync tab |

`docker` is optional, only for self-hosting `freehire`. Chrome, Edge or Brave is needed for the extension.

If Windows has no `winget`, install **App Installer** from the Microsoft Store first.

---

## 3. Included Projects

Already in this repository (MIT, see each `LICENSE`). No separate clone is needed.

| Folder | Upstream | Included Commit | Role |
| --- | --- | --- | --- |
| `./career-ops` | https://github.com/career-ops-hq/career-ops | `ecee65706` | Scoring, tailored ATS PDFs, tracker, `linkedin-import.mjs`, India providers and India/Naukri modes, `prepare-application.mjs` (never POSTs) |
| `./freehire` | https://github.com/strelov1/freehire | `189f83b98` | Go Naukri adapter and reference autofill extension. Public API works with no key |
| `./JobSpy` | https://github.com/speedyapply/JobSpy | `7a0daee` | Python scraper for Naukri, LinkedIn and other boards |

---

## 4. Workspace Layout (Relative Paths)

```text
<workspace-root>/
├── .gitignore                   # Privacy shield — blocks resume/, data/, profile.yml, search.yml
├── PROGRESS.md                  # How it works + build status (ZERO personal data!)
├── README.md                    # Short setup steps for a new computer
├── CLAUDE.md                    # Setup steps and rules that Claude Code reads automatically
├── SETUP.bat                    # Double-click: install + check everything (Windows)
├── START.bat                    # Double-click: open the portal (Windows)
├── start_portal.ps1             # One-command launcher for the Local Web Portal (Windows)
├── start_portal.sh              # One-command launcher for the Local Web Portal (macOS / Linux)
├── portal/
│   ├── server.py                # Zero-dependency local HTTP portal server (127.0.0.1:8787)
│   └── index.html               # Single-page UI (Dashboard, Jobs, Telegram PDFs, Drafts, Resumes, Git Sync)
├── extension/                   # Chrome/Edge/Brave Manifest V3 autofill extension (NO personal data!)
│   ├── manifest.json            # Load unpacked in chrome://extensions
│   ├── popup.html / popup.css / popup.js  # Pre-fill, My Data, Saved Q&A, Portal sync
│   ├── content.js               # React/Angular-safe filler (NEVER clicks Submit!)
│   └── README.md                # 30-second install & usage guide
├── config/
│   ├── search.example.yml       # Shareable search template (Manual QA + BA tracks, locations, keywords)
│   ├── search.yml               # [LOCAL] Copy of search.example.yml tuned for your search
│   └── profile.template.yml     # Blank profile, copied to career-ops/config/profile.yml
├── scripts/
│   ├── setup.ps1 / setup.sh     # Installer (.ps1 is what SETUP.bat runs; .sh is the older macOS/Linux one)
│   ├── scrape_jobs.py           # Runs JobSpy (naukri, linkedin, indeed, glassdoor, bayt) -> data/jobs_raw/
│   ├── job_browser.mjs          # Shared visible browser for logins + applying (never clicks Submit)
│   ├── naukri_login_collect.mjs # Persistent-login Naukri collector (Recommended + fresh search; read-only!)
│   ├── scrape_extra_sources.py  # freehire API + career-ops feeds (remoteok, remotive, arbeitnow, jobicy, himalayas)
│   ├── scrape_telegram_public.py # Scrapes public t.me/s/<channel> job posts (no login!)
│   ├── telegram_group_collect.mjs # Reads Telegram groups that need the user's own login (read-only)
│   ├── parse_telegram_pdf.py    # Extracts text, /URI links & emails from Telegram PDFs
│   ├── score_and_merge.py       # Merges, deduplicates & scores against all CV tracks
│   ├── draft_recruiter_email.py # Creates DRAFT-ONLY .md + .eml recruiter outreach emails
│   ├── render_cv_pdf.mjs        # Renders clean 1-page ATS PDFs from Markdown CVs
│   ├── autofill_assist.mjs      # Headed Chromium form pre-filler (stops before Submit!)
│   ├── run_all.ps1 / run_all.sh # One-command daily pipeline runner
├── career-ops/                  # Included project (npm install + Playwright Chromium)
│   ├── cv.md                    # [LOCAL ONLY] Track 1 CV in Markdown (e.g. Manual QA)
│   ├── cv-ba.md                 # [LOCAL ONLY] Track 2 CV in Markdown (e.g. Business Analyst)
│   └── config/profile.yml       # [LOCAL ONLY] Candidate profile & India form defaults
├── freehire/                    # Included project (reference / optional Docker self-host)
├── JobSpy/                      # Included project (editable install inside ./.venv)
├── resume/                      # [LOCAL ONLY] Original resumes & ./resume/improved/ PDFs
├── data/                        # [LOCAL ONLY] Runtime outputs & tracker.json (never share!)
│   ├── telegram_pdfs/           # Drop daily Telegram PDFs here (or drag-drop in Portal!)
│   ├── jobs_raw/                # Raw JSONL/CSV from JobSpy & Telegram PDFs
│   ├── jobs_scored/             # latest_ranked.csv & latest_ranked.md
│   └── email_drafts/            # Draft recruiter emails (.md + .eml)
└── .browser-profile/            # [LOCAL ONLY] Persistent Chromium login cookies
```

---

## 5. Installation

**Windows 10/11:** double-click `SETUP.bat`. It is safe to run again.

1. Installs what is missing (Section 2). Say Yes if Windows asks for permission.
2. Rebuilds `./.venv` if it was copied from another computer.
3. Creates the local folders and blank starter files without overwriting anything.
4. Checks Node.js, the Python libraries, the automation browser, the portal and Claude Code by running them. Each shows `PASS` or `FAIL`.
5. Lists what only the user can do, and offers a daily 8:45 AM search.

The log is saved to `data\setup.log`.

**macOS / Linux:** `scripts/setup.sh` is the older script. It has not been updated or tested with these changes, does not install Node.js, and copies a sample profile that must be replaced.

---

## 6. Personal Onboarding Checklist (Keep Local — Never Write Here!)

- [ ] Adjust target titles, cities and `hours_old` in `config/search.yml` (SETUP creates it).
- [ ] Add your details to `career-ops/config/profile.yml` (SETUP creates it blank; leave CTC empty to answer per application).
- [ ] Put PDF resumes in `./resume/improved/` with `QA` or `BA` in the file name, e.g. `My_QA_Resume.pdf`. Without this the resume is not attached.
- [ ] Sign in to Claude Code once (run `claude` in a terminal).
- [ ] Load the `extension` folder in `chrome://extensions` (Developer mode → Load unpacked).
- [ ] Create clean Markdown CV(s) at `./career-ops/cv.md` (and optional second track `./career-ops/cv-ba.md`).
- [ ] **Truthfulness check:** Never add unverified tools/skills (e.g., Selenium/Playwright) to a CV unless you actually have real experience/projects.
- [ ] **International / Visa note:** Visa on Arrival (VoA) for Indian citizens usually allows tourist/short visits, *not* legal work authorization. Verify work-permit sponsorship or remote-from-India status per posting.
- [ ] **Daily Telegram PDF:** Drop each day's PDF into `./data/telegram_pdfs/` (or share the channel details to automate downloading).
- [ ] **Optional Gmail Integration:** Install the official Antigravity **Gmail** plugin (`antigravity-plugins-official/plugin/gmail`) to convert drafts in `./data/email_drafts/` into Gmail drafts (still review and click **Send** yourself).

---

## 7. Daily Usage Commands

### Launch the Local Web Portal (Recommended — Everything in One UI)
Double-click `START.bat`, or:
```powershell
# Windows
.\start_portal.ps1
# Opens http://127.0.0.1:8787 automatically in your browser
```
```bash
# macOS / Linux
./start_portal.sh
```
The portal lets you run scrapes, drag-and-drop Telegram PDFs, filter/track jobs, launch browser pre-fill (never clicks Submit), draft recruiter emails (never sends), edit & re-render ATS PDFs, view `PROGRESS.md`, and check GitHub privacy status.

### Run the full search + Telegram PDF + dual-CV ranking pipeline (CLI)
```powershell
# Windows
.\scripts\run_all.ps1
# Include freehire public API too:
.\scripts\run_all.ps1 -IncludeFreehire
# Skip scraping and only re-parse Telegram PDFs + re-score:
.\scripts\run_all.ps1 -SkipScrape
```
Review ranked matches in **`./data/jobs_scored/latest_ranked.md`** (shows score, recommended CV track, recruiter email if found, and direct apply link).

### Render clean ATS PDFs from Markdown CVs
```powershell
node scripts\render_cv_pdf.mjs --in career-ops\cv.md --out resume\improved\Track1_Resume_ATS.pdf
node scripts\render_cv_pdf.mjs --in career-ops\cv-ba.md --out resume\improved\Track2_Resume_ATS.pdf
```

### Pre-fill a job application form (STRICTLY NO AUTO-SUBMIT)
```powershell
node scripts\autofill_assist.mjs --url "https://..." --resume "resume\improved\Track1_Resume_ATS.pdf"
```
Log in once if prompted (session persists in `./.browser-profile/`), open the form/Easy Apply modal, press `ENTER` in the terminal to pre-fill safe fields, review everything manually, fill CTC/custom/sensitive questions yourself, and **click Submit yourself**.

### Prepare a Greenhouse / Ashby / Lever prefill summary (never POSTs)
```powershell
node career-ops\prepare-application.mjs --url "https://..." --pdf "output\your-cv.pdf"
```

### Draft a recruiter outreach email (DRAFT ONLY — never sends)
```powershell
.\.venv\Scripts\python.exe scripts\draft_recruiter_email.py --to "hr@company.com" --company "Company" --role "QA Engineer" --track qa --url "https://..."
```

---

## 8. Build Status & Verification

| Step | Component | Status | Notes |
| --- | --- | --- | --- |
| 1 | Clone `career-ops`, `freehire`, `JobSpy` | Done | Tested commits pinned in Section 3 |
| 2 | Audit environment & install `uv 0.14.0` + Python `3.12.16` | Done | Installed in `./.venv` |
| 3 | Install `career-ops` deps + Playwright Chromium | Done | `0 vulnerabilities`, Chromium `159.0.8154.6` |
| 4 | Install `JobSpy` (editable) + `pypdf`, `pdfplumber`, `pyyaml` | Done | All imports verified |
| 5 | Live smoke test: `JobSpy` Naukri + LinkedIn (Pune) | Done | Returned 10 real live jobs (5 LinkedIn + 5 Naukri) |
| 6 | Dual-role CV review, clean Markdown CVs & 1-page ATS PDFs | Done | Local only (`career-ops/cv*.md`, `resume/improved/*.pdf`) |
| 7 | `scripts/scrape_jobs.py` | Done | Syntax-checked & import-verified |
| 8 | `scripts/parse_telegram_pdf.py` | Done | Ready; waiting on first sample daily Telegram PDF |
| 9 | `scripts/score_and_merge.py` | Done | Multi-track scorer + optional `freehire` public API |
| 10 | `scripts/draft_recruiter_email.py` | Done | Draft-only `.md` + `.eml` generator |
| 11 | `scripts/autofill_assist.mjs` | Done | Headed Playwright filler with sensitive-field blocklist |
| 12 | `scripts/render_cv_pdf.mjs` | Done | Verified generating clean 1-page A4 ATS PDFs |
| 13 | `scripts/run_all.ps1` & `scripts/run_all.sh` | Done | One-command daily pipeline runners |
| 14 | `portal/server.py` & `portal/index.html` | Done | Verified all 8 endpoints `200 OK` on `127.0.0.1:8787` |
| 15 | `.gitignore` + `scripts/setup.ps1` / `setup.sh` | Done | Privacy-safe GitHub sync + one-command friend setup |
| 16 | Multi-source live test (JobSpy 5 boards + `freehire` + `career-ops` feeds + Telegram) | Done | **2,174 unique → 1,081 ranked (`>=2.5`) → 172 top fits (`>=4.0`)** verified live! |
| 17 | Authenticated Naukri Recommended Jobs (`naukri_login_collect.mjs`) | Ready | Click **Naukri Login & Collect** in the portal to sign in once & merge |
| 18 | Ranking cleanup in `score_and_merge.py` + `filters:` in `config/search*.yml` | Done | Merges cross-board duplicates; hides non-India and senior titles (listed in `data/jobs_scored/latest_excluded.csv`). Same raw data: 2,174 → 1,788 unique → 620 ranked, 115 at `>=4.0` (replaces the counts in row 16) |
| 19 | Extension 1.1.0: forms embedded from another domain (e.g. Ceipal), city/state matching, resume auto-attach | Done | Needs all-sites permission: reload the extension in `chrome://extensions`. Tested on a live Ceipal form with dummy data, nothing submitted. Captcha, terms and Submit stay manual |
| 20 | Extension 1.1.1 + resume via `/api/resume_data` (download managers such as IDM intercept plain PDF requests) | Done | No longer puts candidate details in employer/school/reference fields; fills dial-code-only phone boxes and deeply nested labels (Zoho). Dummy-data test on live forms, nothing submitted. Sites that block automated browsers (Naukri, Indeed, Glassdoor, Foundit, Instahyre, Bayt, Workday) and login-only forms (LinkedIn) still need a manual check |
| 21 | Job Site Logins card in the portal + shared Job Browser (`scripts/job_browser.mjs`: saved logins, extension preloaded) | Done | 12 sites. Sign in by hand once; **Apply** in Jobs Explorer opens the job there. Sign-in is auto-detected for Naukri and LinkedIn, ticked by hand for the rest. Logged-in pages not yet verified |
| 22 | Portal login and **Apply** buttons open in the user's own Chrome (replaces the Job Browser for these, see row 21) | Done | Logins are ticked by hand. The job **Apply** button was removed on 2026-12-29; use **Open** or **Apply & Fill**. **Collect Naukri Jobs** works only if the Job Browser already holds a Naukri login |
| 23 | Extension 1.1.2: help text no longer swaps first/last name; Zoho mobile box; resume goes into every resume upload box. Offline fill test on 20 employer forms | Done | Nothing submitted. Reload the extension in `chrome://extensions`. Unanswered fields are listed in `data/unknown_values.md` (local only) |
| 24 | Extension 1.2.0 **Fill with Claude** (`extension/ai.js`, `background.js`, `portal/ai_fill.py`): Claude answers and checks form fields from the local profile, CV and `data/unknown_values.md` | Done | Needs the portal running and Claude Code signed in; no API key. Sends candidate details to Anthropic. Never submits; skips personal fields and checkboxes. Tested offline on a Zoho form and a dummy form |
| 25 | Extension 1.3.0 **Apply & Fill** button (no-login forms), **Posted** date filter, `scripts/daily_run.ps1` as Windows task `AI Job Search Daily` (8:45 AM), `scripts/test_all.mjs` | Done | 43/43 checks passed with `--live`. First scheduled-task run succeeded. Never submits |
| 26 | **Open in Gmail** draft with resume attached (extension 1.4.1) | Needs check | Tested on a mock compose window only, not real Gmail. Reload the extension in `chrome://extensions`. Never sends |
| 27 | One-click Windows installer: `SETUP.bat`, rewritten `scripts/setup.ps1`, `START.bat`, `README.md`, blank profile template | Done | All checks passed on a fresh copy of the project on the reference PC. Steps that install Node.js, `uv` and Claude Code have not run on a clean computer |
| 28 | Portal **Apply Today** queue (top matches, newest first; I applied / Skip / Later / Undo), "Did you submit?" question after opening a job, **Saved Questions** form for `data/unknown_values.md`, posting dates and "may be closed" (over 30 days), finished jobs hidden by default | Done | Browser-tested on a copy of the data. Restart the portal to use it. Never submits |
| 29 | Portal fixes: buttons work when a job has an apostrophe; look-alike websites can no longer read the profile | Done | Found by testing every tab |
| 30 | Extension 1.5.0 **Auto-fill** (`extension/auto.js`): application forms are filled as soon as they appear, details are fetched from the portal each time (no Sync button), "Fill the rest with Claude" button on the page. On/off switch in the popup | Done | `scripts/test_autofill.mjs` 23/23. 14 live employer forms recognised without typing anything. Login-only sites (LinkedIn, Naukri) not tested. Skips sign-in, sign-up, payment and contact forms. Never submits |
| 31 | Telegram: public channels now read the full 3 days (stopped after 5 short pages before); more Indian cities recognised (e.g. Ajmer was hidden as "outside India") | Done | Checked on live data |
| 32 | **Collect Telegram Groups** (`scripts/telegram_group_collect.mjs`): user logs in to Telegram Web in the Job Browser, then posts and PDFs of the `telegram_groups` in `config/search.yml` are read and ranked | Done | Run on a signed-in account 2026-12-29: group opens and PDFs save. `qaidea` had no job posts then (a picture and interview-question PDFs, which are skipped). Pictures are not read. Read-only, never private chats, skips protected messages |
| 33 | Dashboard cards open their lists; email panel lists jobs with a recruiter address, drafts are editable, **Send now** (Gmail app password, `portal/mailer.py`) or Gmail; the email card counts only sent applications | Done | Tested with a fake mail server; a real send not yet tried. Sends only on the user's click and confirm |
| 34 | Extension 1.6.0: pressing Send in the Gmail window opened from the portal counts the email by itself; otherwise the portal asks "Did you send the email?" | Needs check | Tested on a stand-in Gmail page. Needs English Gmail and an extension reload. Never presses Send |
| 35 | Extension 1.7.0: answers from "Fill with Claude" are saved in `data/claude_answers.json` and normal pre-fill reuses them for the same question | Needs check | Tested on a dummy form. One-off answers (why this job, visa, names, dates, long text) are not saved |
| 36 | Jobs Explorer: "My roles" list saved in `config/search.yml`; search matches words in any order, comma means "or"; finished jobs have no action buttons and dashboard cards leave them out | Needs check | Naukri's logged-in collector still uses its own fixed searches |
| 37 | PDF job lists ("Company: / Job Title:" blocks) are read one job each; the same company, role and city in a later PDF stays one entry and keeps its status | Needs check | Tested with two real lists. Public Telegram channels do not give out PDFs: drop them on the Telegram PDFs page |
| 38 | Open and Apply & Fill move the job to Applied at once, with Undo, instead of asking "Did you submit?" | Needs check | "All Statuses" filter removed, so applied jobs show only under Applied |
| 39 | A browser reload keeps the tab, job filters and scroll position | Done | |
| 40 | Email drafts use your own wording from `data/email_templates/qa.txt` or `ba.txt`, if present | Done | Without the file, the built-in text is used |
| 41 | README: step-by-step setup for a first-time user, and what needs Claude | Done | |
| 42 | Portal: Jobs Explorer second in the menu, "Applied Today" list replaces the Apply Today queue, resume upload with a reminder, PROGRESS.md and GitHub Sync pages and in-portal email sending removed | Done | The user sends email from Gmail |

---

## 9. Safe GitHub Sync (Push Code Without Personal Data)

```powershell
git init
git add -A             # .gitignore keeps personal files out
git status   # Confirm NO resume/, data/, profile.yml, search.yml, or .browser-profile/ is staged!
git commit -m "Add local AI job search portal and scripts"
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```
When your friend gets your repo, they double-click `SETUP.bat`, add **their own** CV/profile, then double-click `START.bat`. Commit and push first, or they get the older version.

---

## 10. Session Log

### 2026-12-28
- Audited local tools and cloned `career-ops` (`ecee65706`), `freehire` (`189f83b98`), and `JobSpy` (`7a0daee`).
- Confirmed Naukri code/guidance exists in all three repos: `JobSpy/jobspy/naukri/` (live Python scraper), `freehire/internal/ingest/sources/naukri.go` + `providers/naukri.md` (residential-IP & API notes), and `career-ops/modes/in/apply.md` + `modes/hi/naukri.md` (India/Naukri form & evaluation rules).
- Installed `uv 0.14.0`, created `.venv` with Python `3.12.16`, installed `python-jobspy 1.5.0`, `pypdf`, `pdfplumber`, `pyyaml`.
- Installed `career-ops` npm deps + Playwright Chromium (`0 vulnerabilities`).
- Verified **live Naukri + LinkedIn scraping** works locally (returned 5 LinkedIn + 5 Naukri live Pune jobs).
- Reviewed candidate's two local resumes, built clean local-only `cv.md` (QA) and `cv-ba.md` (BA) + `config/profile.yml`, and exported clean **1-page ATS PDFs** (zero fabricated skills; flagged unverified skill/title/date gaps for confirmation).
- Built all portable, zero-PII glue scripts in `./scripts/` (`scrape_jobs.py`, `parse_telegram_pdf.py`, `score_and_merge.py`, `draft_recruiter_email.py`, `render_cv_pdf.mjs`, `autofill_assist.mjs`, `run_all.ps1`, `run_all.sh`) + `config/search.example.yml`.
- Kept `PROGRESS.md` **100% free of personal data** so it remains safe to share with a friend.

### 2026-12-29
- A friend's setup failed: the old script did not install Node.js or detect failed installs, and this file described cloning and recreating code. Replaced with `SETUP.bat` and updated Sections 0, 2, 3, 5 and 9.
- Changed the Gmail attachment to press Gmail's attach button, after it reported "NOT attached".
