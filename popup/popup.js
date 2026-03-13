'use strict';

const STORAGE_KEY = 'llmScrollLockEnabled';

const toggleEl = document.getElementById('toggle-enabled');

// Load toggle state from storage
chrome.storage.sync.get({ [STORAGE_KEY]: true }, items => {
  toggleEl.checked = items[STORAGE_KEY];
});

// Save on change
toggleEl.addEventListener('change', () => {
  chrome.storage.sync.set({ [STORAGE_KEY]: toggleEl.checked });
});
