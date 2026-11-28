const TARGET_SYNONYMS: Array<{ action: string; keywords: string[] }> = [
  {
    action: "mute",
    keywords: ["mute", "unmute", "volume", "sound", "audio", "মিউট", "আনমিউট", "সাউন্ড", "আওয়াজ", "চুপ", "म्यूट"],
  },
  {
    action: "keyboard",
    keywords: ["keyboard", "type", "input", "write", "textbox", "কিবোর্ড", "টাইপ", "লিখো", "লেখা"],
  },
  {
    action: "send",
    keywords: ["send", "submit", "সেন্ড", "পাঠাও", "সাবমিট", "भेजो"],
  },
  {
    action: "news",
    keywords: ["news", "headlines", "খবর", "নিউজ", "সংবাদ", "समाचार"],
  },
  {
    action: "youtube",
    keywords: ["youtube", "video", "music", "song", "ইউটিউব", "গান", "ভিডিও"],
  },
  {
    action: "inbox",
    keywords: ["inbox", "messages", "messenger", "facebook", "auto reply", "ইনবক্স", "মেসেজ", "মেসেঞ্জার", "ফেসবুক"],
  },
  {
    action: "auto-reply-toggle",
    keywords: ["auto-reply", "auto reply", "অটো রিপ্লাই"],
  },
  {
    action: "approve-reply",
    keywords: ["approve", "permission", "allow reply", "পারমিশন", "রিপ্লাই দাও", "হ্যাঁ পাঠাও"],
  },
  {
    action: "reject-reply",
    keywords: ["reject", "dismiss", "ignore", "বাতিল", "বাদ দাও"],
  },
  {
    action: "clear",
    keywords: ["clear", "delete", "trash", "history", "ক্লিয়ার", "মুছো", "ডিলিট", "হিস্ট্রি", "সাফ"],
  },
  {
    action: "language",
    keywords: ["language", "lang", "bengali", "bangla", "english", "hindi", "ভাষা", "বাংলা", "ইংরেজি", "হিন্দি"],
  },
  {
    action: "session-toggle",
    keywords: ["start", "stop", "end", "mic", "microphone", "session", "listen", "শুরু", "বন্ধ", "মাইক", "সেশন", "স্টার্ট", "স্টপ"],
  },
  {
    action: "brain",
    keywords: ["brain", "skills", "learn", "self learn", "ব্রেইন", "শেখো", "স্কিল", "মেধা"],
  },
  {
    action: "apps",
    keywords: ["apps", "window", "windows", "app manager", "অ্যাপস", "অ্যাপ", "ম্যানেজার"],
  },
  {
    action: "image",
    keywords: ["image", "picture", "photo", "draw", "ছবি", "ইমেজ", "ড্র"],
  },
  {
    action: "code",
    keywords: ["code", "coding", "program", "script", "কোড", "কোডিং", "প্রোগ্রাম"],
  },
  {
    action: "screen",
    keywords: ["screen", "display", "vision", "monitor", "taskbar", "ডিসপ্লে", "স্ক্রিন", "টাস্কবার"],
  },
  {
    action: "screen-share-toggle",
    keywords: ["share screen", "share display", "স্ক্রিন শেয়ার", "ডিসপ্লে শেয়ার"],
  },
  {
    action: "analyze-screen",
    keywords: ["analyze screen", "inspect screen", "স্ক্রিন দেখো", "ডিসপ্লে দেখো"],
  },
  {
    action: "permission-mode-toggle",
    keywords: ["permission mode", "permission guard", "পারমিশন মোড"],
  },
  {
    action: "approve-action",
    keywords: ["approve action", "confirm action", "অনুমতি দিন", "পারমিশন দিলাম"],
  },
  {
    action: "deny-action",
    keywords: ["deny action", "cancel action", "বাতিল করো"],
  },
  {
    action: "close",
    keywords: ["close", "dismiss", "cancel", "বন্ধ করো", "কেটে দাও"],
  },
];

function isElementVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function matchYouTubeItemNumber(cleanTarget: string): number | null {
  if (/(^|\s)(1|১|first|প্রথম)(\s|$)|song\s*1|গান\s*১/.test(cleanTarget)) return 1;
  if (/(^|\s)(2|২|second|দ্বিতীয়|দ্বিতীয়)(\s|$)|song\s*2|গান\s*২/.test(cleanTarget)) return 2;
  if (/(^|\s)(3|৩|third|তৃতীয়|তৃতীয়)(\s|$)|song\s*3|গান\s*৩/.test(cleanTarget)) return 3;
  if (/(^|\s)(4|৪|fourth|চতুর্থ)(\s|$)|song\s*4|গান\s*৪/.test(cleanTarget)) return 4;
  if (/(^|\s)(5|৫|fifth|পঞ্চম)(\s|$)|song\s*5|গান\s*৫/.test(cleanTarget)) return 5;
  return null;
}

export function resolveElementTarget(
  target?: string,
  xPercent?: number,
  yPercent?: number,
): { element: HTMLElement | null; x: number; y: number; label: string } {
  const cleanTarget = (target || "").toLowerCase().trim();

  // 1. Coordinate-based lookup if x/y provided without specific label
  if (typeof xPercent === "number" && typeof yPercent === "number" && !cleanTarget) {
    const px = Math.min(Math.max(xPercent, 0), 100) * (window.innerWidth / 100);
    const py = Math.min(Math.max(yPercent, 0), 100) * (window.innerHeight / 100);
    const hit = document.elementFromPoint(px, py) as HTMLElement | null;
    return {
      element: hit,
      x: px,
      y: py,
      label: hit?.getAttribute("aria-label") || hit?.getAttribute("title") || hit?.innerText?.trim() || "Position",
    };
  }

  // 2. YouTube numbered item match (e.g. "song 1", "১ নম্বর গান", "first video")
  if (cleanTarget) {
    const songIdx = matchYouTubeItemNumber(cleanTarget);
    if (songIdx !== null) {
      const el = document.querySelector<HTMLElement>(`[data-action="youtube-item-${songIdx}"]`);
      if (el && isElementVisible(el)) {
        const rect = el.getBoundingClientRect();
        return {
          element: el,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          label: el.getAttribute("title") || `Song #${songIdx}`,
        };
      }
    }

    // 3. Match known data-action attributes via synonym map
    for (const entry of TARGET_SYNONYMS) {
      if (entry.keywords.some((kw) => cleanTarget.includes(kw))) {
        const el = document.querySelector<HTMLElement>(`[data-action="${entry.action}"]`);
        if (el && isElementVisible(el)) {
          const rect = el.getBoundingClientRect();
          return {
            element: el,
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            label: el.getAttribute("title") || el.getAttribute("aria-label") || entry.action,
          };
        }
      }
    }

    // 4. Fuzzy search all visible interactive elements (including YouTube song titles)
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button, a, input, textarea, select, [role="button"], [tabindex]',
      ),
    ).filter(isElementVisible);

    for (const el of candidates) {
      const haystack = [
        el.getAttribute("data-action"),
        el.getAttribute("aria-label"),
        el.getAttribute("title"),
        el.getAttribute("placeholder"),
        el.textContent,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (haystack.includes(cleanTarget)) {
        const rect = el.getBoundingClientRect();
        return {
          element: el,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          label:
            el.getAttribute("title") ||
            el.getAttribute("aria-label") ||
            el.textContent?.trim().slice(0, 30) ||
            cleanTarget,
        };
      }
    }
  }

  // 5. Fallback to coordinate click or activeElement
  if (typeof xPercent === "number" && typeof yPercent === "number") {
    const px = Math.min(Math.max(xPercent, 0), 100) * (window.innerWidth / 100);
    const py = Math.min(Math.max(yPercent, 0), 100) * (window.innerHeight / 100);
    const hit = document.elementFromPoint(px, py) as HTMLElement | null;
    return { element: hit, x: px, y: py, label: target || "Click" };
  }

  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && isElementVisible(active)) {
    const rect = active.getBoundingClientRect();
    return {
      element: active,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      label: active.getAttribute("title") || "Focused element",
    };
  }

  return {
    element: null,
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
    label: target || "Click",
  };
}

