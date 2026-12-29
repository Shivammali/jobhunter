// content.js — Fills a form when asked by the popup, the portal or auto.js.
// STRICT SAFETY:
//   - NEVER clicks Submit / Apply / Send application buttons.
//   - NEVER fills Aadhaar, PAN, passport, bank, IFSC, UAN, DOB, gender, marital status,
//     caste/category, religion, disability, or bond/service-agreement checkboxes.
//   - NEVER overwrites non-empty fields.

(() => {
  // Boxes already handled. Automatic filling never returns to them, so a box you clear stays empty.
  const seen = window.__aijs?.seen || new WeakSet();

  const SENSITIVE_RE = /(aadhaar|aadhar|\bpan\b|passport|bank|account\s*no|ifsc|\buan\b|date\s*of\s*birth|\bdob\b|gender|marital|caste|category|religion|disability|bond|service\s*agreement|captcha|\botp\b|verification\s*code)/i;

  // Boxes asking about somebody else (employer, school, referee) must not get the candidate's details.
  const OTHER_NAME_RE = /(company|employer|organi[sz]ation|school|college|university|institut|user\s*name)/i;
  const OTHER_PERSON_RE = /(reference|referee|referr|supervisor|manager|emergency|father|mother|spouse|guardian)/i;
  // Rows of a repeating list, e.g. "job_history.0.phone" or "experience[1][name]".
  const REPEAT_ROW_RE = /[.\[_]\d{1,2}[.\]_]+\[?(name|phone|email|address|city|state|title)\]?$/i;
  const IDENTITY_KEYS = ['First Name', 'Middle Name', 'Last Name', 'Full Name', 'Email', 'Phone', 'Address', 'City', 'State', 'Postal Code', 'Location'];
  const NAME_KEYS = ['First Name', 'Middle Name', 'Last Name', 'Full Name'];

  function belongsToOther(el, labels, key) {
    if (!IDENTITY_KEYS.includes(key)) return false;
    const all = labels.join(' ');
    if (OTHER_PERSON_RE.test(all) || REPEAT_ROW_RE.test(el.getAttribute('name') || '')) return true;
    return NAME_KEYS.includes(key) && OTHER_NAME_RE.test(all);
  }

  // A phone box holding only the dial code ("+91") is still empty.
  function dialCodeOnly(el) {
    return el.type === 'tel' && /^\+\d{1,3}$/.test(el.value.trim());
  }

  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA'
      ? HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT'
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) {
      desc.set.call(el, value);
    } else {
      el.value = value;
    }
    el.dataset.aijs = '1'; // lets "Fill with Claude" correct this value
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function clean(text) {
    return String(text || '').replace(/[*:]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // Candidate labels for a field, most trustworthy first.
  function getLabels(el) {
    const parts = [];
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) parts.push(lbl.textContent);
      } catch {}
    }
    const wrap = el.closest('label');
    if (wrap) parts.push(wrap.textContent);
    parts.push(el.getAttribute('aria-label'));
    parts.push(el.getAttribute('placeholder'));
    // Text beside the field: only from a container that holds this field alone.
    let p = el.parentElement;
    for (let i = 0; i < 8 && p; i++) {
      // Hidden helper inputs (e.g. a dial-code search box) do not count.
      const others = [...p.querySelectorAll('input:not([type=hidden]), textarea, select')].filter((x) => x !== el && x.getClientRects().length);
      if (others.length) break;
      const lbl = p.querySelector('label, .label, [class*="label"]');
      if (lbl && !lbl.contains(el)) { parts.push(lbl.textContent); break; }
      p = p.parentElement;
    }
    // "standard_fields.mobile_number" -> "mobile number"
    for (const raw of [el.getAttribute('name'), el.id]) {
      parts.push(String(raw || '').split('.').pop().replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '));
    }
    return [...new Set(parts.map(clean).filter((x) => x && x !== 'undefined' && x.length < 200))];
  }

  // The question above a set of radio buttons (same reading as ai.js).
  function groupQuestion(el) {
    for (let p = el.parentElement, i = 0; i < 14 && p; i++, p = p.parentElement) {
      if ([...p.querySelectorAll('input, textarea, select')].some((x) => x.name !== el.name && x.getClientRects().length)) break;
      const head = p.querySelector('legend, label:not(:has(input)), [class*="label"]:not(label), [class*="question"]');
      if (head && !head.contains(el) && head.textContent.trim()) return head.textContent.replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  function hasChoice(select) {
    const o = select.options[select.selectedIndex];
    return Boolean(o && o.value && o.value !== '0' && !/^\W*(select|choose|$)/i.test(o.text.trim()));
  }

  // Empty upload boxes that ask for a resume.
  function resumeBoxes(root) {
    return [...root.querySelectorAll('input[type="file"]')].filter((el) => {
      if (el.disabled || el.files.length) return false;
      // Skip boxes belonging to a closed popup or hidden form
      if (!el.parentElement || !el.parentElement.getClientRects().length) return false;
      if (window.getComputedStyle(el.parentElement).visibility === 'hidden') return false;
      let box = el.parentElement;
      for (let i = 0; i < 2 && box && !/resume|\bcv\b/i.test(box.textContent); i++) box = box.parentElement;
      const near = box && box.querySelectorAll('input[type="file"]').length === 1 ? box.textContent.slice(0, 200) : '';
      const hint = `${getLabels(el).join(' ')} ${near}`;
      return /resume|\bcv\b|curriculum/i.test(hint) && !/cover\s*letter|photo/i.test(hint);
    });
  }

  function attachResume(resume, root, skip) {
    if (!resume) return [];
    const done = [];
    for (const el of resumeBoxes(root)) {
      if (skip.has(el)) continue;
      seen.add(el);
      const bytes = Uint8Array.from(atob(resume.b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], resume.name, { type: 'application/pdf' }));
      el.files = dt.files;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      // Keep going: some forms have an autofill upload box as well as the real Resume box.
      done.push(`Resume (${resume.name})`);
    }
    return done;
  }

  function isVisible(el) {
    if (el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function fillPass(payload, root, skip) {
    const f = payload.fields || {};
    const extraQa = payload.extra_qa || [];
    const summary = (payload.summaries || {})[payload.track || 'qa'] || '';

    const rules = [
      { re: /first\s*name|given\s*name|fname/i, val: f.first_name, key: 'First Name' },
      { re: /last\s*name|surname|family\s*name|lname/i, val: f.last_name, key: 'Last Name' },
      { re: /full\s*name|your\s*name|candidate\s*name|^name$/i, val: f.full_name, key: 'Full Name' },
      { re: /e-?mail/i, val: f.email, key: 'Email' },
      { re: /phone|mobile|contact\s*(?:no|number)|whatsapp|telephone/i, val: f.phone, key: 'Phone' },
      { re: /middle\s*name/i, val: f.middle_name, key: 'Middle Name' },
      { re: /^(current |permanent )?(street )?address( line 1)?$/i, val: f.address, key: 'Address' },
      { re: /^(current )?state$|state\s*\/\s*province/i, val: f.state, key: 'State' },
      { re: /(zip|postal|post|pin)\s*code/i, val: f.postal_code, key: 'Postal Code' },
      { re: /^(current )?(job title|designation)$/i, val: f.job_title, key: 'Job Title' },
      { re: /linkedin/i, val: f.linkedin, key: 'LinkedIn' },
      { re: /github/i, val: f.github, key: 'GitHub' },
      { re: /portfolio|website|personal\s*url/i, val: f.portfolio, key: 'Portfolio' },
      { re: /preferred\s*(?:city|cities|location)/i, val: f.preferred_cities || f.city, key: 'Preferred Location' },
      { re: /^(current )?(city|town)$|current\s*city/i, val: f.city || f.location, key: 'City' },
      { re: /current\s*location|where\s*are\s*you\s*located|^location$/i, val: f.location || f.city, key: 'Location' },
      { re: /^country$/i, val: f.country || 'India', key: 'Country' },
      { re: /notice\s*period.*day|days.*notice/i, val: f.notice_period_days, key: 'Notice Days' },
      { re: /notice\s*period|when\s*can\s*you\s*join|joining\s*time|availability/i, val: f.notice_period, key: 'Notice Period' },
      { re: /total.*experience|years?.*experience|relevant.*experience|^experience\s*\(?\s*(in\s*)?years?\b|\byoe\b/i, val: f.years_of_experience, key: 'Experience' },
      { re: /relocat/i, val: f.relocation, key: 'Relocation' },
      { re: /sponsorship|require\s*visa/i, val: f.needs_sponsorship, key: 'Sponsorship' },
      { re: /authorized\s*to\s*work|legally\s*authorized/i, val: f.authorized_in ? 'Yes' : '', key: 'Work Auth' },
      { re: /current\s*ctc|present\s*ctc|current\s*salary/i, val: f.current_ctc, key: 'Current CTC' },
      { re: /expected\s*ctc|desired\s*salary|expected\s*salary/i, val: f.expected_ctc, key: 'Expected CTC' },
      { re: /summary|about\s*yourself|introduce\s*yourself|cover\s*letter|tell\s*us\s*about/i, val: summary, key: 'Summary' },
    ].filter((r) => r.val && String(r.val).trim());

    // Add user-saved custom Q&A pairs FIRST so they override defaults cleanly
    const customRules = extraQa
      .filter((q) => q.match && q.answer)
      .map((q) => ({
        re: new RegExp(q.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
        val: String(q.answer),
        key: `Q&A: ${q.match}`,
      }));

    // Answers Claude gave before: used only when the question is exactly the same.
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const saved = new Map(Object.entries(payload.claude_answers || {}).map(([q, a]) => [norm(q), String(a)]));
    const savedRule = (text) => {
      const val = saved.get(norm(text));
      return val && { val, key: `Saved: ${text.slice(0, 40)}`, exact: true };
    };

    const filled = [];
    const skippedSensitive = [];
    const unmatched = [];

    const els = root.querySelectorAll('input, textarea, select');
    for (const el of els) {
      if (skip.has(el) || !isVisible(el)) continue;
      // Automatic filling leaves alone the site's own search boxes.
      if (payload.auto && (el.type === 'search' || el.closest('header, nav, footer, [role=search]'))) continue;
      seen.add(el);
      const type = (el.getAttribute('type') || el.tagName).toLowerCase();
      if (type === 'radio' && saved.size) {
        const group = [...root.querySelectorAll('input[type=radio]')].filter((r) => r.name === el.name && r.form === el.form);
        const text = groupQuestion(el);
        const val = saved.get(norm(text));
        if (val && !SENSITIVE_RE.test(text) && !group.some((r) => r.checked)) {
          const pick = group.find((r) => norm(r.labels?.[0]?.textContent || r.value) === norm(val));
          if (pick) { pick.click(); filled.push(`Saved: ${text.slice(0, 40)}`); }
        }
      }
      if (['hidden', 'submit', 'button', 'reset', 'password', 'file', 'checkbox', 'radio'].includes(type)) continue;

      const labels = getLabels(el);
      if (!labels.length) continue;
      const label = labels[0];

      // Never overwrite something already typed or chosen
      if (el.tagName === 'SELECT' ? hasChoice(el) : el.value && el.value.trim().length > 0 && !dialCodeOnly(el)) continue;

      if (SENSITIVE_RE.test(labels.join(' '))) {
        skippedSensitive.push(label.slice(0, 50));
        continue;
      }

      let matchedRule = null;
      for (const text of labels) {
        // Saved answers win; otherwise the rule whose words appear earliest, so help
        // text such as "Last Name (not your first name)" cannot take over.
        matchedRule = customRules.find((r) => r.re.test(text))
          || savedRule(text)
          || rules.filter((r) => r.re.test(text)).sort((a, b) => text.search(a.re) - text.search(b.re))[0];
        if (matchedRule) break;
      }

      if (matchedRule && belongsToOther(el, labels, matchedRule.key)) continue;

      if (!matchedRule) {
        if (el.required || el.getAttribute('aria-required') === 'true') {
          unmatched.push(label.slice(0, 55));
        }
        continue;
      }

      if (el.tagName === 'SELECT') {
        const want = String(matchedRule.val).toLowerCase().trim();
        const opts = Array.from(el.options);
        const pick = opts.find((o) => o.text.toLowerCase().trim() === want || o.value.toLowerCase().trim() === want)
          || !matchedRule.exact && opts.find((o) => o.text.toLowerCase().includes(want) || (want.length >= 2 && want.includes(o.text.toLowerCase().trim()) && o.text.trim().length > 0));
        if (pick) {
          setNativeValue(el, pick.value);
          filled.push(`${matchedRule.key} (${pick.text.trim().slice(0, 28)})`);
        } else {
          unmatched.push(label.slice(0, 55));
        }
      } else {
        let value = String(matchedRule.val);
        if (dialCodeOnly(el) && !value.trim().startsWith('+')) value = `${el.value.trim()} ${value}`;
        setNativeValue(el, value);
        filled.push(matchedRule.key);
      }
    }

    return {
      fields: els.length,
      filled: [...new Set(filled)],
      skippedSensitive: [...new Set(skippedSensitive)].slice(0, 8),
      unmatched: [...new Set(unmatched)].slice(0, 8),
      url: location.href,
    };
  }

  // Two passes: some lists (State) only load after another (Country) is chosen.
  window.__aiJobSearchFill = async (payload) => {
    const root = (payload.auto && window.__aijs.root) || document;
    const skip = new Set(payload.auto ? [...root.querySelectorAll('input, textarea, select')].filter((el) => seen.has(el)) : []);
    const first = fillPass(payload, root, skip);
    const resume = attachResume(payload.resume, root, skip);
    if (payload.auto) resumeBoxes(root).forEach((el) => seen.add(el)); // no resume available: do not keep asking
    if (!first.filled.length && !resume.length) return { ...first, resume };
    await new Promise((done) => setTimeout(done, 2000));
    const second = fillPass(payload, root, skip);
    const filled = [...new Set([...first.filled, ...second.filled, ...resume])];
    return { ...second, filled, resume };
  };
  window.__aijs = { ...window.__aijs, seen, getLabels, resumeBoxes, isVisible };
})();
