# AI Job Search

A local job search and form pre-filling system. It never clicks Submit or Send; you do.

## Setup (Windows 10/11)

1. Get the whole folder: `git clone https://github.com/Shivammali/jobhunter.git`, or on GitHub choose **Code > Download ZIP** and extract it.
2. Double-click **SETUP.bat**. It installs what is missing and then checks each part. Say Yes if Windows asks for permission.
3. Every line should say **PASS**. If one says FAIL, run SETUP.bat again. If it still fails, send `data\setup.log` to whoever shared this with you.
4. Do the "Only you can do these" list that SETUP prints (your details, resumes, Claude sign-in, browser extension).
5. Double-click **START.bat**. The portal opens at http://127.0.0.1:8787.

To check again later without installing anything: `SETUP.bat -CheckOnly`

**Using an AI agent to help?** Tell it to run `SETUP.bat` and fix what fails. All code is already in this folder, so it should not clone other repositories or recreate scripts.

Claude Code needs your own Claude account. Without it, basic pre-fill still works.
