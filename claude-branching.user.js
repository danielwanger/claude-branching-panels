// ==UserScript==
// @name         Claude Branching Panels
// @namespace    https://github.com/YOUR_USERNAME/claude-branching-panels
// @version      0.2.0
// @description  Select text in a claude.ai response to open a side panel and continue that thought as a separate sub-thread, without losing your place in the main conversation.
// @match        https://claude.ai/*
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  // ---------------------------------------------------------------------
  // Claude Branching Panels
  //
  // Lets you select any text inside a Claude response and spin up a
  // side panel scoped to that selection. Follow-up questions in the
  // panel are sent through the normal Claude composer (so they still
  // use the full claude.ai conversation, memory, and tools), and the
  // resulting answer is mirrored back into the panel instead of only
  // appearing at the bottom of the main thread.
  //
  // Limitations:
  // - Relies on claude.ai's current DOM structure (class names, data-
  //   testid attributes). UI changes on Anthropic's side can break
  //   selectors below; see README for how to re-diagnose.
  // - Only one panel can be "waiting" for an answer at a time. Sending
  //   a question in a second panel before the first one resolves can
  //   cause the answer to land in the wrong panel.
  // - Answer capture is triggered by DOM-quiet heuristics (no changes
  //   for ~1.2s), not an explicit "done streaming" signal.
  // ---------------------------------------------------------------------

  // ---------- Styles ----------
  const style = document.createElement("style");
  style.textContent = `
    #cb-panel-container {
      position: fixed;
      top: 0;
      right: 0;
      height: 100vh;
      width: 420px;
      display: flex;
      flex-direction: column;
      z-index: 999999;
      pointer-events: none;
    }
    .cb-panel {
      pointer-events: auto;
      background: #171B18;
      border-left: 1px solid #2A302A;
      border-bottom: 1px solid #2A302A;
      color: #E7ECE4;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: flex;
      flex-direction: column;
      max-height: 45vh;
      overflow: hidden;
      box-shadow: -4px 0 16px rgba(0,0,0,0.35);
    }
    .cb-panel-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 12px;
      background: #131712;
      border-bottom: 1px solid #2A302A;
      font-size: 12px;
      font-family: ui-monospace, monospace;
      color: #8FE388;
    }
    .cb-panel-header button {
      background: none;
      border: none;
      color: #8A948A;
      cursor: pointer;
      font-size: 14px;
    }
    .cb-panel-origin {
      padding: 6px 12px;
      font-size: 12px;
      font-style: italic;
      color: #8FE388;
      border-bottom: 1px solid #2A302A;
      max-height: 60px;
      overflow-y: auto;
    }
    .cb-panel-body {
      flex: 1;
      overflow-y: auto;
      padding: 10px 12px;
      font-size: 13px;
      line-height: 1.5;
      white-space: pre-wrap;
    }
    .cb-panel-input-row {
      display: flex;
      gap: 6px;
      padding: 8px;
      border-top: 1px solid #2A302A;
    }
    .cb-panel-input-row textarea {
      flex: 1;
      resize: none;
      background: #0F1210;
      border: 1px solid #2A302A;
      border-radius: 6px;
      color: #E7ECE4;
      padding: 6px 8px;
      font-size: 12.5px;
      font-family: inherit;
    }
    .cb-panel-input-row button {
      background: #8FE388;
      border: none;
      border-radius: 6px;
      padding: 0 10px;
      cursor: pointer;
      font-weight: 600;
    }
    #cb-branch-btn {
      position: absolute;
      z-index: 999998;
      background: #171B18;
      border: 1px solid #4A6B47;
      color: #8FE388;
      font-size: 12px;
      padding: 5px 10px;
      border-radius: 6px;
      cursor: pointer;
      font-family: ui-monospace, monospace;
      display: none;
    }
    body.cb-active .cb-shift {
      margin-right: 420px;
    }
  `;
  document.head.appendChild(style);

  // ---------- Panel container ----------
  const panelContainer = document.createElement("div");
  panelContainer.id = "cb-panel-container";
  document.body.appendChild(panelContainer);

  // ---------- Floating branch button ----------
  const branchBtn = document.createElement("button");
  branchBtn.id = "cb-branch-btn";
  branchBtn.textContent = "↳ Subthread öffnen";
  document.body.appendChild(branchBtn);

  let currentSelection = "";
  let activeWaitingPanel = null;

  document.addEventListener("mouseup", (e) => {
    if (panelContainer.contains(e.target) || e.target === branchBtn) return;
    const sel = window.getSelection();
    const text = sel.toString().trim();
    if (text.length > 2) {
      currentSelection = text;
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      branchBtn.style.top = window.scrollY + rect.top - 34 + "px";
      branchBtn.style.left = window.scrollX + rect.left + "px";
      branchBtn.style.display = "block";
    } else {
      branchBtn.style.display = "none";
    }
  });

  document.addEventListener("mousedown", (e) => {
    if (e.target !== branchBtn) branchBtn.style.display = "none";
  });

  branchBtn.addEventListener("click", () => {
    openPanel(currentSelection);
    branchBtn.style.display = "none";
    window.getSelection().removeAllRanges();
  });

  // ---------- Panel logic ----------
  function findComposer() {
    // claude.ai's message input (Tiptap/ProseMirror editor)
    return (
      document.querySelector('div[contenteditable="true"][data-testid="chat-input"]') ||
      document.querySelector('div[contenteditable="true"]') ||
      document.querySelector("textarea")
    );
  }

  function setComposerText(text) {
    const composer = findComposer();
    if (!composer) {
      alert("Eingabefeld nicht gefunden — Claude-UI könnte sich geändert haben.");
      return false;
    }
    composer.focus();

    if (composer.tagName === "TEXTAREA") {
      composer.value = text;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }

    // ProseMirror/Tiptap: select all existing content, then use execCommand
    // so the editor's own input pipeline registers the change.
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(composer);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("delete", false, null);

    // insertText fires proper 'beforeinput'/'input' events ProseMirror listens to
    document.execCommand("insertText", false, text);

    return true;
  }

  function submitComposer() {
    const composer = findComposer();
    if (!composer) return;
    // give ProseMirror a tick to register the inserted text, then click the
    // real send button (its aria-label switches to "Nachricht senden" once
    // there is text in the composer).
    setTimeout(() => {
      const container =
        composer.closest("form") ||
        composer.parentElement?.parentElement?.parentElement;
      if (!container) return;
      const sendBtn = Array.from(container.querySelectorAll("button")).find(
        (b) =>
          (b.getAttribute("aria-label") || "").toLowerCase().includes("nachricht senden") ||
          (b.getAttribute("aria-label") || "").toLowerCase().includes("send message")
      );
      if (sendBtn) {
        sendBtn.click();
      } else {
        console.warn("CB: Senden-Button nicht gefunden, bitte manuell abschicken.");
      }
    }, 150);
  }

  function openPanel(originText) {
    document.body.classList.add("cb-active");

    const panel = document.createElement("div");
    panel.className = "cb-panel";
    panel.style.marginTop = "0";

    const header = document.createElement("div");
    header.className = "cb-panel-header";
    header.innerHTML = `<span>Subthread</span>`;
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✕";
    closeBtn.onclick = () => {
      panel.remove();
      if (!panelContainer.children.length) document.body.classList.remove("cb-active");
      relayout();
    };
    header.appendChild(closeBtn);

    const origin = document.createElement("div");
    origin.className = "cb-panel-origin";
    origin.textContent = `"${originText}"`;

    const body = document.createElement("div");
    body.className = "cb-panel-body";
    const placeholder = document.createElement("div");
    placeholder.style.cssText = "color:#4A6B47;font-style:italic;";
    placeholder.textContent = "Frage stellen, um diesen Punkt zu vertiefen…";
    body.appendChild(placeholder);

    const inputRow = document.createElement("div");
    inputRow.className = "cb-panel-input-row";
    const textarea = document.createElement("textarea");
    textarea.rows = 2;
    textarea.placeholder = "Frage zu diesem Abschnitt…";
    const sendBtn = document.createElement("button");
    sendBtn.textContent = "→";
    inputRow.appendChild(textarea);
    inputRow.appendChild(sendBtn);

    panel.appendChild(header);
    panel.appendChild(origin);
    panel.appendChild(body);
    panel.appendChild(inputRow);
    panelContainer.appendChild(panel);
    relayout();

    const history = [];
    const renderHistory = () => {
      body.innerHTML = "";
      history.forEach((entry) => {
        const qDiv = document.createElement("div");
        qDiv.style.cssText =
          "color:#8FE388;font-family:ui-monospace,monospace;font-size:11px;margin-top:10px;margin-bottom:3px;";
        qDiv.textContent = "F: " + entry.q;
        const aDiv = document.createElement("div");
        aDiv.style.cssText = "margin-bottom:4px;white-space:pre-wrap;";
        aDiv.textContent = entry.a || "…";
        body.appendChild(qDiv);
        body.appendChild(aDiv);
      });
      body.scrollTop = body.scrollHeight;
    };

    const doSend = () => {
      const q = textarea.value.trim();
      if (!q) return;
      const fullText = `Bezogen auf: "${originText}"\n\n${q}`;
      const entry = { q, a: null };
      history.push(entry);
      renderHistory();
      panel.dataset.awaitingAnswer = "1";
      activeWaitingPanel = panel;
      panel._pendingEntry = entry;
      panel._renderHistory = renderHistory;

      // claude.ai auto-scrolls its internal message container to the
      // bottom as the answer streams in. Since the panel already shows
      // this exchange, lock that container's scroll position while we're
      // waiting for the answer.
      const scrollContainer = document.querySelector(
        '[data-autoscroll-container="true"]'
      );
      const lockedScrollTop = scrollContainer ? scrollContainer.scrollTop : null;
      const prevScrollBehavior = scrollContainer ? scrollContainer.style.scrollBehavior : null;
      if (scrollContainer) scrollContainer.style.scrollBehavior = "auto";
      let scrollLockActive = true;
      let rafId = null;

      // claude.ai scrolls via scrollIntoView()/scrollTo(), which bypasses a
      // JS-level scrollTop property override. Instead, force the scroll
      // position back every animation frame while the lock is active.
      const tick = () => {
        if (!scrollLockActive) return;
        if (scrollContainer && scrollContainer.scrollTop !== lockedScrollTop) {
          scrollContainer.scrollTop = lockedScrollTop;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);

      panel._releaseScrollLock = () => {
        if (!scrollLockActive) return;
        scrollLockActive = false;
        if (rafId) cancelAnimationFrame(rafId);
        if (scrollContainer) {
          scrollContainer.style.scrollBehavior = prevScrollBehavior || "";
          scrollContainer.scrollTop = lockedScrollTop;
        }
      };
      // safety net: never lock scrolling for more than 30s in case answer
      // capture fails for some reason
      setTimeout(() => panel._releaseScrollLock && panel._releaseScrollLock(), 30000);

      if (setComposerText(fullText)) {
        submitComposer();
      }
      textarea.value = "";
    };

    sendBtn.onclick = doSend;
    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        doSend();
      }
    });

    textarea.focus();
  }

  function relayout() {
    const panels = Array.from(panelContainer.children);
    panels.forEach((p) => (p.style.order = 0));
  }

  // ---------- Watch for Claude's answers and mirror them into the waiting panel ----------
  let settleTimer = null;
  const responseObserver = new MutationObserver(() => {
    if (!activeWaitingPanel) return;
    clearTimeout(settleTimer);
    // wait for streaming to settle (no DOM changes for 1.2s) before capturing
    settleTimer = setTimeout(() => {
      const responses = document.querySelectorAll(".font-claude-response");
      if (!responses.length) return;
      const latest = responses[responses.length - 1];
      const text = latest.innerText.trim();
      if (!text) return;
      const panel = activeWaitingPanel;
      const entry = panel._pendingEntry;
      if (entry) {
        entry.a = text;
        if (panel._renderHistory) panel._renderHistory();
      }
      panel.dataset.awaitingAnswer = "";
      if (panel._releaseScrollLock) panel._releaseScrollLock();
      activeWaitingPanel = null;
    }, 1200);
  });
  responseObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
})();
