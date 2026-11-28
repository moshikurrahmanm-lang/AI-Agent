document.addEventListener("DOMContentLoaded", async () => {
  const serverInput = document.getElementById("serverUrl");
  const tokenInput = document.getElementById("bridgeToken");
  const statusEl = document.getElementById("status");
  const saveBtn = document.getElementById("saveBtn");
  const syncBtn = document.getElementById("syncBtn");

  let defaults = {};
  try {
    const resp = await fetch(chrome.runtime.getURL("config.json"));
    if (resp.ok) defaults = await resp.json();
  } catch {
    defaults = {};
  }

  const stored = await chrome.storage.local.get(["serverUrl", "bridgeToken"]);
  serverInput.value = stored.serverUrl || defaults.serverUrl || "";
  tokenInput.value = stored.bridgeToken || defaults.bridgeToken || "";

  saveBtn.addEventListener("click", async () => {
    const serverUrl = serverInput.value.trim().replace(/\/+$/, "");
    const bridgeToken = tokenInput.value.trim();
    await chrome.storage.local.set({ serverUrl, bridgeToken });
    statusEl.textContent = "Saved! Syncing open tabs...";
    chrome.runtime.sendMessage({ type: "FORCE_SYNC_ALL" }, () => {
      statusEl.textContent = "Connected & synced.";
    });
  });

  syncBtn.addEventListener("click", () => {
    statusEl.textContent = "Syncing Messenger & Facebook tabs...";
    chrome.runtime.sendMessage({ type: "FORCE_SYNC_ALL" }, () => {
      statusEl.textContent = "Sync triggered! Check Mayra Apps Center.";
    });
  });
});
