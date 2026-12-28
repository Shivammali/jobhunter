// portal_bridge.js — Runs ONLY on the local portal page. Passes "Apply & Fill" to the extension,
// so no other website can ask it to type the candidate's details anywhere.
document.documentElement.dataset.aijsBridge = '1';
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.type !== 'aijsOpenAndFill') return;
  chrome.runtime.sendMessage({ type: 'openAndFill', url: String(e.data.url), track: e.data.track });
});
