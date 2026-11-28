let cachedConfig = null;
const seenIncomingSignatures = new Set();

async function getConfig() {
  const stored = await chrome.storage.local.get(["serverUrl", "bridgeToken"]);
  if (stored.serverUrl && stored.bridgeToken) {
    return {
      serverUrl: stored.serverUrl.replace(/\/+$/, ""),
      bridgeToken: stored.bridgeToken,
    };
  }
  if (!cachedConfig) {
    try {
      const resp = await fetch(chrome.runtime.getURL("config.json"));
      if (resp.ok) {
        cachedConfig = await resp.json();
      }
    } catch {
      cachedConfig = {};
    }
  }
  return {
    serverUrl: (stored.serverUrl || cachedConfig?.serverUrl || "").replace(/\/+$/, ""),
    bridgeToken: stored.bridgeToken || cachedConfig?.bridgeToken || "",
  };
}

async function postBridge(payload) {
  const { serverUrl, bridgeToken } = await getConfig();
  if (!serverUrl || !bridgeToken) return null;

  const res = await fetch(`${serverUrl}/api/apps/bridge`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Mayra-Bridge-Token": bridgeToken,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  return res.json();
}

async function reportIncomingMessengerText(msg) {
  const { serverUrl, bridgeToken } = await getConfig();
  if (!serverUrl || !bridgeToken) return;
  const sig = `${msg.sender}::${msg.text}`;
  if (seenIncomingSignatures.has(sig)) return;
  seenIncomingSignatures.add(sig);
  if (seenIncomingSignatures.size > 200) {
    const first = seenIncomingSignatures.values().next().value;
    seenIncomingSignatures.delete(first);
  }

  await fetch(`${serverUrl}/api/messages/incoming`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Mayra-Bridge-Token": bridgeToken,
    },
    body: JSON.stringify({
      platform: "Messenger",
      sender: msg.sender,
      text: msg.text,
    }),
  });
}

async function findOrOpenTab(urlPrefixes, defaultUrl) {
  const tabs = await chrome.tabs.query({});
  const matched = tabs.find(
    (t) => t.url && urlPrefixes.some((prefix) => t.url.startsWith(prefix)),
  );
  if (matched) return matched;
  if (!defaultUrl) return null;
  const created = await chrome.tabs.create({ url: defaultUrl, active: true });
  await new Promise((r) => setTimeout(r, 2800));
  return created;
}

async function dispatchCommandToTab(cmd) {
  const appId = (cmd.appId || "").toLowerCase();
  if (appId === "messenger") {
    const tab = await findOrOpenTab(
      ["https://www.messenger.com", "https://www.facebook.com/messages"],
      "https://www.messenger.com/",
    );
    if (tab && tab.id) {
      try {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.tabs.sendMessage(tab.id, { type: "MAYRA_COMMAND", command: cmd });
      } catch {
        // Tab may still be loading
      }
    }
  } else if (appId === "facebook") {
    const op = cmd.operation;
    const payload = cmd.payload || {};
    if (op === "search_profile" || op === "search_facebook") {
      const q = encodeURIComponent(String(payload.query || ""));
      const targetUrl =
        op === "search_profile"
          ? `https://www.facebook.com/search/people/?q=${q}`
          : `https://www.facebook.com/search/top/?q=${q}`;
      const tab = await findOrOpenTab(["https://www.facebook.com"], targetUrl);
      if (tab && tab.id) {
        await chrome.tabs.update(tab.id, { active: true });
        try {
          await chrome.tabs.sendMessage(tab.id, { type: "MAYRA_COMMAND", command: cmd });
        } catch {
          await chrome.tabs.update(tab.id, { url: targetUrl });
        }
      }
      return;
    }

    if (op === "open_profile" && typeof payload.url === "string" && payload.url.startsWith("https://www.facebook.com/")) {
      const tab = await findOrOpenTab(["https://www.facebook.com"], payload.url);
      if (tab && tab.id) {
        await chrome.tabs.update(tab.id, { url: payload.url, active: true });
      }
      return;
    }

    const tab = await findOrOpenTab(["https://www.facebook.com"], "https://www.facebook.com/");
    if (tab && tab.id) {
      try {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.tabs.sendMessage(tab.id, { type: "MAYRA_COMMAND", command: cmd });
      } catch {
        // ignore if loading
      }
    }
  }
}

async function pollCommands() {
  const { serverUrl, bridgeToken } = await getConfig();
  if (!serverUrl || !bridgeToken) return;
  try {
    const res = await fetch(`${serverUrl}/api/apps/commands?consume=true`, {
      headers: { "X-Mayra-Bridge-Token": bridgeToken },
    });
    if (!res.ok) return;
    const data = await res.json();
    const commands = Array.isArray(data?.commands) ? data.commands : [];
    for (const cmd of commands) {
      await dispatchCommandToTab(cmd);
    }
  } catch {
    // Silent retry next cycle
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "BRIDGE_SNAPSHOT") {
    postBridge(message.payload)
      .then((res) => sendResponse({ ok: Boolean(res) }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "NEW_INCOMING_MESSAGE" && message.payload) {
    reportIncomingMessengerText(message.payload)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "FORCE_SYNC_ALL") {
    (async () => {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (!tab.id || !tab.url) continue;
        if (
          tab.url.startsWith("https://www.messenger.com") ||
          tab.url.startsWith("https://www.facebook.com")
        ) {
          chrome.tabs.sendMessage(tab.id, { type: "MAYRA_COMMAND", command: { operation: "inspect" } }).catch(() => {});
        }
      }
      await pollCommands();
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});

chrome.alarms.create("mayraPoll", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "mayraPoll") {
    pollCommands();
  }
});

setInterval(pollCommands, 3000);
