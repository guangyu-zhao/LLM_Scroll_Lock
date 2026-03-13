/**
 * content-main.js — runs in the page's MAIN world (document_start)
 *
 * Overrides scroll-related Web APIs so that when the user sends a message
 * on ChatGPT / Qwen / DeepSeek, the page does NOT auto-jump to the bottom.
 * The lock is released when the user scrolls manually (wheel / touch / scrollbar).
 *
 * DOM attribute communication with the ISOLATED world:
 *   data-llm-scroll-lock-enabled = "true" | "false"  (written by isolated script)
 *   data-llm-scroll-lock-active  = "true" | "false"  (written here, read by popup)
 */
(function () {
  'use strict';

  const ENABLED_ATTR = 'data-llm-scroll-lock-enabled';
  const ACTIVE_ATTR  = 'data-llm-scroll-lock-active';
  const LOCK_TIMEOUT_MS = 90_000;

  /* ─── state ──────────────────────────────────────────────────────────── */
  let isLocked      = false;
  let lockTimer     = null;
  let mutObserver   = null;
  let scrollTarget  = null;
  let savedScrollTop = 0;

  // Expose state as a global so popup.js can read it via scripting.executeScript
  window.__llmScrollLockActive = false;

  /* ─── helpers ────────────────────────────────────────────────────────── */
  function isEnabled() {
    const val = document.documentElement.getAttribute(ENABLED_ATTR);
    return val !== 'false'; // default to enabled
  }

  function setActiveAttr(val) {
    document.documentElement.setAttribute(ACTIVE_ATTR, val ? 'true' : 'false');
  }

  /**
   * Find the main scrollable chat container.
   * Strategy: the tallest overflowing element on the page (which is the message list).
   */
  function findScrollContainer() {
    let best = null;
    let bestScrollable = 0;

    // Query broad set of candidates
    document.querySelectorAll('div, main, section, article').forEach(el => {
      const style = window.getComputedStyle(el);
      const overflow = style.overflowY;
      if (overflow !== 'auto' && overflow !== 'scroll') return;

      const scrollable = el.scrollHeight - el.clientHeight;
      if (scrollable > bestScrollable) {
        bestScrollable = scrollable;
        best = el;
      }
    });

    return best || document.scrollingElement || document.documentElement;
  }

  /* ─── capture original scroll descriptors BEFORE any page script runs ── */
  const scrollTopDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  const origScrollIntoView = Element.prototype.scrollIntoView;
  const origElScrollTo     = Element.prototype.scrollTo;
  const origElScroll       = Element.prototype.scroll;
  const origWinScrollTo    = window.scrollTo;
  const origWinScroll      = window.scroll;

  /* ─── override scroll APIs ───────────────────────────────────────────── */

  // 1. scrollIntoView — React's react-scroll-to-bottom uses this
  Element.prototype.scrollIntoView = function (...args) {
    if (isLocked && isEnabled()) return;
    return origScrollIntoView.apply(this, args);
  };

  // 2. Element.scrollTo / Element.scroll
  function blockElScroll(orig) {
    return function (...args) {
      if (isLocked && isEnabled() && wouldScrollDown(this, args)) return;
      return orig.apply(this, args);
    };
  }
  Element.prototype.scrollTo = blockElScroll(origElScrollTo);
  Element.prototype.scroll   = blockElScroll(origElScroll);

  // 3. window.scrollTo / window.scroll
  window.scrollTo = function (...args) {
    if (isLocked && isEnabled()) return;
    return origWinScrollTo.apply(window, args);
  };
  window.scroll = function (...args) {
    if (isLocked && isEnabled()) return;
    return origWinScroll.apply(window, args);
  };

  // 4. scrollTop setter — most important for frameworks that do el.scrollTop = N
  //    Block ANY element that tries to scroll significantly downward while locked.
  if (scrollTopDesc && scrollTopDesc.set) {
    Object.defineProperty(Element.prototype, 'scrollTop', {
      get: scrollTopDesc.get,
      set(value) {
        if (isLocked && isEnabled()) {
          const current = scrollTopDesc.get.call(this);
          // Block only downward jumps larger than 80px to avoid interfering
          // with tiny corrections (e.g., virtual list row alignment).
          if (value > current + 80) {
            return;
          }
        }
        scrollTopDesc.set.call(this, value);
      },
      configurable: true,
    });
  }

  function wouldScrollDown(el, args) {
    let targetTop;
    if (args.length && typeof args[0] === 'object' && args[0] !== null) {
      targetTop = args[0].top;
    } else if (args.length >= 2 && typeof args[1] === 'number') {
      targetTop = args[1];
    }
    if (targetTop === undefined) return true;
    const current = scrollTopDesc ? scrollTopDesc.get.call(el) : el.scrollTop;
    return targetTop > current + 80;
  }

  /* ─── lock / unlock ──────────────────────────────────────────────────── */
  function lockScroll() {
    if (!isEnabled()) return;

    scrollTarget   = findScrollContainer();
    savedScrollTop = scrollTopDesc
      ? scrollTopDesc.get.call(scrollTarget)
      : scrollTarget.scrollTop;

    isLocked = true;
    window.__llmScrollLockActive = true;
    setActiveAttr(true);

    // MutationObserver: backup restore in case any scroll slips through
    if (mutObserver) mutObserver.disconnect();
    mutObserver = new MutationObserver(() => {
      if (!isLocked || !scrollTarget) return;
      const cur = scrollTopDesc
        ? scrollTopDesc.get.call(scrollTarget)
        : scrollTarget.scrollTop;
      // Only restore if we've drifted more than 80px from where we saved
      if (cur > savedScrollTop + 80) {
        scrollTopDesc
          ? scrollTopDesc.set.call(scrollTarget, savedScrollTop)
          : (scrollTarget.scrollTop = savedScrollTop);
      }
    });
    mutObserver.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });

    clearTimeout(lockTimer);
    lockTimer = setTimeout(unlockScroll, LOCK_TIMEOUT_MS);
  }

  function unlockScroll() {
    isLocked = false;
    window.__llmScrollLockActive = false;
    setActiveAttr(false);
    clearTimeout(lockTimer);
    lockTimer = null;
    if (mutObserver) {
      mutObserver.disconnect();
      mutObserver = null;
    }
  }

  /* ─── inter-world communication ──────────────────────────────────────── */
  window.addEventListener('llm-scroll-lock-release', unlockScroll);

  /* ─── detect message send ────────────────────────────────────────────── */
  // IMPORTANT: no setTimeout — lock must activate BEFORE the framework scrolls.
  // Both listeners are in capture phase so they fire before framework handlers.

  // Keyboard: Enter (no Shift, no IME composing) in textarea / contenteditable
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const el = e.target;
    if (!el) return;
    const ce = el.getAttribute('contenteditable');
    if (el.tagName === 'TEXTAREA' || ce === 'true' || ce === '') {
      lockScroll();
    }
  }, { capture: true });

  // Click: send / submit buttons
  document.addEventListener('click', e => {
    const btn = e.target && e.target.closest('button, [role="button"]');
    if (btn && isSendButton(btn)) lockScroll();
  }, { capture: true });

  // Form submit (catches platforms that submit via form.submit())
  document.addEventListener('submit', e => {
    const form = e.target;
    if (form && form.querySelector('textarea, [contenteditable]')) {
      lockScroll();
    }
  }, { capture: true });

  function isSendButton(btn) {
    // ChatGPT
    if (btn.dataset.testid === 'send-button') return true;

    // aria-label (English + Chinese)
    const label = (btn.getAttribute('aria-label') || '').toLowerCase();
    if (/\b(send|submit|发送|提交)\b/.test(label)) return true;

    // type=submit inside a form that has a text input
    if (btn.type === 'submit') {
      const form = btn.closest('form, [role="form"]');
      if (form && form.querySelector('textarea, [contenteditable]')) return true;
    }

    // Generic: button with SVG icon inside a form/container that has an input
    const container = btn.closest('form, [role="form"], [class*="input"], [class*="chat"]');
    if (container && container.querySelector('textarea, [contenteditable]')) {
      if (btn.querySelector('svg')) return true;
    }

    return false;
  }

  /* ─── detect manual scroll → release lock ────────────────────────────── */
  document.addEventListener('wheel', () => {
    if (isLocked) unlockScroll();
  }, { passive: true, capture: true });

  document.addEventListener('touchmove', () => {
    if (isLocked) unlockScroll();
  }, { passive: true, capture: true });

  // Scrollbar drag: pointer on the right edge of the scroll container
  let ptrOnScrollbar = false;
  document.addEventListener('pointerdown', e => {
    if (!isLocked || !scrollTarget) return;
    const rect = scrollTarget.getBoundingClientRect();
    if (e.clientX > rect.right - 20 && e.clientY > rect.top && e.clientY < rect.bottom) {
      ptrOnScrollbar = true;
    }
  }, { capture: true });
  document.addEventListener('pointerup', () => {
    if (ptrOnScrollbar && isLocked) unlockScroll();
    ptrOnScrollbar = false;
  }, { capture: true });

  /* ─── CSS: disable browser scroll anchoring ──────────────────────────── */
  function injectCSS() {
    if (document.getElementById('llm-scroll-lock-style')) return;
    const s = document.createElement('style');
    s.id = 'llm-scroll-lock-style';
    s.textContent = '* { overflow-anchor: none !important; }';
    (document.head || document.documentElement).appendChild(s);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectCSS);
  } else {
    injectCSS();
  }
})();
