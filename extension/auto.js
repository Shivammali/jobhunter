// auto.js — Watches pages for a job application form and asks background.js to fill it.
// Only decides WHEN to fill. NEVER clicks anything. Skips sign-in, sign-up, payment, contact and search forms.
(() => {
  const { getLabels, resumeBoxes, isVisible, seen } = window.__aijs;
  const ID_RES = [/name/i, /e-?mail/i, /phone|mobile|contact\s*(no|number)/i];
  const JOB_RE = /notice\s*period|\bctc\b|(current|expected|desired)\s*salary|years?.*experience|experience.*years?|cover\s*letter|relocat|sponsorship|authori[sz]ed\s*to\s*work/i;
  const PAY_RE = /card\s*number|\bcvv\b|\bcvc\b/i;
  // Sites that only host application forms: fewer clues are needed there.
  const FORM_HOST_RE = /(^|\.)(zohorecruit\.(com|in)|keka\.com|greythr\.com|freshteam\.com|greenhouse\.io|lever\.co|ashbyhq\.com|dover\.com|bamboohr\.com|smartrecruiters\.com|myworkdayjobs\.com)$/i;
  const SKIP = ['hidden', 'submit', 'button', 'reset', 'file', 'checkbox', 'radio', 'search'];

  const boxes = (root) => [...root.querySelectorAll('input, textarea, select')]
    .filter((el) => !SKIP.includes(el.type) && isVisible(el) && !el.closest('header, nav, footer, [role=search]'));

  function isApplication(root) {
    const els = boxes(root);
    if (!els.length || els.some((el) => el.type === 'password')) return false;
    const labels = els.map((el) => getLabels(el).join(' '));
    if (labels.some((l) => PAY_RE.test(l))) return false;
    const ids = ID_RES.filter((re) => labels.some((l) => re.test(l))).length;
    const job = labels.filter((l) => JOB_RE.test(l)).length + resumeBoxes(root).length;
    const title = root.matches('[role=dialog]') ? root.querySelector('h1, h2, h3')?.textContent || '' : '';
    if (FORM_HOST_RE.test(location.hostname) || /^\s*apply (to|for)\b/i.test(title)) return ids >= 1 && ids + job >= 2;
    return ids >= 2 && job >= 1;
  }

  // Smallest matching form or dialog; the whole page only when the site uses neither.
  function findForm() {
    const groups = [...document.querySelectorAll('form, [role=dialog]')].reverse();
    return groups.find(isApplication) || (isApplication(document.body) ? document.body : null);
  }

  let timer = null;
  const later = (ms = 1000) => { clearTimeout(timer); timer = setTimeout(scan, ms); };

  async function scan() {
    try {
      if (document.hidden || !document.body) return;
      if (location.protocol !== 'https:' && location.hostname !== '127.0.0.1') return;
      if (window !== top && (innerWidth < 300 || innerHeight < 200)) return; // tiny embedded frames
      // Keep the form once found, so later steps of the same form are filled too.
      const root = window.__aijs.root?.isConnected ? window.__aijs.root : findForm();
      if (!root) return;
      const fresh = boxes(root).some((el) => !seen.has(el)) || resumeBoxes(root).some((el) => !seen.has(el));
      if (!fresh) return;
      if ((await chrome.storage.local.get('autoFill')).autoFill === false) return;
      window.__aijs.root = root;
      const reply = await chrome.runtime.sendMessage({ type: 'autoFill' });
      if (reply?.retry) later(5000);
    } catch {
      watcher.disconnect(); // the extension was reloaded; this copy is out of date
    }
  }

  const watcher = new MutationObserver(() => later());
  watcher.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('click', () => later(), true); // pop-ups that were only hidden
  document.addEventListener('visibilitychange', () => later());
  later();
})();