export function triggerDomClick(el: HTMLElement | null, clientX: number, clientY: number): boolean {
  if (!el) return false;

  const eventInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX,
    clientY,
  };

  el.dispatchEvent(new MouseEvent("mousemove", eventInit));
  el.dispatchEvent(new MouseEvent("mousedown", eventInit));
  el.dispatchEvent(new MouseEvent("mouseup", eventInit));
  el.focus();
  el.click();
  return true;
}

export function setReactInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const valueSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (valueSetter) {
    valueSetter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

export function dispatchDomKey(keyName: string, targetEl?: HTMLElement | null): string {
  const el =
    targetEl ||
    (document.activeElement && document.activeElement !== document.body
      ? (document.activeElement as HTMLElement)
      : document.body);

  const normalizedKey =
    keyName.toLowerCase() === "enter" || keyName === "এন্টার"
      ? "Enter"
      : keyName.toLowerCase() === "escape" || keyName.toLowerCase() === "esc"
        ? "Escape"
        : keyName.toLowerCase() === "tab"
          ? "Tab"
          : keyName.toLowerCase() === "backspace"
            ? "Backspace"
            : keyName.toLowerCase() === "space"
              ? " "
              : keyName;

  const keyInit: KeyboardEventInit = {
    key: normalizedKey,
    code: normalizedKey === " " ? "Space" : normalizedKey,
    bubbles: true,
    cancelable: true,
  };

  el.dispatchEvent(new KeyboardEvent("keydown", keyInit));
  el.dispatchEvent(new KeyboardEvent("keypress", keyInit));
  el.dispatchEvent(new KeyboardEvent("keyup", keyInit));

  if (normalizedKey === "Tab") {
    const focusables = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(isElementVisible);
    const idx = focusables.indexOf(el);
    const next = focusables[(idx + 1) % Math.max(focusables.length, 1)];
    next?.focus();
  } else if (normalizedKey === "Enter") {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const form = el.closest("form");
      if (form) {
        form.requestSubmit();
      }
    } else if (el instanceof HTMLButtonElement || el.getAttribute("role") === "button") {
      el.click();
    }
  }

  return normalizedKey;
}

export function buildBrowserActionUrl(args: {
  actionType?: string;
  query?: string;
  target?: string;
}): string {
  const query = (args.query || "").trim();
  if (args.actionType === "youtube") {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  }
  if (args.actionType === "spotify") {
    return `https://open.spotify.com/search/${encodeURIComponent(query)}`;
  }
  if (args.actionType === "whatsapp") {
    const phone = (args.target || "").replace(/[^\d+]/g, "");
    return `https://web.whatsapp.com/send?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(query)}`;
  }
  let website = query.replace(/\s+/g, "").replace(/^https?:\/\//i, "");
  if (website && !website.includes(".")) {
    website += ".com";
  }
  return website ? `https://www.${website}` : "";
}

export function getElementCenterInfo(el: HTMLElement | null): {
  label: string;
  tag: string;
  x: number;
  y: number;
} | undefined {
  if (!el || el === document.body || !isElementVisible(el)) return undefined;
  const rect = el.getBoundingClientRect();
  return {
    label:
      el.getAttribute("title") ||
      el.getAttribute("aria-label") ||
      el.getAttribute("placeholder") ||
      el.textContent?.trim().slice(0, 40) ||
      el.tagName.toLowerCase(),
    tag: el.tagName.toLowerCase(),
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2),
  };
}

export function findEnterTargetInfo(): { label: string; x: number; y: number } | undefined {
  const sendEl = document.querySelector<HTMLElement>('[data-action="send"]');
  if (sendEl && isElementVisible(sendEl)) {
    const rect = sendEl.getBoundingClientRect();
    return {
      label: sendEl.getAttribute("title") || "Send / Enter",
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    };
  }
  const active = document.activeElement as HTMLElement | null;
  if (active && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
    const form = active.closest("form");
    const submitBtn = form?.querySelector<HTMLElement>('button[type="submit"]');
    if (submitBtn && isElementVisible(submitBtn)) {
      const rect = submitBtn.getBoundingClientRect();
      return {
        label: submitBtn.getAttribute("title") || submitBtn.textContent?.trim() || "Enter / Submit",
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
      };
    }
    const rect = active.getBoundingClientRect();
    return {
      label: "Active Input (Enter submits)",
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    };
  }
  return undefined;
}
