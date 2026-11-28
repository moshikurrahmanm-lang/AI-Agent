(() => {
  let lastSnapshotJson = "";

  function isFacebookMessagesPage() {
    return window.location.pathname.startsWith("/messages");
  }

  function scrapeFacebookState() {
    const title = document.title || "Facebook";
    const url = window.location.href;
    const h1 = (document.querySelector('[role="main"] h1')?.textContent || "").trim();

    // Scrape search results if on /search/
    const searchResults = [];
    if (url.includes("/search/")) {
      const seenUrls = new Set();
      const cards = document.querySelectorAll('[role="main"] [role="article"], [role="main"] a[role="link"]');
      for (const card of cards) {
        if (searchResults.length >= 10) break;
        const linkEl = card.matches("a[href]") ? card : card.querySelector("a[href]");
        const rawHref = linkEl?.getAttribute("href") || "";
        if (!rawHref) continue;
        const cleanHref = rawHref.startsWith("http")
          ? rawHref
          : `https://www.facebook.com${rawHref}`;
        if (
          !cleanHref.startsWith("https://www.facebook.com/") ||
          cleanHref.includes("/search/") ||
          cleanHref.includes("/photo") ||
          cleanHref.includes("/watch") ||
          seenUrls.has(cleanHref)
        ) {
          continue;
        }
        const textLines = (card.innerText || linkEl?.textContent || "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        const profileName = textLines[0]?.slice(0, 80);
        if (!profileName || profileName.length < 2) continue;

        seenUrls.add(cleanHref);
        searchResults.push({
          name: profileName,
          url: cleanHref.split("&__tn__")[0],
          subtitle: textLines.slice(1, 3).join(" · ").slice(0, 140),
        });
      }
    }

    // Scrape visible profile / friends clues when viewing a profile
    const mainText = (document.querySelector('[role="main"]')?.innerText || "").slice(0, 4000);
    const friendCountMatch = mainText.match(/(\d[\d,.]*[KkMm]?)\s+(?:friends|বন্ধু)/i);
    const friendsCount = friendCountMatch ? friendCountMatch[1] : undefined;

    // Top visible post snippets
    const posts = [];
    const articles = document.querySelectorAll('[role="main"] [role="article"]');
    for (const art of articles) {
      if (posts.length >= 5) break;
      const snippet = (art.innerText || "").replace(/\s+/g, " ").trim().slice(0, 180);
      if (snippet) posts.push(snippet);
    }

    return {
      appId: "facebook",
      name: "Facebook (Live Tab)",
      status: document.visibilityState === "visible" ? "open" : "minimized",
      accountLabel: h1 || title.replace(/\s*\|\s*Facebook$/i, ""),
      summary:
        searchResults.length > 0
          ? `Found ${searchResults.length} Facebook results on current page`
          : `${h1 || title}${friendsCount ? ` · ${friendsCount} friends` : ""}`,
      details: {
        currentUrl: url,
        pageTitle: title,
        ...(friendsCount ? { friendsVisible: friendsCount } : {}),
        ...(searchResults.length > 0
          ? { searchResults: searchResults.map((r) => `${r.name} (${r.url})`) }
          : {}),
        ...(posts.length > 0 ? { visiblePosts: posts.slice(0, 3) } : {}),
      },
      facebookSnapshot: {
        currentUrl: url,
        pageTitle: title,
        heading: h1,
        friendsVisible: friendsCount,
        searchResults,
        visiblePosts: posts,
      },
    };
  }

  function pushSnapshot(force = false) {
    if (isFacebookMessagesPage()) return;
    const payload = scrapeFacebookState();
    const sig = JSON.stringify({
      u: payload.details.currentUrl,
      s: payload.facebookSnapshot.searchResults,
      h: payload.facebookSnapshot.heading,
      f: payload.facebookSnapshot.friendsVisible,
    });
    if (!force && sig === lastSnapshotJson) return;
    lastSnapshotJson = sig;
    chrome.runtime.sendMessage({ type: "BRIDGE_SNAPSHOT", payload }).catch(() => {});
  }

  async function humanSearchFacebook(query, searchType = "people") {
    const searchInput =
      document.querySelector('input[type="search"]') ||
      document.querySelector('input[aria-label*="Search Facebook" i]') ||
      document.querySelector('input[placeholder*="Search Facebook" i]');

    if (searchInput) {
      searchInput.focus();
      searchInput.value = "";
      document.execCommand("insertText", false, query);
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
      searchInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }),
      );
      await new Promise((r) => setTimeout(r, 1800));
      if (searchType === "people" && !window.location.href.includes("/search/people")) {
        window.location.href = `https://www.facebook.com/search/people/?q=${encodeURIComponent(query)}`;
      }
      setTimeout(() => pushSnapshot(true), 1200);
      return true;
    }

    const pathPart = searchType === "people" ? "people" : "top";
    window.location.href = `https://www.facebook.com/search/${pathPart}/?q=${encodeURIComponent(query)}`;
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== "MAYRA_COMMAND") return false;
    const cmd = msg.command || {};
    const op = cmd.operation;
    const payload = cmd.payload || {};

    (async () => {
      if ((op === "search_profile" || op === "search_facebook") && payload.query) {
        const searchType = op === "search_profile" ? "people" : payload.searchType || "top";
        await humanSearchFacebook(String(payload.query), searchType);
        sendResponse({ ok: true });
      } else {
        pushSnapshot(true);
        sendResponse({ ok: true });
      }
    })();
    return true;
  });

  setTimeout(() => pushSnapshot(true), 1800);
  setInterval(() => pushSnapshot(false), 4000);
})();
