// ai.js — Lists the page's fields for Claude and types its answers in.
// NEVER clicks Submit / Apply / Send. Never touches checkboxes, passwords or file boxes.
(() => {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const SEL = 'input, textarea, select';

  // Text of the nearest container that belongs to this field (or radio group) alone.
  function question(el) {
    const own = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (own && el.type !== 'radio') return clean(own.textContent);
    for (let p = el.parentElement, i = 0; i < 14 && p; i++, p = p.parentElement) {
      const others = [...p.querySelectorAll(SEL)].filter((x) => x !== el && visible(x) && !(el.type === 'radio' && x.name === el.name));
      if (others.length) break;
      const head = p.querySelector('legend, label:not(:has(input)), [class*="label"]:not(label), [class*="question"]');
      if (head && !head.contains(el) && clean(head.textContent)) return clean(head.textContent);
    }
    return clean(el.getAttribute('aria-label') || el.placeholder || el.name || el.id);
  }

  window.__aiCollect = (frame) => {
    const fields = [];
    const radios = new Set();
    let n = 0;
    for (const el of document.querySelectorAll(SEL)) {
      const type = (el.getAttribute('type') || el.tagName).toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'password', 'file', 'checkbox', 'search'].includes(type)) continue;
      if (el.disabled || el.readOnly || !visible(el)) continue;
      const id = `${frame}:${n++}`;
      let value = el.value.trim();
      let options;
      if (type === 'radio') {
        if (radios.has(el.name)) continue;
        radios.add(el.name);
        const group = [...document.getElementsByName(el.name)];
        options = group.map((r) => clean(r.labels?.[0]?.textContent) || r.value);
        const on = group.findIndex((r) => r.checked);
        value = on < 0 ? '' : options[on];
      } else if (el.tagName === 'SELECT') {
        options = [...el.options].map((o) => clean(o.text)).filter((t) => t && !/^\W*(select|choose|-?none-?)\b/i.test(t)).slice(0, 250);
        const text = clean(el.selectedOptions[0]?.text);
        value = options.includes(text) ? text : '';
      }
      if (type === 'tel' && /^\+\d{1,3}$/.test(value)) value = '';
      el.dataset.aijsId = id;
      fields.push({
        id, type, label: question(el).slice(0, 300), value: value.slice(0, 500), options,
        required: el.required || el.getAttribute('aria-required') === 'true',
        filled_by_extension: el.dataset.aijs === '1',
      });
    }
    return fields;
  };

  function set(el, value) {
    const proto = { TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement }[el.tagName] || HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
    for (const type of ['input', 'change', 'blur']) el.dispatchEvent(new Event(type, { bubbles: true }));
  }

  // Green outline: filled by Claude, check it. Orange: unknown, fill it yourself.
  const mark = (el, colour) => { el.style.outline = `2px solid ${colour}`; el.style.outlineOffset = '1px'; };

  window.__aiApply = ({ answers, unknown }) => {
    const done = [];
    const failed = [];
    const find = (id) => document.querySelector(`[data-aijs-id="${CSS.escape(id)}"]`);
    for (const { id, value, label } of answers) {
      const el = find(id);
      if (!el) continue;
      if (el.type === 'radio') {
        const pick = [...document.getElementsByName(el.name)].find((r) => (clean(r.labels?.[0]?.textContent) || r.value) === value);
        if (pick) pick.click();
        if (pick?.checked) { done.push(label); mark(pick, '#16a34a'); } else failed.push(label);
        continue;
      }
      const wanted = el.tagName === 'SELECT' ? [...el.options].find((o) => clean(o.text) === value)?.value : value;
      if (wanted !== undefined) set(el, wanted);
      if (wanted !== undefined && el.value) { done.push(label); mark(el, '#16a34a'); } else failed.push(label);
    }
    for (const { id } of unknown) { const el = find(id); if (el) mark(el, '#f59e0b'); }
    return { done, failed };
  };
})();
