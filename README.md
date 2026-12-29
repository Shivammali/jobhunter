# AI Job Search

This program runs on your own computer. It finds jobs, shows them in a list, fills in application forms and writes emails.

**It never presses Submit or Send by itself. You do that.**

It is made for two kinds of jobs: **QA (software testing)** and **BA (Business Analyst)**.

---

## What needs Claude, and what does not

Claude is an AI made by Anthropic. **Only one button needs it.**

| Needs Claude | Works without Claude |
|---|---|
| **Fill with Claude** (also called **Fill the rest with Claude**): answers form questions the normal filling cannot | The portal and dashboard |
| | Finding, scoring and filtering jobs |
| | Reading job lists from PDF files and removing repeats |
| | Normal form filling and resume upload |
| | Reusing answers Claude gave earlier |
| | Writing email drafts |
| | Making resume PDFs |

- You still need **internet** to find jobs and to use Gmail.
- When you press **Fill with Claude**, your details, your CV text, your saved answers and the form's questions are sent to Claude.
- Claude needs your own **paid** Claude account. No account? Skip that step. Everything else still works.

---

## Before you start: what you need

- [ ] A computer with **Windows 10 or 11**
- [ ] **Internet**
- [ ] **Google Chrome** ([google.com/chrome](https://www.google.com/chrome/))
- [ ] Your resume as a **PDF** file
- [ ] A **Gmail** account (for emails)
- [ ] A **Claude** account (optional, for one button)
- [ ] A **Telegram** account (optional, for job groups)

You do **not** need to install Node.js, Python or Git yourself. Step 2 does that.

---

## Set up: follow the steps in order

### Step 1. Get the program

1. Open [github.com/Shivammali/jobhunter](https://github.com/Shivammali/jobhunter).
2. Click the green **Code** button.
3. Click **Download ZIP**.
4. Open your **Downloads** folder.
5. Right-click the ZIP file and click **Extract All**, then **Extract**.
6. Move the new folder to your **Desktop**.

### Step 2. Install everything

1. Open the folder.
2. Double-click **SETUP.bat** (it may show as just **SETUP**).
3. If a blue box says "Windows protected your PC", click **More info**, then **Run anyway**.
4. Each time Windows asks "Do you want to allow this?", click **Yes**.
5. Wait. It can take many minutes. Do not close the black window.
6. At the end, every line should say **PASS**.
7. If it asks **Search for jobs automatically every day at 8:45 AM?**, type `y` or `n` and press **Enter**.
8. Press any key to close the window.

**A line says FAIL?** Double-click **SETUP.bat** again. Still FAIL? Send the file `data\setup.log` to the person who gave you this program.

**It says winget is missing?** Open the **Microsoft Store**, install **App Installer**, then do Step 2 again.

### Step 3. Write your details

1. Open the folder **career-ops**, then the folder **config**.
2. Right-click **profile.yml**, click **Open with**, choose **Notepad**.
3. Type your details **between the quote marks**. Example:

   ```yaml
   full_name: "Asha Sharma"
   email: "asha@example.com"
   phone: "+91-9000000000"
   location: "Pune, Maharashtra, India"
   years_of_experience: "3"
   notice_period: "Immediate"
   ```

4. Do not change the words before the `:`. Do not remove the spaces at the start of lines.
5. Not sure about something? Leave it as `""`.
6. Press **Ctrl + S** to save. Close Notepad.

### Step 4. Add your resume

Do this after Step 8, when the program is open.

1. Click **Resumes & CVs**.
2. Click **Add resume** or **Add Business Analyst resume**.
3. Choose your PDF file.

### Step 5. Write your CV as text

Claude and the email tools read this. Use only true facts.

1. Open **Notepad**.
2. Paste the words from your resume.
3. Click **File**, then **Save as**.
4. Go into the folder **career-ops**.
5. In **Save as type**, choose **All files**.
6. For a testing CV, name it `cv.md`. For a Business Analyst CV, name it `cv-ba.md`.
7. Click **Save**.

### Step 6. Choose your jobs and cities

1. Open the folder **config**.
2. Open **search.yml** with Notepad.
3. Under **locations**, write your cities, one on each line, like the ones already there.
4. Save and close.

You can add job titles later on the screen, in **Jobs Explorer > My roles**.

### Step 7. Write your own email (optional)

1. Open the folder **data**, then **email_templates**.
2. Open **qa.txt** with Notepad.
3. **This file has another person's email in it. Replace all of it with your own words**, or delete the file to use the built-in text.
4. Where the job title should appear, write `{role}`.
5. Where the company name should appear, write `{company}`.
6. Save. For Business Analyst jobs, make a file named `ba.txt` the same way.

### Step 8. Start the program

1. Go back to the main folder.
2. Double-click **START.bat**.
3. A black window opens. **Leave it open.** Closing it stops the program.
4. Your browser shows the program. If it does not, open Chrome and go to http://127.0.0.1:8787

### Step 9. Add the Chrome extension

This is the part that fills forms.

1. Open **Chrome**.
2. In the address bar, type `chrome://extensions` and press **Enter**.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** (top left).
5. Choose the folder **extension** inside your program folder. Click **Select Folder**.
6. Click the puzzle icon at the top of Chrome, then the pin next to the extension.

**Auto-fill is on.** A page that looks like a job application gets your name, email, phone and resume without a click. To turn it off, click the extension and switch it off at the top.

### Step 10. Sign in to Claude (optional)

1. Click the **Windows** button, type `PowerShell`, press **Enter**.
2. Type `claude` and press **Enter**.
3. Follow the screen and sign in.
4. Close the window.

### Step 11. Sign in to job websites

Open Chrome and sign in to the job sites you use, such as Naukri or LinkedIn.

### Step 12. Sign in to Telegram (optional)

1. In the program, click **Sign in to Telegram**.
2. Log in with your own account.

Never share your login code with anyone. Never share the folder `.browser-profile`. Check that your group allows automated reading.

---

## Using it every day

1. Double-click **START.bat**.
2. On **Dashboard**, click **Run Full Daily Pipeline**. Wait until it finishes.
3. Open **Jobs Explorer**. **Applied Today** shows what you applied to.
4. Click **Open** or **Apply & Fill** on a job. The job moves to **Applied**.
5. Check every box in the form. Fill what is empty. Press **Submit** yourself.
6. Did not submit? Come back and click **Not applied, undo**.
7. For email jobs, click **Draft Email**, read it, and press **Send** yourself.

**Got a job list PDF?** Open **Telegram PDFs**, drop the file there, click **Parse New PDFs Now**, then on the Dashboard click **Re-Score & Merge**.

---

## If something goes wrong

| What you see | What to do |
|---|---|
| The page does not open | Double-click **START.bat** again and leave the black window open |
| "An old copy of the portal is still running" | Restart the computer, then double-click **START.bat** |
| The resume is not attached | Do Step 4 again |
| Forms are not filled | Do Step 9 again, then reload the page |
| Fill with Claude gives an error | Do Step 10 again |
| You want to check the installation | Double-click **SETUP.bat** again. It is safe |

---

## Getting a newer version

1. Download the ZIP again (Step 1) into a **new** folder.
2. Copy these from the old folder to the same places in the new one: `resume`, `data`, `.browser-profile`, `config\search.yml`, `career-ops\config\profile.yml`, `career-ops\cv.md`, `career-ops\cv-ba.md`.
3. Run **SETUP.bat**, then **START.bat**.
4. In `chrome://extensions`, remove the old extension and add the new one (Step 9).

---

## Using Claude Code or another AI to set it up

Open this folder in it and say **"set this up"**. It reads `CLAUDE.md` for the steps.
