// portal_bridge.js — Runs ONLY on the local portal page. Passes "Apply & Fill" to the extension,
// so no other website can ask it to type the candidate's details anywhere.
document.documentElement.dataset.aijsBridge = '1';
document.documentElement.dataset.aijsGmail = '1';
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const type = { aijsOpenAndFill: 'openAndFill', aijsGmailDraft: 'gmailDraft' }[e.data?.type];
  if (!type) return;
  chrome.runtime.sendMessage({ type, url: String(e.data.url), track: e.data.track });
});
