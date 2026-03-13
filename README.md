# LLM Scroll Lock

A Chrome extension that prevents ChatGPT, Qwen, and DeepSeek from automatically jumping to the bottom of the page after you send a message. You can keep reading wherever you were and scroll down manually when you're ready.

---

## 1. How to use (user guide)

### Installing the extension

Chrome does not auto-install unpacked extensions, so you need to load it manually:

1. Clone or download this repository so you have the folder on your computer.
2. Run the icon generator **once** (only needed the first time):
   ```
   python3 generate_icons.py
   ```
3. Open Chrome and go to `chrome://extensions`.
4. Enable **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the root folder of this project (the one that contains `manifest.json`).
6. The extension icon (a purple lock) will appear in your toolbar.

### Everyday use

| Situation | What happens |
|---|---|
| You are reading a long conversation and send a new message | The page stays where you were — it does **not** jump to the bottom |
| You want to see the new reply being generated | Scroll down with your **mouse wheel**, **trackpad**, or **touch gesture** — the lock releases automatically |
| You want to release the lock without scrolling | Click the toolbar icon → click **"Release lock & scroll to bottom"** |
| You want to turn the feature off completely | Click the toolbar icon → toggle the **Extension** switch to off |

> **Tip:** The lock badge in the popup shows `LOCKED` while the auto-scroll is held, and `off` once released.

### Supported sites

| Site | URL |
|---|---|
| ChatGPT | https://chatgpt.com/ |
| Qwen | https://chat.qwen.ai/ |
| DeepSeek | https://chat.deepseek.com/ |

---

## 2. Code structure

```
llm_prevent_jump_bottom/
│
├── manifest.json               Chrome extension manifest (MV3)
│
├── scripts/
│   ├── content-main.js         Injected into the page's MAIN JavaScript world.
│   │                           Overrides scroll APIs and holds the scroll lock.
│   └── content-isolated.js     Injected in the ISOLATED world (normal content script).
│                               Bridges chrome.storage ↔ DOM attribute ↔ MAIN world.
│
├── popup/
│   ├── popup.html              Extension popup markup
│   ├── popup.js                Popup logic (toggle, release button, status display)
│   └── popup.css               Popup styles
│
├── icons/
│   ├── icon16.png              Toolbar icon (16 × 16)
│   ├── icon48.png              Extensions page icon (48 × 48)
│   └── icon128.png             Chrome Web Store icon (128 × 128)
│
├── generate_icons.py           Python script to generate the PNG icons (stdlib only)
└── README.md                   This file
```

---

## 3. Implementation notes — APIs used

### Architecture: two content-script worlds

Chrome MV3 supports two execution worlds for content scripts:

| World | Key | What it can do |
|---|---|---|
| `MAIN` | `"world": "MAIN"` in `manifest.json` | Runs in the same JavaScript context as the page — can override `Element.prototype` methods |
| `ISOLATED` | default | Has access to `chrome.*` extension APIs but cannot touch page-owned prototypes |

Because scroll prevention requires modifying the page's own JavaScript prototypes, `content-main.js` must run in the `MAIN` world.
Because reading/writing `chrome.storage` requires extension APIs, `content-isolated.js` runs in the `ISOLATED` world.
The two scripts communicate through a **DOM data attribute** on `<html>` that both can read and write:

- `data-llm-scroll-lock-enabled` — set by the isolated script to enable/disable the feature
- `data-llm-scroll-lock-active` — set by the main script to report current lock status

### Scroll API overrides (`content-main.js`)

Four APIs are overridden using `Object.defineProperty` / direct method replacement:

```
Element.prototype.scrollIntoView   – React's react-scroll-to-bottom calls this to
                                     snap the view to the newest message anchor.

Element.prototype.scrollTo  )      – Generic programmatic scroll on a container
Element.prototype.scroll    )       element (aliases of each other in the spec).

Element.prototype.scrollTop (setter) – Direct property assignment used by many
                                       frameworks (e.g. Vue, vanilla JS).

window.scrollTo / window.scroll    – Fallback for pages that scroll the root.
```

Each override checks an `isLocked` flag; when locked it returns early (no-op) for scrolls that would move the view downward.

### MutationObserver restore loop

Some frameworks bypass the JS scroll methods and let the browser handle new content via scroll anchoring. To cover this, a `MutationObserver` is started on `document.body` whenever the lock is activated. On every DOM mutation it writes the saved `scrollTop` value back to the container using the **original, unpatched setter** (captured before the override), so the restore call itself is never blocked by the override logic.

### Detecting a message send

Two event listeners (both in capture phase, so they fire before React's handlers) look for:

1. `keydown` — `Enter` key (without `Shift`) in a `<textarea>` or `contenteditable` element.
2. `click` — on a `<button>` or `[role="button"]` that matches one of:
   - `data-testid="send-button"` (ChatGPT)
   - `aria-label` containing "Send / Submit / 发送 / 提交"
   - `type="submit"` inside a `<form>` that also contains an input field
   - Any button with an `<svg>` child inside a form with a text input (generic fallback)

A `setTimeout(..., 80 ms)` delay is applied so that the framework has time to register the new message in the DOM before `findScrollContainer()` runs.

### Releasing the lock

The lock is released when:

- The user scrolls with the **mouse wheel** (`wheel` event).
- The user performs a **touch gesture** (`touchmove` event).
- The user **drags the scrollbar** (`pointerdown` on the right edge of the container, then `pointerup`).
- The user clicks **"Release lock"** in the popup — the popup sends a `RELEASE_LOCK` message to `content-isolated.js`, which dispatches a `CustomEvent('llm-scroll-lock-release')` on `window`; the MAIN world script listens for that event.
- A **90-second safety timeout** expires (prevents the lock from being held indefinitely if detection misfires).

### CSS: disabling scroll anchoring

In addition to JS overrides, the extension injects a stylesheet:

```css
* { overflow-anchor: none !important; }
```

`overflow-anchor` is a CSS property that tells the browser to automatically scroll the viewport when new content is added above the current view. Disabling it removes one more auto-scroll source that JS overrides cannot reach.

### Storage

`chrome.storage.sync` stores a single boolean key `llmScrollLockEnabled` (default `true`). Using `sync` means the setting is shared across Chrome profiles on different devices.
