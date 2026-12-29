# AI Job Search

Local job search portal (`portal/`), Chrome extension that fills application forms (`extension/`) and job collection scripts (`scripts/`). Runs on the user's own Windows computer. The user may not be technical: use plain words and do the steps for them where you can.

## Rules that always apply

- Never submit an application or send an email yourself, and never write code that does it on its own. The user clicks Submit and Send. The portal's **Send now** button sends one email only after the user presses it and confirms; keep it that way.
- Never solve or bypass a captcha.
- Never fill or guess Aadhaar, PAN, passport, bank, UAN, date of birth, gender, marital status, caste, religion, disability, or bond/terms checkboxes.
- Never invent CV facts, skills, dates, salaries or answers. Ask the user, or leave the value blank.
- Personal files stay on this computer and out of git: `resume/`, `data/`, `.browser-profile/`, `config/search.yml`, `career-ops/config/profile.yml`, `career-ops/cv.md`, `career-ops/cv-ba.md`. Check `git status` before any commit. Commit or push only when asked.

## When the user asks to set this up or run it

All code is already here. Do not clone career-ops, freehire or JobSpy, and do not recreate scripts.

1. **Install.** In PowerShell, from this folder (takes minutes on a new computer; use a 10 minute timeout):
   `cmd /c ".\SETUP.bat -NoPrompt < NUL"`
   Tell the user first that it installs missing tools (Node.js, uv, Python, Claude Code, Git) and that Windows may ask for permission. It is safe to run again.
2. **Fix every `FAIL`** and run it again until all checks say `PASS`. The log is `data\setup.log`. To check without installing: `cmd /c ".\SETUP.bat -CheckOnly < NUL"`. If a tool was just installed but is not found, open a new terminal.
3. **Collect the user's own details.** Ask for their resume PDF(s), target job titles, cities and notice period. Never reuse another person's data. Then:
   - Fill in `career-ops/config/profile.yml`. Leave salary blank unless they give it.
   - Copy the PDFs into `resume/improved/` with `QA` or `BA` in the name, e.g. `My_QA_Resume.pdf`. The resume is not attached without this.
   - Write `career-ops/cv.md` (QA) and/or `career-ops/cv-ba.md` (Business Analyst) from the resume text, facts only.
   - Set titles, keywords and cities in `config/search.yml`. If it came from an older copy, check it has `telegram_channels: [manojsang]` and `telegram_groups: [qaidea]` (see `config/search.example.yml`).
4. **Start the portal** as a background process, because it keeps running: `.\start_portal.ps1`. It opens http://127.0.0.1:8787. The user can double-click `START.bat` instead.
5. **Ask the user to do what you cannot:** sign in to Claude Code (run `claude` once), load the `extension` folder in `chrome://extensions` (Developer mode, Load unpacked), and sign in to the job sites in Chrome.
6. **First search:** Dashboard > Run Full Daily Pipeline. Then use Apply Today and Saved Questions.
7. **Telegram groups (optional):** the portal shows **Sign in to Telegram**. That is all the user has to do: collecting starts by itself, then runs with the daily pipeline. They log in with their own account; never ask for the code or password. Tell them the login is saved in `.browser-profile/`, which must never be shared, and to check that the group allows automated reading.

Only two tracks exist, `qa` and `ba`. They are built into the portal, the extension and the scripts, so another kind of job needs code changes. Say so before starting.

`scripts/setup.sh` (macOS/Linux) is older and untested.

## Tell the user about Auto-fill

It is on by default. Any page that looks like a job application gets their name, email, phone and resume without a click. The switch is at the top of the extension popup.

## Changing the code

- `portal/server.py` changes need a portal restart; `portal/index.html` needs a page refresh; `extension/` needs a reload in `chrome://extensions` and a higher `version` in `manifest.json`.
- Tests need the portal running, a filled profile and both resumes. They use dummy pages and submit nothing.
  - `node scripts/test_autofill.mjs`
  - `node scripts/test_all.mjs` also needs collected jobs and a Claude sign-in. Some expected answers (degree, employment) match the original user, so those checks can fail for someone else.
- Record finished work in Section 8 of `PROGRESS.md`, without personal data.
- `career-ops/`, `freehire/` and `JobSpy/` are included projects with their own instructions. Avoid editing them.
