# Claude Branching Panels

A Tampermonkey userscript for [claude.ai](https://claude.ai) that lets you select
text inside a Claude response and open a side panel scoped to that selection —
so you can chase a follow-up thought without losing your place (or scroll
position) in the main conversation.

![status](https://img.shields.io/badge/status-experimental-orange)

## Why

Long conversations with Claude often produce a numbered plan or a multi-part
answer where you want to dig into just one point without derailing — or
burying — the rest of the thread. This script adds a lightweight branching UI
on top of the existing claude.ai interface:

1. Select any text in a Claude response.
2. Click the "Subthread öffnen" button that appears.
3. A panel opens on the right, showing the selected text as its anchor.
4. Ask follow-up questions in the panel — they're sent through the normal
   Claude composer (so you keep the full conversation context, memory, and
   tools), and the resulting answer is mirrored back into the panel instead
   of only appearing at the bottom of the main thread.
5. Open as many panels as you like; close them individually.

## What this is *not*

This is a DOM-level UI overlay, not a new backend feature. It does **not**
create isolated, separate conversations — branch questions are still
appended to the same underlying claude.ai conversation the model sees. If
context isolation between branches matters to you more than avoiding
scrolling, this script isn't the right tool (an API-based multi-thread
client would be, at the cost of losing claude.ai's memory/connectors/search).

## Installation

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser
   extension (Chrome, Firefox, Edge, Safari all supported).
2. On Chromium browsers (Chrome/Edge with Manifest V3), you may need to
   explicitly enable **"Allow User Scripts"** in the extension's details
   page (`chrome://extensions` or `edge://extensions` → Tampermonkey →
   Details).
3. Open the Tampermonkey dashboard → "Create a new script" → replace the
   template with the contents of [`claude-branching.user.js`](./claude-branching.user.js).
4. Save, then reload claude.ai.

## Known limitations

- **Fragile selectors.** The script relies on claude.ai's current DOM
  structure (`data-testid="chat-input"`, `.font-claude-response`, button
  `aria-label`s). Anthropic can change any of this without notice, which
  will break the script until selectors are updated. See
  [Debugging](#debugging-after-a-claudeai-ui-update) below.
- **One pending panel at a time.** If you send a question in a second panel
  before the first one's answer has arrived, the answer can land in the
  wrong panel. Works reliably for one branch at a time.
- **Heuristic answer capture.** The script assumes Claude is done streaming
  once the page stops changing for ~1.2 seconds. Very long answers or slow
  connections could in theory be captured mid-stream.
- **Main thread may still auto-scroll.** The script attempts to lock
  claude.ai's message container in place while a panel question is being
  answered (see `_releaseScrollLock` in the source), but claude.ai's own
  auto-scroll behavior isn't fully suppressed in all cases yet. If this
  matters to you, it's a good first thing to dig into — the
  `data-autoscroll-container="true"` element is the relevant one.
- **No cross-session persistence.** Panels reset on page reload.

## Debugging after a claude.ai UI update

If the branch button stops appearing or panels stop capturing answers, open
the browser console on claude.ai and check the current selectors still
resolve:

```js
// composer
document.querySelector('div[contenteditable="true"][data-testid="chat-input"]')

// Claude's response containers
document.querySelectorAll('.font-claude-response')

// send button (label appears once there's text in the composer)
Array.from(document.querySelectorAll('button')).find(b =>
  (b.getAttribute('aria-label') || '').toLowerCase().includes('send')
)
```

If any of these return `null` / empty, claude.ai's markup has changed —
update the corresponding selector in `claude-branching.user.js`.

## License

MIT
