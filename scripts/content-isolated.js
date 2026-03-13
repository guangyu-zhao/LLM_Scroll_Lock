/**
 * content-isolated.js — runs in the ISOLATED world (document_idle)
 *
 * Responsibilities:
 *  1. Read the enabled state from chrome.storage and write it to the DOM
 *     attribute that content-main.js reads.
 *  2. Listen for storage changes (popup toggle) and propagate them live.
 *  3. Expose a "release lock" mechanism by dispatching a custom event that
 *     content-main.js (MAIN world) listens to.
 */
(function () {
  'use strict';

  const ENABLED_ATTR = 'data-llm-scroll-lock-enabled';
  const ACTIVE_ATTR  = 'data-llm-scroll-lock-active';
  const STORAGE_KEY  = 'llmScrollLockEnabled';

  /* ─── apply enabled state to DOM ─────────────────────────────────────── */
  function applyEnabled(enabled) {
    document.documentElement.setAttribute(ENABLED_ATTR, enabled ? 'true' : 'false');
    // If just disabled, also release any active lock
    if (!enabled) {
      window.dispatchEvent(new CustomEvent('llm-scroll-lock-release'));
    }
  }

  /* ─── initialise from storage ────────────────────────────────────────── */
  chrome.storage.sync.get({ [STORAGE_KEY]: true }, items => {
    applyEnabled(items[STORAGE_KEY]);
  });

  /* ─── react to popup toggle ──────────────────────────────────────────── */
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !(STORAGE_KEY in changes)) return;
    applyEnabled(changes[STORAGE_KEY].newValue);
  });

  /* ─── expose "release lock" for popup ───────────────────────────────── */
  // The popup sends a message to the content script to release the lock
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'RELEASE_LOCK') {
      window.dispatchEvent(new CustomEvent('llm-scroll-lock-release'));
      sendResponse({ ok: true });
    }
    if (msg.type === 'GET_STATUS') {
      sendResponse({
        enabled: document.documentElement.getAttribute(ENABLED_ATTR) !== 'false',
        active:  document.documentElement.getAttribute(ACTIVE_ATTR)  === 'true',
      });
    }
    return true; // keep channel open for async
  });
})();
