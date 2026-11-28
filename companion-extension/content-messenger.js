(() => {
  let lastSnapshotJson = "";

  function scrapeMessengerState() {
    const threads = [];
    const seenNames = new Set();

    const rowSelectors = [
      '[role="navigation"] [role="row"]',
      '[aria-label*="Chats" i] [role="row"]',
      '[role="grid"] [role="row"]',
      'a[href*="/t/"]',
    ];

    for (const sel of rowSelectors) {
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        if (threads.length >= 15) break;
        const link = node.matches("a[href]") ? node : node.querySelector("a[href]");
        const href = link?.getAttribute("href") || "";
        const rawLines = (node.innerText || "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        if (rawLines.length === 0) continue;

        const name = rawLines[0].slice(0, 80);
        if (!name || seenNames.has(name)) continue;
        seenNames.add(name);

        const snippet = rawLines.slice(1, 3).join(" · ").slice(0, 160);
        const aria = (node.getAttribute("aria-label") || "").toLowerCase();
        const unread =
          aria.includes("unread") ||
          Boolean(node.querySelector('[aria-label*="Unread" i], [data-visualcompletion="ignore-dynamic"]'));

        const fullUrl = href.startsWith("http")
          ? href
          : href.startsWith("/")
            ? `${window.location.origin}${href}`
            : "";

        threads.push({
          name,
          snippet,
          unread,
          url: fullUrl,
        });
      }
      if (threads.length > 0) break;
    }

    const mainEl = document.querySelector('[role="main"]');
    let activeThread = "";
    if (mainEl) {
      const heading =
        mainEl.querySelector('h1, h2, [role="heading"], header a[role="link"] span') ||
        document.querySelector('[role="main"] span[dir="auto"]');
      activeThread = (heading?.textContent || "").trim().slice(0, 80);
    }

    const activeMessages = [];
    if (mainEl) {
      const rows = mainEl.querySelectorAll('[role="row"], [data-scope="messages_table"] [dir="auto"]');
      for (const r of rows) {
        const text = (r.innerText || "").trim();
        if (!text || text.length > 500) continue;
        const rect = r.getBoundingClientRect();
        const mainRect = mainEl.getBoundingClientRect();
        const isOutgoing = rect.left - mainRect.left > mainRect.width * 0.42;
        activeMessages.push({
          sender: isOutgoing ? "You" : activeThread || "Contact",
          text: text.replace(/\s+/g, " ").slice(0, 260),
          direction: isOutgoing ? "outgoing" : "incoming",
        });
      }
    }

    const recentActive = activeMessages.slice(-15);
    const unreadCount = threads.filter((t) => t.unread).length;

    return {
      appId: "messenger",
      name: "Messenger (Live Tab)",
      status: document.visibilityState === "visible" ? "open" : "minimized",
      accountLabel: activeThread ? `Active chat: ${activeThread}` : "Messenger Web",
      summary: `${threads.length} chats visible (${unreadCount} unread)${activeThread ? ` · Open: ${activeThread}` : ""}`,
      details: {
        activeThread: activeThread || "None selected",
        unreadCount,
        threads: threads.slice(0, 8).map((t) => `${t.unread ? "[Unread] " : ""}${t.name}: ${t.snippet}`),
        recentMessages: recentActive.slice(-6).map((m) => `${m.sender}: ${m.text}`),
      },
      messengerSnapshot: {
        activeThread,
        unreadCount,
        threads,
        activeMessages: recentActive,
      },
    };
  }

  function pushSnapshot(force = false) {
    const payload = scrapeMessengerState();
    const signature = JSON.stringify({
      t: payload.details.threads,
      m: payload.details.recentMessages,
      a: payload.details.activeThread,
    });
    if (!force && signature === lastSnapshotJson) return;
    lastSnapshotJson = signature;

    chrome.runtime.sendMessage({ type: "BRIDGE_SNAPSHOT", payload }).catch(() => {});

    // Forward latest incoming message from active thread if unread/new
    const msgs = payload.messengerSnapshot.activeMessages;
    const latest = msgs[msgs.length - 1];
    if (latest && latest.direction === "incoming" && payload.messengerSnapshot.activeThread) {
      chrome.runtime
        .sendMessage({
          type: "NEW_INCOMING_MESSAGE",
          payload: {
            sender: payload.messengerSnapshot.activeThread,
            text: latest.text,
          },
        })
        .catch(() => {});
    }
  }

  async function openThreadByName(targetName) {
    if (!targetName) return false;
    const clean = targetName.toLowerCase().trim();
    const candidates = document.querySelectorAll(
      '[role="navigation"] [role="row"] a, [role="grid"] [role="row"] a, a[href*="/t/"]',
    );
    for (const el of candidates) {
      const text = (el.innerText || el.getAttribute("aria-label") || "").toLowerCase();
      if (text.includes(clean)) {
        el.click();
        await new Promise((r) => setTimeout(r, 900));
        pushSnapshot(true);
        return true;
      }
    }
    return false;
  }

  async function sendReplyInMessenger(replyText, threadName) {
    if (threadName) {
      await openThreadByName(threadName);
    }
    const composer =
      document.querySelector('[role="main"] [contenteditable="true"][role="textbox"]') ||
      document.querySelector('[contenteditable="true"][aria-label*="Message" i]') ||
      document.querySelector('[contenteditable="true"][role="textbox"]');

    if (!composer) return false;
    composer.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("insertText", false, replyText);
    composer.dispatchEvent(new InputEvent("input", { bubbles: true, data: replyText }));

    await new Promise((r) => setTimeout(r, 250));
    const sendBtn =
      document.querySelector('[aria-label="Press enter to send" i]') ||
      document.querySelector('[aria-label*="Send" i][role="button"]') ||
      document.querySelector('[aria-label*="পাঠান"][role="button"]');

    if (sendBtn) {
      sendBtn.click();
    } else {
      composer.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }),
      );
    }

    setTimeout(() => pushSnapshot(true), 700);
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== "MAYRA_COMMAND") return false;
    const cmd = msg.command || {};
    const op = cmd.operation;
    const payload = cmd.payload || {};

    (async () => {
      if (op === "open_thread") {
        const ok = await openThreadByName(String(payload.threadName || ""));
        sendResponse({ ok });
      } else if (op === "send_reply" && payload.text) {
        const ok = await sendReplyInMessenger(String(payload.text), payload.threadName);
        sendResponse({ ok });
      } else {
        pushSnapshot(true);
        sendResponse({ ok: true });
      }
    })();
    return true;
  });

  setTimeout(() => pushSnapshot(true), 1500);
  setInterval(() => pushSnapshot(false), 3500);
})();
