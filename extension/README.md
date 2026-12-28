# AI Job Search — Local Autofill Extension (Chrome / Edge / Brave)

Works on **ANY job application URL** (LinkedIn Easy Apply, Naukri, Indeed, Greenhouse, Lever, Ashby, Workday, Keka, Google Forms, company sites — even after redirects!) without opening any CMD window.

## Install in 30 seconds (no build step!)
1. Open **`chrome://extensions`** (or `edge://extensions` / `brave://extensions`).
2. Turn ON **Developer mode** (top right).
3. Click **Load unpacked** → select this **`extension`** folder.
4. Pin **AI Job Search Autofill** to your toolbar.

## How to use
1. Click **Sync** while your local portal (`http://127.0.0.1:8787`) is running — pulls your data from `career-ops/config/profile.yml` and your **Manual QA** / **Business Analyst** summaries. (Cached locally so it still works even when the portal is closed!)
2. Open any application form in your **normal logged-in browser**.
3. Choose **Manual QA** or **Business Analyst** → click **Pre-fill This Page**.
   On sites where the form appears only after **Apply / Easy Apply**, click that first.
4. Review every filled field and the attached resume (attached automatically when the portal is running), answer any remaining questions (you can save recurring ones under **Saved Q&A** to reuse forever!), and **click Submit yourself**.

## Permissions
The extension asks to access all sites, because many career pages embed the application form from another domain (e.g. Ceipal). It only runs when you click **Pre-fill This Page**.

## Safety guarantees
- **NEVER** clicks Submit / Apply / Send application.
- **NEVER** fills Aadhaar, PAN, passport, bank/IFSC, UAN, DOB, gender, marital status, caste/category, religion, disability, or bond checkboxes.
- **Zero personal data** inside this folder — safe to commit and push to GitHub!
