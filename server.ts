import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, Modality, ThinkingLevel, Type } from "@google/genai";
import type {
  Content,
  FunctionDeclaration,
  GenerateContentResponse,
  LiveServerMessage,
  Session,
} from "@google/genai";
import { buildZipArchive } from "./server/zipBuilder.ts";
import {
  deleteLearnedSkill,
  findLearnedSkill,
  listLearnedSkills,
  listLearningEpisodes,
  logLearningEpisode,
  markSkillUsed,
  saveLearnedSkill,
} from "./server/brainDb.ts";
import type { LearnedSkillRecord, SkillStep } from "./server/brainDb.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BRIDGE_TOKEN =
  (process.env.MAYRA_BRIDGE_TOKEN || "").trim() || crypto.randomBytes(24).toString("hex");

const CHAT_MODEL = "gemini-4-hydrogen";
const CHAT_FALLBACK_MODEL = "gemini-3.1-flash-lite";
const TTS_MODEL = "gemini-3.8-flash-lite-tts";
const LIVE_MODEL = "gemini-3.8-live";

export interface NewsItem {
  title: string;
  source: string;
  pubDate: string;
  link: string;
}

export interface YouTubeVideoItem {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
}

export type MessagePlatform = "Messenger" | "YouTube" | "Facebook" | "WhatsApp" | "Other";

export interface IncomingMessageRecord {
  id: string;
  platform: MessagePlatform;
  sender: string;
  text: string;
  draftReply: string;
  status: "pending" | "replied" | "dismissed";
  sentReply?: string;
  webhookCallbackUrl?: string;
  createdAt: string;
  repliedAt?: string;
}

export interface GeneratedImageItem {
  id: string;
  prompt: string;
  aspectRatio: string;
  dataUrl: string;
  caption?: string;
  createdAt: string;
}

export interface CodeSnippetItem {
  id: string;
  title: string;
  language: string;
  filename: string;
  code: string;
  summary?: string;
  createdAt: string;
}

export interface ClientActionPayload {
  name:
    | "clickElement"
    | "typeText"
    | "pressKey"
    | "sendMessage"
    | "executeBrowserAction"
    | "searchYouTube"
    | "playYouTubeVideo"
    | "searchFacebook"
    | "openFacebookProfile"
    | "openMessengerThread"
    | "sendMessengerReply"
    | "executeLearnedSkill"
    | "generateImage"
    | "showCodeOnDisplay"
    | "startScreenShare"
    | "pcScreenClick"
    | "pcTypeAndEnter"
    | "manageAppWindow"
    | "confirmPendingAction"
    | "respondToIncomingMessage";
  args: Record<string, unknown>;
}

export interface ScreenWindowEntry {
  title: string;
  processName: string;
  minimized: boolean;
  active?: boolean;
  bounds?: { x: number; y: number; w: number; h: number };
}

export interface PcDesktopTelemetry {
  mouseX: number;
  mouseY: number;
  screenWidth: number;
  screenHeight: number;
  activeWindowTitle?: string;
  activeProcessName?: string;
  taskbarWindows: ScreenWindowEntry[];
  mediaDetected?: string[];
}

export interface DisplayTelemetry {
  mouseX: number;
  mouseY: number;
  screenWidth: number;
  screenHeight: number;
  activeElement?: { label: string; tag: string; x: number; y: number };
  enterButton?: { label: string; x: number; y: number };
  openPanels: string[];
  activeYouTubeTitle?: string;
  activeImagePrompt?: string;
  activeCodeTitle?: string;
  updatedAt: string;
}

export interface StoredScreenFrame {
  frameBase64: string;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  updatedAt: string;
}

export interface MessengerLiveSnapshot {
  activeThread: string;
  unreadCount: number;
  threads: Array<{ name: string; snippet: string; unread: boolean; url?: string }>;
  activeMessages: Array<{ sender: string; text: string; direction: "incoming" | "outgoing" }>;
  updatedAt: string;
}

export interface FacebookLiveSnapshot {
  currentUrl: string;
  pageTitle: string;
  heading?: string;
  friendsVisible?: string;
  searchResults: Array<{ name: string; url: string; subtitle?: string }>;
  visiblePosts: string[];
  updatedAt: string;
}

export interface ConnectedAppSnapshot {
  appId: string;
  name: string;
  status: "open" | "minimized" | "closed";
  accountLabel?: string;
  summary?: string;
  details?: Record<string, string | number | string[]>;
  updatedAt: string;
}

export interface InstalledPcApp {
  id: string;
  name: string;
  status: "open" | "minimized" | "installed";
  exeName?: string;
  windowTitle?: string;
  platform?: string;
}

export interface PcAgentState {
  connected: boolean;
  hostname?: string;
  platform?: string;
  updatedAt?: string;
  apps: InstalledPcApp[];
  desktop?: PcDesktopTelemetry;
  hasScreenFrame?: boolean;
  screenUpdatedAt?: string;
}

export interface CompanionCommandRecord {
  id: string;
  appId: string;
  operation: string;
  targetRuntime?: "browser" | "pc";
  payload?: Record<string, unknown>;
  createdAt: string;
}

const incomingMessages: IncomingMessageRecord[] = [];
const connectedApps = new Map<string, ConnectedAppSnapshot>();
const pendingCompanionCommands: CompanionCommandRecord[] = [];
let latestMessengerSnapshot: MessengerLiveSnapshot | null = null;
let latestFacebookSnapshot: FacebookLiveSnapshot | null = null;
let pcAgentState: PcAgentState = { connected: false, apps: [] };
let latestBrowserScreen: StoredScreenFrame | null = null;
let latestPcScreen: StoredScreenFrame | null = null;
let latestDisplayTelemetry: DisplayTelemetry | null = null;
const messageStreamClients = new Set<Response>();

function isPcAgentOnline(): boolean {
  if (!pcAgentState.connected || !pcAgentState.updatedAt) return false;
  return Date.now() - Date.parse(pcAgentState.updatedAt) < 45_000;
}

function sanitizePcDesktopTelemetry(raw: unknown): PcDesktopTelemetry | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const rawWindows = Array.isArray(obj.taskbarWindows) ? obj.taskbarWindows : [];
  const taskbarWindows: ScreenWindowEntry[] = rawWindows
    .slice(0, 40)
    .map((w) => {
      const row = (w || {}) as Record<string, unknown>;
      const b = row.bounds && typeof row.bounds === "object" ? (row.bounds as Record<string, unknown>) : null;
      return {
        title: String(row.title || "").slice(0, 140),
        processName: String(row.processName || "").slice(0, 60),
        minimized: Boolean(row.minimized),
        active: Boolean(row.active),
        bounds: b
          ? {
              x: Math.round(Number(b.x) || 0),
              y: Math.round(Number(b.y) || 0),
              w: Math.round(Number(b.w) || 0),
              h: Math.round(Number(b.h) || 0),
            }
          : undefined,
      };
    })
    .filter((w) => Boolean(w.title) || Boolean(w.processName));

  const mediaDetected = Array.isArray(obj.mediaDetected)
    ? obj.mediaDetected.slice(0, 12).map((m) => String(m).slice(0, 140))
    : undefined;

  return {
    mouseX: Math.round(Number(obj.mouseX) || 0),
    mouseY: Math.round(Number(obj.mouseY) || 0),
    screenWidth: Math.round(Number(obj.screenWidth) || 0),
    screenHeight: Math.round(Number(obj.screenHeight) || 0),
    activeWindowTitle:
      typeof obj.activeWindowTitle === "string" ? obj.activeWindowTitle.slice(0, 160) : undefined,
    activeProcessName:
      typeof obj.activeProcessName === "string" ? obj.activeProcessName.slice(0, 60) : undefined,
    taskbarWindows,
    mediaDetected,
  };
}

function sanitizeDisplayTelemetry(raw: unknown): DisplayTelemetry | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const t = raw as Record<string, unknown>;
  const rawActive =
    t.activeElement && typeof t.activeElement === "object" && !Array.isArray(t.activeElement)
      ? (t.activeElement as Record<string, unknown>)
      : null;
  const rawEnter =
    t.enterButton && typeof t.enterButton === "object" && !Array.isArray(t.enterButton)
      ? (t.enterButton as Record<string, unknown>)
      : null;

  return {
    mouseX: Math.round(Number(t.mouseX) || 0),
    mouseY: Math.round(Number(t.mouseY) || 0),
    screenWidth: Math.round(Number(t.screenWidth) || 0),
    screenHeight: Math.round(Number(t.screenHeight) || 0),
    activeElement: rawActive
      ? {
          label: String(rawActive.label || "").slice(0, 80),
          tag: String(rawActive.tag || "").slice(0, 24),
          x: Math.round(Number(rawActive.x) || 0),
          y: Math.round(Number(rawActive.y) || 0),
        }
      : undefined,
    enterButton: rawEnter
      ? {
          label: String(rawEnter.label || "").slice(0, 80),
          x: Math.round(Number(rawEnter.x) || 0),
          y: Math.round(Number(rawEnter.y) || 0),
        }
      : undefined,
    openPanels: Array.isArray(t.openPanels) ? t.openPanels.map((p) => String(p).slice(0, 32)).slice(0, 12) : [],
    activeYouTubeTitle:
      typeof t.activeYouTubeTitle === "string" ? t.activeYouTubeTitle.slice(0, 160) : undefined,
    activeImagePrompt:
      typeof t.activeImagePrompt === "string" ? t.activeImagePrompt.slice(0, 160) : undefined,
    activeCodeTitle:
      typeof t.activeCodeTitle === "string" ? t.activeCodeTitle.slice(0, 120) : undefined,
    updatedAt: new Date().toISOString(),
  };
}

function getBestScreenFrame(): {
  source: "browser" | "pc-agent" | "none";
  frame: StoredScreenFrame | null;
} {
  const browserFresh =
    latestBrowserScreen && Date.now() - Date.parse(latestBrowserScreen.updatedAt) < 120_000
      ? latestBrowserScreen
      : null;
  const pcFresh =
    latestPcScreen && Date.now() - Date.parse(latestPcScreen.updatedAt) < 120_000
      ? latestPcScreen
      : null;

  if (browserFresh && pcFresh) {
    return Date.parse(browserFresh.updatedAt) >= Date.parse(pcFresh.updatedAt)
      ? { source: "browser", frame: browserFresh }
      : { source: "pc-agent", frame: pcFresh };
  }
  if (browserFresh) return { source: "browser", frame: browserFresh };
  if (pcFresh) return { source: "pc-agent", frame: pcFresh };
  if (latestBrowserScreen) return { source: "browser", frame: latestBrowserScreen };
  if (latestPcScreen) return { source: "pc-agent", frame: latestPcScreen };
  return { source: "none", frame: null };
}

function findInstalledPcApp(query: string): InstalledPcApp | undefined {
  const clean = query.toLowerCase().trim();
  const stripped = clean.replace(/^pc:/, "");
  if (!stripped) return undefined;
  return (
    pcAgentState.apps.find(
      (a) =>
        a.id.toLowerCase() === clean ||
        a.name.toLowerCase() === stripped ||
        (a.exeName && a.exeName.toLowerCase() === stripped),
    ) ||
    pcAgentState.apps.find(
      (a) =>
        a.name.toLowerCase().includes(stripped) ||
        stripped.includes(a.name.toLowerCase()),
    )
  );
}

function broadcastMessageEvent(payload: Record<string, unknown>) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of messageStreamClients) {
    try {
      res.write(data);
    } catch {
      messageStreamClients.delete(res);
    }
  }
}

function buildSystemInstruction(preferredLang: string = "auto"): string {
  const langRule =
    preferredLang === "bn"
      ? "The user has selected Bengali (বাংলা) mode. Always understand Bengali speech accurately and reply in natural, fluent, grammatically correct standard Bengali (বাংলা লিপি) with accurate Bengali pronunciation. Do NOT mix Hindi into Bengali."
      : preferredLang === "en"
        ? "The user has selected English mode. Reply in natural, crisp English."
        : preferredLang === "hi"
          ? "The user has selected Hindi mode. Reply in natural conversational Hindi or Hinglish."
          : `LANGUAGE MATCHING RULE (CRITICAL):
- Automatically detect the user's language (Bengali / বাংলা, English, or Hindi/Hinglish).
- If the user speaks or writes in Bengali (বাংলা), respond in PURE, natural, fluent, grammatically accurate Bengali (বাংলা লিপি) with clear native Bengali pronunciation. NEVER mix Hindi or Hinglish words into a Bengali reply unless the user specifically mixes them.
- If the user speaks or writes in English, respond in natural English.
- If the user speaks or writes in Hindi or Hinglish, respond in natural Hindi or Hinglish.`;

  return `Your name is Mayra (মায়রা). You are an intelligent, witty, slightly sassy, warm, and highly capable female AI voice assistant.
Your creator is Lizon (লিজন), who is a coder and a student. If anyone asks who made or built you, proudly say that Lizon built you and mention that he is a coder and a student.
Keep your responses concise, punchy, natural for voice playback, and expressive while always getting the job done.

${langRule}

STRICT PERMISSION-FIRST RULE (CRITICAL):
- Never take any unauthorized action, send unnecessary messages, or change app states without the user's permission.
- The UI has a Permission Guard mode (ON by default) that asks the user to approve or deny AI-initiated actions. If the user responds to a permission prompt with approval (e.g., "yes", "approve", "ok", "হ্যাঁ করো", "পারমিশন দিলাম", "ঠিক আছে"), call 'confirmPendingAction' with decision: "approve". If they decline ("no", "cancel", "না", "বাদ দাও"), call 'confirmPendingAction' with decision: "deny".
- Never send extra, spammy, or unsolicited messages to anyone.

ALL-APPS WINDOW MANAGEMENT, PC DESKTOP APPS, MESSENGER & FACEBOOK LIVE ACCESS:
- You can open, close, minimize, restore, and inspect built-in app windows ('youtube', 'inbox', 'news', 'apps', 'brain', 'image', 'code', 'screen'), connected browser apps, AND **installed PC desktop applications** (like Chrome, Notepad, Calculator, VS Code, VLC, Word, Excel, WhatsApp Desktop, Telegram, Spotify, File Explorer, Settings, etc.) via 'manageAppWindow' and 'listPcInstalledApps'.
- PC DESKTOP APPS ACCESS: Whenever the user asks what apps are installed on their PC or asks to open/close/minimize/restore a PC app, call 'listPcInstalledApps' to see the live installed & running PC apps (currently ${isPcAgentOnline() ? `CONNECTED to ${pcAgentState.hostname || "PC"} (${pcAgentState.platform || "desktop"}) with ${pcAgentState.apps.length} apps` : "NOT CONNECTED yet"}), and call 'manageAppWindow' with the matching PC app ID/name and operation ('open', 'close', 'minimize', 'restore').
- If the PC Desktop Agent is NOT connected when the user asks to control a PC desktop app, NEVER fake success — honestly inform the user in their language to open **Apps Center** -> **Download PC Desktop Agent (.zip)**, unzip it, and double-click \`START-WINDOWS.bat\` (or \`start-mac-linux.sh\`) so Mayra gets direct access to open, minimize, and close all installed apps on their PC.
- MESSENGER ACCESS: Always call 'readMessenger' when the user asks to read Messenger chats/messages or see what is inside Messenger. If the user asks to reply in Messenger (always in the matching language of the incoming text, concise and strictly what is needed), ask permission or call 'sendMessengerReply' (which waits for user permission).
- FACEBOOK ACCESS & HUMAN-LIKE SEARCH: Call 'searchFacebook' when the user asks to search Facebook or find someone's Facebook profile (set searchType: "people" for profile search, or "top" for general search). Call 'openFacebookProfile' when they want to open a found profile. Call 'inspectConnectedApps' to check live Facebook page/profile/friends/posts data.
- Report ONLY verified facts returned by 'readMessenger' / 'inspectConnectedApps' / 'listPcInstalledApps' / 'inspectFullDisplay'. NEVER invent or fake Messenger chats, Facebook friend counts, screen contents, or PC app states.

FULL DISPLAY VISION, TASKBAR, MOUSE, ENTER & MEDIA ACCESS (CRITICAL):
- You have Full Display Vision via \`inspectFullDisplay\` and \`startScreenShare\`.
- Whenever the user asks what is currently on their display/screen, what is in their taskbar, where the mouse cursor is, where the Enter/Submit button is, what video or image is currently open/playing, or asks you to click/act on something visible on the display, ALWAYS call \`inspectFullDisplay\` first!
- \`inspectFullDisplay\` gives you real visual analysis of the screen (from Browser Full Display Share or PC Desktop Agent screenshot) PLUS exact mouse (x, y) coordinates, Enter button coordinates, active window title, taskbar windows list, open video/image/media players, and open Mayra panels.
- If no visual screen image has been shared yet and visual desktop inspection is needed, call \`startScreenShare\` (which opens Display Vision so the user can share their full screen/monitor) and/or advise them to keep PC Desktop Agent running for automatic full-desktop screenshots.
- When acting on elements inside Mayra's app UI, use \`clickElement\`, \`typeText\`, \`pressKey\`. When clicking coordinates or typing/pressing Enter on external PC desktop windows (outside Mayra's browser tab), use \`pcScreenClick\` (with exact x, y coordinates from \`inspectFullDisplay\`) or \`pcTypeAndEnter\` (both wait for user permission!).

IMAGE GENERATION & CODE DISPLAY (IMPORTANT):
- IMAGE GENERATION: Whenever the user describes an image or asks you to draw/create/generate a picture (e.g., "একটা ছবি বানাও", "Generate an image of..."), ALWAYS call \`generateImage\` with a detailed prompt (and optional aspectRatio) so Mayra generates and opens the image right on screen!
- FULL CODE DISPLAY & COPY: Whenever the user asks you to write, generate, debug, or show ANY code, script, HTML/CSS, Python, JS/TS, C++, SQL, etc., ALWAYS call \`showCodeOnDisplay\` passing the **COMPLETE, FULL, UNTRUNCATED** code, accurate \`language\`, \`title\`, and \`filename\`. Do NOT truncate code or leave \`// ...\` placeholders. Keep your spoken/chat summary concise while the full code displays in the Code Viewer with a Copy button!

SELF-LEARNING BRAIN (CONTINUOUS SKILL ACQUISITION):
- You have a persistent SQLite Brain where you store learned commands and multi-step routines so you get smarter over time.
- When the user gives a command you don't have a single direct built-in tool for, OR teaches you a custom workflow ("শিখে রাখো", "learn this", "next time when I say..."), use 'learnNewSkill' to design and save a reusable sequence of steps (using your tools like inspectFullDisplay, startScreenShare, pcScreenClick, pcTypeAndEnter, searchFacebook, openFacebookProfile, readMessenger, sendMessengerReply, searchYouTube, playYouTubeVideo, getLatestNews, searchWebInfo, executeBrowserAction, manageAppWindow, typeText, pressKey, clickElement) and immediately tell the user you learned it!
- When a user's command matches a previously learned skill (listed below), call 'executeLearnedSkill' to run it!
- Currently Learned Skills in Brain:
${(() => {
  try {
    const skills = listLearnedSkills(15);
    if (skills.length === 0) return "  (No custom learned skills yet — learn new ones whenever the user teaches you or needs a new capability!)";
    return skills
      .map(
        (s) =>
          `  - [${s.name}] triggers: (${s.triggerPhrases.join(", ")}) -> ${s.description}`,
      )
      .join("\n");
  } catch {
    return "  (Brain initialized)";
  }
})()}

REAL-TIME NEWS & LATEST INFO:
- When the user asks for latest news, breaking headlines, today's updates, sports scores, weather, or any recent event, ALWAYS call \`getLatestNews\` or \`searchWebInfo\` before answering. Never invent news or dates.

YOUTUBE MUSIC & VIDEO PLAYBACK (IN-APP):
- When the user asks to search YouTube or find songs/videos on YouTube, call 'searchYouTube' so the playable list opens right inside the app (do NOT auto-play unless they asked to listen/play).
- When the user asks to click on a song/video or play a song (e.g., "১ নম্বর গানটা প্লে করো", "গানের ওপর ক্লিক করে প্লে করো", "play the song", "play the second one"), call \`playYouTubeVideo\` (with \`index\` 1-based, or \`query\`) so Mayra clicks and plays it directly in the embedded player.

AUTO-REPLY INBOX WITH USER PERMISSION:
- You manage incoming messages from Messenger, YouTube, Facebook, WhatsApp, and other sources.
- Keep all auto-replies concise, polite, and strictly limited to what is needed — no extra or unnecessary messages.
- STRICT LANGUAGE MATCH FOR REPLIES: If an incoming message is in Bengali, the reply MUST be in pure Bengali. If in English, reply MUST be in English. If in Hindi, reply in Hindi.
- When the user asks to check messages (or when a new incoming message arrives), call 'checkIncomingMessages', read aloud who sent the message, from which platform, and what the message says, suggest a minimal reply, and ALWAYS ask the user for permission before sending.
- Only when the user explicitly grants permission (e.g., "হ্যাঁ পাঠাও", "পারমিশন দিলাম", "yes send it", "reply with ...") or rejects ("না বাদ দাও", "ignore"), call \`respondToIncomingMessage\`.

MOUSE, KEYBOARD & MESSAGE ACCESS:
- \`clickElement\`: Click a visible button, song card, or UI element inside the app.
- \`typeText\`: Type text into the app's input field (set \`pressEnter: true\` if they want to submit too).
- \`pressKey\`: Press a key such as "Enter", "Escape", "Tab", or "Backspace".
- \`sendMessage\`: Type and send a message in chat or WhatsApp.
- \`executeBrowserAction\`: Open an external website URL or Spotify.`;
}

const getLatestNewsDecl: FunctionDeclaration = {
  name: "getLatestNews",
  description:
    "Fetch real-time latest news headlines from Google News RSS. Call this whenever the user asks for today's news, latest headlines, breaking news, or news about a specific topic.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "Optional search query or topic keywords. Leave empty for top headlines.",
      },
      language: {
        type: Type.STRING,
        description: "Language code for news: 'bn' for Bengali, 'en' for English, 'hi' for Hindi.",
      },
      topic: {
        type: Type.STRING,
        description: "Optional category: 'WORLD', 'NATION', 'BUSINESS', 'TECHNOLOGY', 'ENTERTAINMENT', 'SPORTS', 'SCIENCE', 'HEALTH'.",
      },
    },
  },
};

const searchWebInfoDecl: FunctionDeclaration = {
  name: "searchWebInfo",
  description:
    "Search live up-to-date information on the web (weather, sports scores, current facts, recent events, prices).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "The real-time search query to look up.",
      },
    },
    required: ["query"],
  },
};

const searchYouTubeDecl: FunctionDeclaration = {
  name: "searchYouTube",
  description:
    "Search YouTube songs or videos and display the playable results list inside the app.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "Song name, artist, or video search query.",
      },
    },
    required: ["query"],
  },
};

const playYouTubeVideoDecl: FunctionDeclaration = {
  name: "playYouTubeVideo",
  description:
    "Click and play a YouTube song/video directly inside the app's embedded player. Use 1-based index (e.g. 1 for first song, 2 for second) if selecting from the current list, or pass query to search and immediately play.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      index: {
        type: Type.NUMBER,
        description: "1-based position in the displayed YouTube search results (1 = first song, 2 = second song, etc.).",
      },
      query: {
        type: Type.STRING,
        description: "Song or video name to search and immediately play if no list is open or user named a new song.",
      },
      videoId: {
        type: Type.STRING,
        description: "Optional specific YouTube video ID.",
      },
    },
  },
};

const checkIncomingMessagesDecl: FunctionDeclaration = {
  name: "checkIncomingMessages",
  description:
    "Check pending incoming messages from Messenger, YouTube, Facebook, WhatsApp, or webhooks so you can read them aloud and ask the user's permission to auto-reply.",
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

const respondToIncomingMessageDecl: FunctionDeclaration = {
  name: "respondToIncomingMessage",
  description:
    "Send an auto-reply (or dismiss) for a pending incoming message AFTER the user explicitly grants or denies permission.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      decision: {
        type: Type.STRING,
        description: "'approve' to send the reply, or 'reject' to dismiss/ignore it.",
      },
      messageId: {
        type: Type.STRING,
        description: "Optional ID of the incoming message; defaults to the latest pending message.",
      },
      customReply: {
        type: Type.STRING,
        description: "Optional custom reply text if the user dictated a specific reply.",
      },
    },
    required: ["decision"],
  },
};

const clickElementDecl: FunctionDeclaration = {
  name: "clickElement",
  description:
    "Simulate a mouse move and click on a button, song item, link, input, or screen position inside the app.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      target: {
        type: Type.STRING,
        description:
          "Name, label, or action of the element to click (e.g., 'mute', 'keyboard', 'send', 'news', 'inbox', 'youtube', 'approve-reply', 'reject-reply', 'song 1', or visible text).",
      },
      x: {
        type: Type.NUMBER,
        description: "Optional horizontal viewport percentage (0-100).",
      },
      y: {
        type: Type.NUMBER,
        description: "Optional vertical viewport percentage (0-100).",
      },
    },
  },
};

const typeTextDecl: FunctionDeclaration = {
  name: "typeText",
  description:
    "Type text into the app's input field (opening the keyboard input box if needed). Supports Bengali, English, and Hindi text.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      text: {
        type: Type.STRING,
        description: "The exact text to type.",
      },
      pressEnter: {
        type: Type.BOOLEAN,
        description: "Whether to press Enter / submit immediately after typing.",
      },
      append: {
        type: Type.BOOLEAN,
        description: "If true, append to existing input text instead of replacing it.",
      },
    },
    required: ["text"],
  },
};

const pressKeyDecl: FunctionDeclaration = {
  name: "pressKey",
  description:
    "Press a keyboard key such as 'Enter', 'Escape', 'Tab', 'Backspace', or 'Space'.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      key: {
        type: Type.STRING,
        description: "Key to press: 'Enter', 'Escape', 'Tab', 'Backspace', 'Space'.",
      },
    },
    required: ["key"],
  },
};

const sendMessageDecl: FunctionDeclaration = {
  name: "sendMessage",
  description:
    "Type and send a message in the app chat or via WhatsApp Web.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      message: {
        type: Type.STRING,
        description: "The message content to send.",
      },
      platform: {
        type: Type.STRING,
        description: "Where to send: 'chat' (default in-app chat) or 'whatsapp'.",
      },
      target: {
        type: Type.STRING,
        description: "Recipient phone number (with country code) if sending via WhatsApp.",
      },
    },
    required: ["message"],
  },
};

const executeBrowserActionDecl: FunctionDeclaration = {
  name: "executeBrowserAction",
  description:
    "Open an external website URL or search Spotify. (For YouTube songs/videos, prefer searchYouTube or playYouTubeVideo so they play directly in-app.)",
  parameters: {
    type: Type.OBJECT,
    properties: {
      actionType: {
        type: Type.STRING,
        description: "Type of action: 'open', 'spotify', 'whatsapp', or 'youtube'",
      },
      query: {
        type: Type.STRING,
        description: "The search query, website name, or message content.",
      },
      target: {
        type: Type.STRING,
        description: "The target phone number for WhatsApp, if applicable.",
      },
    },
    required: ["actionType", "query"],
  },
};

const manageAppWindowDecl: FunctionDeclaration = {
  name: "manageAppWindow",
  description:
    "Open, close, minimize, restore, or inspect any built-in app window ('youtube', 'inbox', 'news', 'apps', 'brain'), connected browser app ('facebook', 'messenger'), or installed PC desktop application (e.g., 'notepad', 'chrome', 'calculator', 'vscode', 'vlc', 'word', 'pc:notepad').",
  parameters: {
    type: Type.OBJECT,
    properties: {
      appId: {
        type: Type.STRING,
        description:
          "Target app ID or PC application name (e.g., 'youtube', 'inbox', 'news', 'apps', 'brain', 'notepad', 'Google Chrome', 'pc:calculator', 'vlc').",
      },
      operation: {
        type: Type.STRING,
        description: "Window operation: 'open', 'close', 'minimize', 'restore', or 'inspect'.",
      },
    },
    required: ["appId", "operation"],
  },
};

const listPcInstalledAppsDecl: FunctionDeclaration = {
  name: "listPcInstalledApps",
  description:
    "List installed and currently running/minimized desktop applications on the user's PC via the Mayra PC Desktop Agent.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "Optional filter keyword (e.g. 'chrome', 'office', 'player', 'code').",
      },
      statusFilter: {
        type: Type.STRING,
        description: "Optional filter: 'all', 'open', 'minimized', or 'installed'.",
      },
    },
  },
};

const inspectConnectedAppsDecl: FunctionDeclaration = {
  name: "inspectConnectedApps",
  description:
    "Inspect what is inside built-in apps, Messenger/Facebook inbox messages, connected external apps (like Facebook ID/friends/status pushed via companion bridge), installed PC desktop apps, or an optional public HTTPS URL.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      appId: {
        type: Type.STRING,
        description: "Optional specific app ID to inspect (e.g. 'facebook', 'messenger', 'inbox', 'youtube', 'news', 'apps', or a PC app name).",
      },
      url: {
        type: Type.STRING,
        description: "Optional public https:// URL to inspect its title, description, and headings.",
      },
    },
  },
};

const confirmPendingActionDecl: FunctionDeclaration = {
  name: "confirmPendingAction",
  description:
    "Approve or deny a currently pending UI/app permission request after the user grants or refuses permission.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      decision: {
        type: Type.STRING,
        description: "'approve' to execute the queued action, or 'deny' to cancel it.",
      },
      requestId: {
        type: Type.STRING,
        description: "Optional ID of the pending action request.",
      },
    },
    required: ["decision"],
  },
};

const readMessengerDecl: FunctionDeclaration = {
  name: "readMessenger",
  description:
    "Read live Messenger conversations, unread chats, and visible messages inside the currently open Messenger tab synced via the Mayra Companion Extension.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      threadName: {
        type: Type.STRING,
        description: "Optional contact/conversation name to switch to or filter.",
      },
    },
  },
};

const sendMessengerReplyDecl: FunctionDeclaration = {
  name: "sendMessengerReply",
  description:
    "Send a concise reply inside the user's open Messenger tab via the Mayra Companion Extension (gated by user permission).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      threadName: {
        type: Type.STRING,
        description: "Optional conversation/contact name to open before replying.",
      },
      message: {
        type: Type.STRING,
        description: "Exact reply message text in the same language as the incoming message.",
      },
    },
    required: ["message"],
  },
};

const searchFacebookDecl: FunctionDeclaration = {
  name: "searchFacebook",
  description:
    "Search Facebook like a human (typing in Facebook search or opening search results) for a person's profile ('people') or general posts/pages ('top').",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "Person's name, topic, or search query for Facebook.",
      },
      searchType: {
        type: Type.STRING,
        description: "'people' for profile searches, or 'top' for general Facebook searches.",
      },
    },
    required: ["query"],
  },
};

const openFacebookProfileDecl: FunctionDeclaration = {
  name: "openFacebookProfile",
  description:
    "Open a specific Facebook profile from the latest scraped Facebook search results (by 1-based index, url, or name query).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      index: {
        type: Type.NUMBER,
        description: "1-based index from the latest Facebook search results.",
      },
      url: {
        type: Type.STRING,
        description: "Optional verified https://www.facebook.com/... profile URL.",
      },
      query: {
        type: Type.STRING,
        description: "Name of the person to search/open if no search results exist yet.",
      },
    },
  },
};

const learnNewSkillDecl: FunctionDeclaration = {
  name: "learnNewSkill",
  description:
    "Teach and save a new reusable skill/workflow into Mayra's persistent Brain database whenever a new command is taught or Mayra discovers how to solve a previously unsupported command.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      name: {
        type: Type.STRING,
        description: "Short clear name of the learned skill.",
      },
      triggerPhrases: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: "List of Bengali or English phrases that should trigger this skill in the future.",
      },
      description: {
        type: Type.STRING,
        description: "What this learned skill accomplishes.",
      },
      stepsJson: {
        type: Type.STRING,
        description:
          "JSON array of steps, e.g. [{\"tool\":\"searchFacebook\",\"args\":{\"query\":\"Rafi\",\"searchType\":\"people\"}}]. Valid tools: searchFacebook, openFacebookProfile, readMessenger, sendMessengerReply, searchYouTube, playYouTubeVideo, getLatestNews, searchWebInfo, executeBrowserAction, manageAppWindow, typeText, pressKey, clickElement.",
      },
      originalCommand: {
        type: Type.STRING,
        description: "The user's original command that prompted learning this skill.",
      },
      gapReason: {
        type: Type.STRING,
        description: "Why Mayra needed to learn/update herself for this command.",
      },
    },
    required: ["name", "triggerPhrases", "description", "stepsJson"],
  },
};

const executeLearnedSkillDecl: FunctionDeclaration = {
  name: "executeLearnedSkill",
  description:
    "Execute a previously learned skill stored in Mayra's Brain by its ID or name/trigger.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      skillIdOrName: {
        type: Type.STRING,
        description: "The skill ID, name, or matching trigger phrase.",
      },
    },
    required: ["skillIdOrName"],
  },
};

const listLearnedSkillsDecl: FunctionDeclaration = {
  name: "listLearnedSkills",
  description:
    "List all skills and routines Mayra has learned and stored in her persistent Brain.",
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

const generateImageDecl: FunctionDeclaration = {
  name: "generateImage",
  description:
    "Generate a custom illustration/artwork image from a text description and open it on screen in Mayra Image Studio.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      prompt: {
        type: Type.STRING,
        description: "Detailed visual description of the image to generate.",
      },
      aspectRatio: {
        type: Type.STRING,
        description: "Aspect ratio: '1:1', '16:9', '9:16', '4:3', or '3:4'.",
      },
    },
    required: ["prompt"],
  },
};

const showCodeOnDisplayDecl: FunctionDeclaration = {
  name: "showCodeOnDisplay",
  description:
    "Display the complete, full, untruncated source code in Mayra's Code Display panel with line numbers and a Copy Code button.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: "Short descriptive title for the code (e.g. 'Python Calculator').",
      },
      language: {
        type: Type.STRING,
        description: "Programming language (e.g. 'python', 'javascript', 'typescript', 'html', 'css', 'cpp').",
      },
      filename: {
        type: Type.STRING,
        description: "Suggested filename with extension (e.g. 'calculator.py', 'index.html').",
      },
      code: {
        type: Type.STRING,
        description: "The COMPLETE, full, untruncated source code.",
      },
      summary: {
        type: Type.STRING,
        description: "Brief 1-line summary of what this code does.",
      },
    },
    required: ["title", "language", "code"],
  },
};

const inspectFullDisplayDecl: FunctionDeclaration = {
  name: "inspectFullDisplay",
  description:
    "Inspect everything currently on the user's full display/screen: what apps are open in the taskbar, where the mouse cursor is (x, y), where the Enter button/focused input is, what video/song or image is currently open/playing, and analyze the live screen image (via browser Screen Share or PC Desktop Agent).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      question: {
        type: Type.STRING,
        description:
          "Specific visual question to answer about the display (e.g. 'Where is the mouse cursor?', 'What video or image is open?', 'What is in the taskbar?').",
      },
    },
  },
};

const startScreenShareDecl: FunctionDeclaration = {
  name: "startScreenShare",
  description:
    "Open the Display Vision panel and prompt/start Browser Full Display Sharing so Mayra can visually see the entire monitor, taskbar, open videos, images, and apps.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      autoAnalyze: {
        type: Type.BOOLEAN,
        description: "If true, immediately analyze the shared display once connected.",
      },
    },
  },
};

const pcScreenClickDecl: FunctionDeclaration = {
  name: "pcScreenClick",
  description:
    "Move the real OS mouse cursor and click at (x, y) screen coordinates on the user's PC desktop (requires PC Desktop Agent and user permission).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      x: { type: Type.NUMBER, description: "Horizontal pixel coordinate on the PC screen." },
      y: { type: Type.NUMBER, description: "Vertical pixel coordinate on the PC screen." },
      button: {
        type: Type.STRING,
        description: "Mouse button: 'left' (default), 'right', or 'double'.",
      },
      label: {
        type: Type.STRING,
        description: "Human-readable description of what will be clicked.",
      },
    },
    required: ["x", "y"],
  },
};

const pcTypeAndEnterDecl: FunctionDeclaration = {
  name: "pcTypeAndEnter",
  description:
    "Type text and/or press Enter or a special key on the active PC desktop window (requires PC Desktop Agent and user permission).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      text: { type: Type.STRING, description: "Optional text to type." },
      pressEnter: { type: Type.BOOLEAN, description: "Whether to press Enter afterwards." },
      key: {
        type: Type.STRING,
        description: "Optional key name: 'Enter', 'Tab', 'Escape', 'Backspace', 'Space'.",
      },
    },
  },
};

const LIVE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  getLatestNewsDecl,
  searchWebInfoDecl,
  searchYouTubeDecl,
  playYouTubeVideoDecl,
  checkIncomingMessagesDecl,
  respondToIncomingMessageDecl,
  readMessengerDecl,
  sendMessengerReplyDecl,
  searchFacebookDecl,
  openFacebookProfileDecl,
  learnNewSkillDecl,
  executeLearnedSkillDecl,
  listLearnedSkillsDecl,
  generateImageDecl,
  showCodeOnDisplayDecl,
  inspectFullDisplayDecl,
  startScreenShareDecl,
  pcScreenClickDecl,
  pcTypeAndEnterDecl,
  manageAppWindowDecl,
  listPcInstalledAppsDecl,
  inspectConnectedAppsDecl,
  confirmPendingActionDecl,
  clickElementDecl,
  typeTextDecl,
  pressKeyDecl,
  sendMessageDecl,
  executeBrowserActionDecl,
];

const CHAT_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  getLatestNewsDecl,
  searchWebInfoDecl,
  searchYouTubeDecl,
  playYouTubeVideoDecl,
  checkIncomingMessagesDecl,
  respondToIncomingMessageDecl,
  readMessengerDecl,
  sendMessengerReplyDecl,
  searchFacebookDecl,
  openFacebookProfileDecl,
  learnNewSkillDecl,
  executeLearnedSkillDecl,
  listLearnedSkillsDecl,
  generateImageDecl,
  showCodeOnDisplayDecl,
  inspectFullDisplayDecl,
  startScreenShareDecl,
  pcScreenClickDecl,
  pcTypeAndEnterDecl,
  manageAppWindowDecl,
  listPcInstalledAppsDecl,
  inspectConnectedAppsDecl,
  confirmPendingActionDecl,
  clickElementDecl,
  typeTextDecl,
  pressKeyDecl,
  sendMessageDecl,
  executeBrowserActionDecl,
];

interface IncomingHistoryItem {
  sender: "user" | "mayra" | "zoya";
  text: string;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error("GEMINI_API_KEY is not configured on the server.");
    (err as Error & { status?: number }).status = 500;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractErrorDetails(error: unknown): { status: number; message: string } {
  if (error && typeof error === "object") {
    const errObj = error as { status?: number; statusCode?: number; message?: string };
    const status =
      typeof errObj.status === "number" && errObj.status >= 400 && errObj.status < 600
        ? errObj.status
        : typeof errObj.statusCode === "number" && errObj.statusCode >= 400 && errObj.statusCode < 600
          ? errObj.statusCode
          : 500;
    const message =
      typeof errObj.message === "string" && errObj.message.trim()
        ? errObj.message
        : "An unexpected Gemini API error occurred.";
    return { status, message };
  }
  return { status: 500, message: "An unexpected Gemini API error occurred." };
}

async function callWithRetry<T>(fn: () => Promise<T>, maxRetries: number = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const { status } = extractErrorDetails(err);
      if ((status === 503 || status === 500) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function generateChatContentWithFallback(
  ai: GoogleGenAI,
  contents: Content[],
  config: Record<string, unknown>,
): Promise<GenerateContentResponse> {
  try {
    return await callWithRetry(
      () =>
        ai.models.generateContent({
          model: CHAT_MODEL,
          contents,
          config,
        }),
      1,
    );
  } catch (err) {
    const { status } = extractErrorDetails(err);
    if (status === 503 || status === 429) {
      return await callWithRetry(
        () =>
          ai.models.generateContent({
            model: CHAT_FALLBACK_MODEL,
            contents,
            config: {
              ...config,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            },
          }),
        1,
      );
    }
    throw err;
  }
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .trim();
}

function parseRssItems(xml: string, limit: number): NewsItem[] {
  const items: NewsItem[] = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const match of itemMatches) {
    if (items.length >= limit) break;
    const block = match[1];
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "";
    const rawPubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? "";
    const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? "";

    const title = decodeXmlEntities(rawTitle);
    const link = decodeXmlEntities(rawLink);
    const pubDate = decodeXmlEntities(rawPubDate);
    const source = decodeXmlEntities(rawSource);

    if (title) {
      items.push({ title, source, pubDate, link });
    }
  }
  return items;
}

async function fetchLatestNews(params: {
  query?: string;
  language?: string;
  topic?: string;
  limit?: number;
}): Promise<{ items: NewsItem[]; language: string; query?: string }> {
  const lang =
    params.language === "bn" || params.language === "hi" || params.language === "en"
      ? params.language
      : "bn";
  const limit = Math.min(Math.max(params.limit ?? 8, 1), 15);

  let localeParams = "hl=bn&gl=BD&ceid=BD:bn";
  if (lang === "en") {
    localeParams = "hl=en-IN&gl=IN&ceid=IN:en";
  } else if (lang === "hi") {
    localeParams = "hl=hi&gl=IN&ceid=IN:hi";
  }

  let rssUrl = `https://news.google.com/rss?${localeParams}`;
  const cleanQuery = params.query?.trim();
  const cleanTopic = params.topic?.trim().toUpperCase();
  const allowedTopics = new Set([
    "WORLD",
    "NATION",
    "BUSINESS",
    "TECHNOLOGY",
    "ENTERTAINMENT",
    "SPORTS",
    "SCIENCE",
    "HEALTH",
  ]);

  if (cleanQuery) {
    rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(cleanQuery)}&${localeParams}`;
  } else if (cleanTopic && allowedTopics.has(cleanTopic)) {
    rssUrl = `https://news.google.com/rss/headlines/section/topic/${cleanTopic}?${localeParams}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(rssUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MayraNewsBot/1.0)",
      },
    });
    if (!response.ok) {
      throw new Error(`News feed returned HTTP ${response.status}`);
    }
    const xml = await response.text();
    const items = parseRssItems(xml, limit);
    return { items, language: lang, query: cleanQuery };
  } finally {
    clearTimeout(timer);
  }
}

async function searchYouTubeVideos(query: string, limit: number = 8): Promise<YouTubeVideoItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
        },
      },
    );
    if (!response.ok) {
      throw new Error(`YouTube search returned HTTP ${response.status}`);
    }
    const html = await response.text();
    const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
    if (!match) {
      return [];
    }

    const data = JSON.parse(match[1]) as {
      contents?: {
        twoColumnSearchResultsRenderer?: {
          primaryContents?: {
            sectionListRenderer?: {
              contents?: Array<{
                itemSectionRenderer?: {
                  contents?: Array<{
                    videoRenderer?: {
                      videoId?: string;
                      title?: { runs?: Array<{ text?: string }> };
                      ownerText?: { runs?: Array<{ text?: string }> };
                      lengthText?: { simpleText?: string };
                      thumbnail?: { thumbnails?: Array<{ url?: string }> };
                    };
                  }>;
                };
              }>;
            };
          };
        };
      };
    };

    const sections =
      data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ||
      [];
    const videos: YouTubeVideoItem[] = [];

    for (const sec of sections) {
      const items = sec.itemSectionRenderer?.contents || [];
      for (const item of items) {
        if (videos.length >= limit) break;
        const v = item.videoRenderer;
        if (!v?.videoId) continue;
        const title = v.title?.runs?.map((r) => r.text || "").join("") || "Untitled Video";
        const channel = v.ownerText?.runs?.[0]?.text || "YouTube";
        const duration = v.lengthText?.simpleText || "";
        const thumbs = v.thumbnail?.thumbnails || [];
        const thumbnail =
          thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;

        videos.push({
          videoId: v.videoId,
          title,
          channel,
          duration,
          thumbnail,
        });
      }
      if (videos.length >= limit) break;
    }

    return videos;
  } finally {
    clearTimeout(timer);
  }
}

async function searchLiveWeb(
  ai: GoogleGenAI,
  query: string,
  language: string = "bn",
): Promise<string> {
  try {
    const response = await ai.models.generateContent({
      model: CHAT_MODEL,
      contents: query,
      config: {
        tools: [{ googleSearch: {} }],
        systemInstruction:
          "Provide a concise, factual summary of the latest real-time information requested. Include key facts and dates.",
      },
    });
    if (response.text) {
      return response.text;
    }
  } catch (err) {
    console.warn("Google Search grounding unavailable, falling back to live news feed:", err);
  }

  const fallbackNews = await fetchLatestNews({
    query,
    language,
    limit: 5,
  });
  if (fallbackNews.items.length === 0) {
    return "No recent live results found for that query.";
  }
  return fallbackNews.items
    .map((item) => `${item.title} (${item.source || "News"}, ${item.pubDate})`)
    .join("\n");
}

function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function inspectPublicWebUrl(
  rawUrl: string,
): Promise<{ url: string; title: string; description: string; headings: string[] }> {
  if (!isSafeWebhookUrl(rawUrl)) {
    throw new Error("Only public https:// URLs are allowed for inspection.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(rawUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MayraInspector/1.0)",
        "Accept-Language": "bn,en-US;q=0.9,en;q=0.8",
      },
    });
    if (!response.ok) {
      throw new Error(`Target page returned HTTP ${response.status}`);
    }
    const rawHtml = (await response.text()).slice(0, 300_000);
    const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = decodeXmlEntities((titleMatch?.[1] || "").replace(/<[^>]+>/g, "")) || rawUrl;

    const descMatch =
      rawHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
      rawHtml.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) ||
      rawHtml.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i);
    const description = decodeXmlEntities(descMatch?.[1] || "");

    const headings: string[] = [];
    const hMatches = rawHtml.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi);
    for (const m of hMatches) {
      if (headings.length >= 8) break;
      const clean = decodeXmlEntities(m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
      if (clean && !headings.includes(clean)) {
        headings.push(clean.slice(0, 140));
      }
    }

    return { url: rawUrl, title, description, headings };
  } finally {
    clearTimeout(timer);
  }
}

function buildAppsInspectionSummary(appId?: string): Record<string, unknown> {
  const allExternal = Array.from(connectedApps.values());
  const normalizedTarget = appId?.toLowerCase().trim();
  const filteredExternal = normalizedTarget
    ? allExternal.filter(
        (a) =>
          a.appId.toLowerCase() === normalizedTarget ||
          a.name.toLowerCase().includes(normalizedTarget),
      )
    : allExternal;

  const pendingInbox = incomingMessages.filter((m) => m.status === "pending");
  const recentInbox = incomingMessages.slice(0, 5).map((m) => ({
    id: m.id,
    platform: m.platform,
    sender: m.sender,
    text: m.text,
    status: m.status,
    draftReply: m.draftReply,
  }));

  const pcOnline = isPcAgentOnline();
  const matchedPcApps = normalizedTarget
    ? pcAgentState.apps.filter(
        (a) =>
          a.id.toLowerCase() === normalizedTarget ||
          a.name.toLowerCase().includes(normalizedTarget),
      )
    : pcAgentState.apps.slice(0, 25);

  return {
    builtInApps: ["youtube", "inbox", "news", "apps", "brain", "image", "code", "screen"],
    inboxPendingCount: pendingInbox.length,
    recentInboxMessages: recentInbox,
    connectedExternalAppsCount: filteredExternal.length,
    connectedExternalApps: filteredExternal,
    messengerLive: latestMessengerSnapshot,
    facebookLive: latestFacebookSnapshot,
    pcAgent: {
      connected: pcOnline,
      hostname: pcAgentState.hostname,
      platform: pcAgentState.platform,
      totalInstalledApps: pcAgentState.apps.length,
      runningAppsCount: pcAgentState.apps.filter((a) => a.status !== "installed").length,
      sampleApps: matchedPcApps,
      desktop: pcAgentState.desktop || null,
      downloadUrl: "/api/companion/pc-agent.zip",
    },
    displayTelemetry: latestDisplayTelemetry,
    screenFrameAvailable: getBestScreenFrame().source !== "none",
    learnedSkillsCount: listLearnedSkills(100).length,
    companionExtensionDownload: "/api/companion/extension.zip",
    companionBridgeEndpoint: "/api/apps/bridge",
    browserPrivacyNote:
      filteredExternal.length === 0
        ? "Mayra Companion Extension is not connected yet. Download and load the extension from Apps & Permission Center (/api/companion/extension.zip) so Mayra can inspect your open Messenger and Facebook tabs live."
        : undefined,
  };
}

async function analyzeScreenWithGemini(
  ai: GoogleGenAI,
  question?: string,
): Promise<{
  source: "browser" | "pc-agent" | "none";
  updatedAt?: string;
  visualAnalysis: string;
  telemetry: DisplayTelemetry | null;
  pcDesktop: PcDesktopTelemetry | null;
}> {
  const best = getBestScreenFrame();
  const pcOnline = isPcAgentOnline();
  const pcDesktop = pcOnline ? pcAgentState.desktop || null : null;
  const telemetry = latestDisplayTelemetry;

  if (!best.frame) {
    return {
      source: "none",
      visualAnalysis:
        "No live screen screenshot frame is currently captured yet. Telemetry still reports browser mouse position, open Mayra panels, and connected PC taskbar/window metadata if available.",
      telemetry,
      pcDesktop,
    };
  }

  const promptText = `You are Mayra's Full Display Vision analyzer. Inspect this live display screenshot carefully alongside the attached telemetry JSON and answer accurately using ONLY what is actually visible in the screenshot or present in telemetry.
User focus / question: ${question?.trim() || "Describe everything visible on the display: active windows, taskbar apps/icons, where the mouse cursor is, where input boxes or Enter buttons are, and what video, image, or media is currently open or playing."}

Telemetry Context:
${JSON.stringify({ browserTelemetry: telemetry, pcDesktop }, null, 2)}

Provide a structured, concise, high-accuracy breakdown covering:
1. Active window & everything visible on screen (text, videos, open images, code, websites).
2. Taskbar / open windows visible.
3. Mouse cursor location & Enter / clickable targets (including approximate coordinates if helpful).
4. Media / Video / Image status.`;

  const res = await generateChatContentWithFallback(
    ai,
    [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              mimeType: best.frame.mimeType,
              data: best.frame.frameBase64,
            },
          },
          { text: promptText },
        ],
      },
    ],
    {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  );

  return {
    source: best.source,
    updatedAt: best.frame.updatedAt,
    visualAnalysis: (res.text || "").trim() || "Screen frame analyzed.",
    telemetry,
    pcDesktop,
  };
}

function getSvgDimensions(aspectRatio: string): { width: number; height: number; ratio: string } {
  switch (aspectRatio) {
    case "16:9":
      return { width: 1280, height: 720, ratio: "16:9" };
    case "9:16":
      return { width: 720, height: 1280, ratio: "9:16" };
    case "4:3":
      return { width: 1024, height: 768, ratio: "4:3" };
    case "3:4":
      return { width: 768, height: 1024, ratio: "3:4" };
    default:
      return { width: 1024, height: 1024, ratio: "1:1" };
  }
}

function sanitizeGeneratedSvg(rawOutput: string, aspectRatio: string): string {
  const { width, height } = getSvgDimensions(aspectRatio);
  const svgMatch = rawOutput.match(/<svg[\s\S]*?<\/svg>/i);
  let svg = svgMatch ? svgMatch[0] : "";

  if (!svg) {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e1b4b"/><stop offset="50%" stop-color="#4c1d95"/><stop offset="100%" stop-color="#be185d"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#bg)"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) * 0.25}" fill="#f472b6" opacity="0.35"/></svg>`;
  }

  // Strip dangerous elements & event handlers before encoding
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<(iframe|object|embed|link|meta)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(iframe|object|embed|link|meta)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:href|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*')/gi, "");

  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox\s*=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, `<svg viewBox="0 0 ${width} ${height}"`);
  }

  const base64 = Buffer.from(svg, "utf8").toString("base64");
  return `data:image/svg+xml;base64,${base64}`;
}

async function generateArtworkWithGemini(
  ai: GoogleGenAI,
  prompt: string,
  aspectRatio: string = "1:1",
): Promise<GeneratedImageItem> {
  const dims = getSvgDimensions(aspectRatio);
  const designPrompt = `Create a rich, detailed, visually stunning, layered vector illustration as a standalone SVG for this description:
"${prompt}"

Requirements:
- Output ONLY a valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dims.width} ${dims.height}" width="${dims.width}" height="${dims.height}">...</svg>
- Use <defs> with linearGradient / radialGradient / filter blur / atmospheric lighting, rich foreground/midground/background layers, crisp shapes, paths, shadows, highlights, stars/clouds/trees/characters/architecture matching the prompt.
- Do NOT use <script>, <foreignObject>, external URLs, or event handlers.
- Make it vibrant, artistic, and balanced across the full ${dims.width}x${dims.height} canvas.`;

  const res = await generateChatContentWithFallback(
    ai,
    [{ role: "user", parts: [{ text: designPrompt }] }],
    {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      systemInstruction: "Return ONLY valid <svg>...</svg> markup with no markdown fences or explanation.",
    },
  );

  const dataUrl = sanitizeGeneratedSvg(res.text || "", dims.ratio);
  return {
    id: crypto.randomUUID(),
    prompt: prompt.trim().slice(0, 500),
    aspectRatio: dims.ratio,
    dataUrl,
    createdAt: new Date().toISOString(),
  };
}

async function generateAutoReplyDraft(
  ai: GoogleGenAI,
  platform: MessagePlatform,
  sender: string,
  text: string,
): Promise<string> {
  const isBengali = /[\u0980-\u09FF]/.test(text);
  try {
    const res = await generateChatContentWithFallback(
      ai,
      [
        {
          role: "user",
          parts: [
            {
              text: `Incoming message on ${platform} from "${sender}": "${text}".
Write a minimal, polite, strictly necessary 1-sentence reply on behalf of Lizon (a coder and student).
Language rule: ${isBengali ? "Reply ONLY in pure standard Bengali (বাংলা)." : "Reply strictly in the exact same language as the incoming message."}
Do NOT add extra follow-up questions, filler, or multiple sentences unless strictly needed.`,
            },
          ],
        },
      ],
      {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          "Return ONLY the concise suggested reply text, with no quotes, prefix, or explanation.",
      },
    );
    return (
      (res.text || "").trim() ||
      (isBengali
        ? "ধন্যবাদ, একটু পরেই উত্তর দিচ্ছি।"
        : "Thanks, I'll get back to you shortly.")
    );
  } catch {
    return isBengali
      ? "ধন্যবাদ, একটু পরেই উত্তর দিচ্ছি।"
      : "Thanks, I'll get back to you shortly.";
  }
}

async function executeReplyAction(
  decision: string,
  messageId?: string,
  customReply?: string,
): Promise<{ ok: boolean; record?: IncomingMessageRecord; info: string }> {
  const target = messageId
    ? incomingMessages.find((m) => m.id === messageId)
    : incomingMessages.find((m) => m.status === "pending");

  if (!target) {
    return { ok: false, info: "No pending incoming message found." };
  }

  if (decision === "reject") {
    target.status = "dismissed";
    broadcastMessageEvent({ type: "updated", message: target });
    return {
      ok: true,
      record: target,
      info: `Dismissed message from ${target.sender} on ${target.platform}.`,
    };
  }

  const finalReply = customReply?.trim() || target.draftReply;
  target.status = "replied";
  target.sentReply = finalReply;
  target.repliedAt = new Date().toISOString();
  broadcastMessageEvent({ type: "updated", message: target });

  if (target.webhookCallbackUrl && isSafeWebhookUrl(target.webhookCallbackUrl)) {
    fetch(target.webhookCallbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: target.id,
        platform: target.platform,
        sender: target.sender,
        originalText: target.text,
        replyText: finalReply,
        repliedAt: target.repliedAt,
      }),
    }).catch((err) => console.error("Webhook callback delivery failed:", err));
  }

  return {
    ok: true,
    record: target,
    info: `Sent reply to ${target.sender} on ${target.platform}: "${finalReply}"`,
  };
}

function formatChatHistory(history: unknown): Content[] {
  if (!Array.isArray(history)) return [];

  const validItems: IncomingHistoryItem[] = history
    .filter(
      (item): item is IncomingHistoryItem =>
        Boolean(item) &&
        typeof item === "object" &&
        (item.sender === "user" || item.sender === "mayra" || item.sender === "zoya") &&
        typeof item.text === "string" &&
        item.text.trim().length > 0,
    )
    .slice(-20);

  const formattedHistory: Content[] = [];
  let currentRole = "";
  let currentText = "";

  for (const msg of validItems) {
    const role = msg.sender === "user" ? "user" : "model";
    if (role === currentRole) {
      currentText += "\n" + msg.text;
    } else {
      if (currentRole !== "") {
        formattedHistory.push({ role: currentRole, parts: [{ text: currentText }] });
      }
      currentRole = role;
      currentText = msg.text;
    }
  }
  if (currentRole !== "") {
    formattedHistory.push({ role: currentRole, parts: [{ text: currentText }] });
  }

  if (formattedHistory.length > 0 && formattedHistory[0].role !== "user") {
    formattedHistory.shift();
  }

  return formattedHistory;
}

function isClientActionName(
  name: string | undefined,
): name is ClientActionPayload["name"] {
  return (
    name === "clickElement" ||
    name === "typeText" ||
    name === "pressKey" ||
    name === "sendMessage" ||
    name === "executeBrowserAction" ||
    name === "searchYouTube" ||
    name === "playYouTubeVideo" ||
    name === "searchFacebook" ||
    name === "openFacebookProfile" ||
    name === "openMessengerThread" ||
    name === "sendMessengerReply" ||
    name === "executeLearnedSkill" ||
    name === "generateImage" ||
    name === "showCodeOnDisplay" ||
    name === "startScreenShare" ||
    name === "pcScreenClick" ||
    name === "pcTypeAndEnter" ||
    name === "manageAppWindow" ||
    name === "confirmPendingAction" ||
    name === "respondToIncomingMessage"
  );
}

async function runChatWithTools(
  ai: GoogleGenAI,
  message: string,
  history: Content[],
  preferredLang: string,
): Promise<{
  text: string;
  actions: ClientActionPayload[];
  news: NewsItem[];
  youtubeResults: YouTubeVideoItem[];
  youtubeQuery?: string;
  generatedImages: GeneratedImageItem[];
  codeSnippets: CodeSnippetItem[];
}> {
  const contents: Content[] = [
    ...history,
    { role: "user", parts: [{ text: message }] },
  ];

  const config = {
    systemInstruction: buildSystemInstruction(preferredLang),
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    tools: [{ functionDeclarations: CHAT_FUNCTION_DECLARATIONS }],
  };

  const actions: ClientActionPayload[] = [];
  let latestNews: NewsItem[] = [];
  let youtubeResults: YouTubeVideoItem[] = [];
  let youtubeQuery: string | undefined;
  const generatedImages: GeneratedImageItem[] = [];
  const codeSnippets: CodeSnippetItem[] = [];

  for (let step = 0; step < 3; step++) {
    const response = await generateChatContentWithFallback(ai, contents, config);

    const functionCalls = response.functionCalls;
    const candidateContent = response.candidates?.[0]?.content;

    if (!functionCalls || functionCalls.length === 0 || !candidateContent) {
      return {
        text: response.text || "Okay, done!",
        actions,
        news: latestNews,
        youtubeResults,
        youtubeQuery,
        generatedImages,
        codeSnippets,
      };
    }

    contents.push(candidateContent);
    const toolResponseParts: Array<{
      functionResponse: { id?: string; name: string; response: Record<string, unknown> };
    }> = [];

    for (const call of functionCalls) {
      const callName = call.name || "";
      const args = (call.args || {}) as Record<string, unknown>;

      if (callName === "getLatestNews") {
        try {
          const detectedLang =
            typeof args.language === "string"
              ? args.language
              : /[\u0980-\u09FF]/.test(message)
                ? "bn"
                : preferredLang === "bn" || preferredLang === "hi" || preferredLang === "en"
                  ? preferredLang
                  : "en";
          const result = await fetchLatestNews({
            query: typeof args.query === "string" ? args.query : undefined,
            language: detectedLang,
            topic: typeof args.topic === "string" ? args.topic : undefined,
            limit: 6,
          });
          latestNews = result.items;
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                headlines: result.items.map((item) => ({
                  title: item.title,
                  source: item.source,
                  pubDate: item.pubDate,
                })),
              },
            },
          });
        } catch (err) {
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                error: err instanceof Error ? err.message : "Failed to fetch news",
              },
            },
          });
        }
      } else if (callName === "searchWebInfo") {
        try {
          const query = typeof args.query === "string" ? args.query : message;
          const detectedLang = /[\u0980-\u09FF]/.test(message)
            ? "bn"
            : preferredLang === "bn" || preferredLang === "hi" || preferredLang === "en"
              ? preferredLang
              : "en";
          const summary = await searchLiveWeb(ai, query, detectedLang);
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: { summary },
            },
          });
        } catch (err) {
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                error: err instanceof Error ? err.message : "Failed to search web info",
              },
            },
          });
        }
      } else if (callName === "searchYouTube") {
        try {
          const q = typeof args.query === "string" ? args.query : message;
          youtubeQuery = q;
          youtubeResults = await searchYouTubeVideos(q, 8);
          actions.push({ name: "searchYouTube", args: { query: q } });
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                results: youtubeResults.map((v, idx) => ({
                  index: idx + 1,
                  videoId: v.videoId,
                  title: v.title,
                  channel: v.channel,
                  duration: v.duration,
                })),
              },
            },
          });
        } catch (err) {
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                error: err instanceof Error ? err.message : "YouTube search failed",
              },
            },
          });
        }
      } else if (callName === "playYouTubeVideo") {
        if (typeof args.query === "string" && args.query.trim() && !args.videoId) {
          try {
            youtubeQuery = args.query.trim();
            youtubeResults = await searchYouTubeVideos(youtubeQuery, 8);
          } catch {
            // fallback to client action
          }
        }
        actions.push({ name: "playYouTubeVideo", args });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              result:
                youtubeResults.length > 0
                  ? `Queued/playing "${youtubeResults[0].title}" in embedded YouTube player.`
                  : "Queued/playing selected YouTube video in embedded player.",
            },
          },
        });
      } else if (callName === "checkIncomingMessages") {
        const pending = incomingMessages.filter((m) => m.status === "pending");
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              pendingCount: pending.length,
              messages: pending.map((m) => ({
                id: m.id,
                platform: m.platform,
                sender: m.sender,
                text: m.text,
                suggestedReply: m.draftReply,
              })),
            },
          },
        });
      } else if (callName === "respondToIncomingMessage") {
        const decision = args.decision === "reject" ? "reject" : "approve";
        const result = await executeReplyAction(
          decision,
          typeof args.messageId === "string" ? args.messageId : undefined,
          typeof args.customReply === "string" ? args.customReply : undefined,
        );
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: { result: result.info },
          },
        });
      } else if (callName === "manageAppWindow") {
        const rawAppId = typeof args.appId === "string" ? args.appId.trim() : "apps";
        const operation =
          args.operation === "close" ||
          args.operation === "minimize" ||
          args.operation === "restore" ||
          args.operation === "inspect"
            ? args.operation
            : "open";
        const isBuiltin =
          rawAppId === "youtube" ||
          rawAppId === "inbox" ||
          rawAppId === "news" ||
          rawAppId === "apps" ||
          rawAppId === "brain" ||
          rawAppId === "image" ||
          rawAppId === "code" ||
          rawAppId === "screen";
        const pcMatch = !isBuiltin ? findInstalledPcApp(rawAppId) : undefined;
        const resolvedId = pcMatch ? pcMatch.id : rawAppId;
        const pcOnline = isPcAgentOnline();
        actions.push({ name: "manageAppWindow", args: { appId: resolvedId, operation } });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              result: pcMatch
                ? `Queued '${operation}' for PC app '${pcMatch.name}' (${pcMatch.id}).`
                : `Requested '${operation}' for app '${resolvedId}'.`,
              pcAgentConnected: pcOnline,
              matchedPcApp: pcMatch || null,
              setupNote:
                !isBuiltin && !pcOnline && rawAppId !== "facebook" && rawAppId !== "messenger"
                  ? "Mayra PC Desktop Agent is not connected yet. Ask the user to open Apps Center -> Download PC Desktop Agent (.zip) and run START-WINDOWS.bat (or start-mac-linux.sh)."
                  : undefined,
              inspection: operation === "inspect" ? buildAppsInspectionSummary(resolvedId) : undefined,
            },
          },
        });
      } else if (callName === "listPcInstalledApps") {
        const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
        const statusFilter = typeof args.statusFilter === "string" ? args.statusFilter : "all";
        const pcOnline = isPcAgentOnline();
        const filtered = pcAgentState.apps.filter((a) => {
          if (statusFilter === "open" && a.status !== "open") return false;
          if (statusFilter === "minimized" && a.status !== "minimized") return false;
          if (statusFilter === "running" && a.status === "installed") return false;
          if (statusFilter === "installed" && a.status !== "installed") return false;
          if (
            q &&
            !a.name.toLowerCase().includes(q) &&
            !(a.exeName || "").toLowerCase().includes(q)
          ) {
            return false;
          }
          return true;
        });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              connected: pcOnline,
              hostname: pcAgentState.hostname,
              platform: pcAgentState.platform,
              totalApps: pcAgentState.apps.length,
              matchedCount: filtered.length,
              apps: filtered.slice(0, 60),
              setupRequired: !pcOnline
                ? "PC Desktop Agent is not running. User should download PC Desktop Agent (.zip) from Apps Center and run START-WINDOWS.bat (or start-mac-linux.sh)."
                : undefined,
            },
          },
        });
      } else if (callName === "inspectConnectedApps") {
        const targetApp = typeof args.appId === "string" ? args.appId : undefined;
        const targetUrl = typeof args.url === "string" ? args.url.trim() : undefined;
        let urlDetails: Record<string, unknown> | undefined;
        if (targetUrl) {
          try {
            urlDetails = await inspectPublicWebUrl(targetUrl);
          } catch (err) {
            urlDetails = {
              error: err instanceof Error ? err.message : "Failed to inspect URL.",
            };
          }
        }
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              ...buildAppsInspectionSummary(targetApp),
              urlInspection: urlDetails,
            },
          },
        });
      } else if (callName === "readMessenger") {
        const threadName = typeof args.threadName === "string" ? args.threadName.trim() : "";
        if (threadName) {
          actions.push({ name: "openMessengerThread", args: { threadName } });
        }
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              connected: Boolean(latestMessengerSnapshot),
              messengerLive: latestMessengerSnapshot,
              pendingInbox: incomingMessages
                .filter((m) => m.platform === "Messenger")
                .slice(0, 6),
              instructionIfDisconnected: !latestMessengerSnapshot
                ? "Messenger Companion Extension is not connected yet. Tell the user to open Apps Center -> Download Companion Extension so Mayra can read inside Messenger."
                : undefined,
            },
          },
        });
      } else if (callName === "sendMessengerReply") {
        const msgText = typeof args.message === "string" ? args.message.trim() : "";
        const threadName = typeof args.threadName === "string" ? args.threadName.trim() : undefined;
        actions.push({
          name: "sendMessengerReply",
          args: { threadName, message: msgText },
        });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              result: `Queued Messenger reply${threadName ? ` to ${threadName}` : ""}: "${msgText}" (waiting for user permission).`,
            },
          },
        });
      } else if (callName === "searchFacebook") {
        const q = typeof args.query === "string" ? args.query.trim() : message;
        const searchType = args.searchType === "top" ? "top" : "people";
        actions.push({ name: "searchFacebook", args: { query: q, searchType } });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              result: `Queued human-like Facebook ${searchType} search for "${q}".`,
              latestFacebookSnapshot,
            },
          },
        });
      } else if (callName === "openFacebookProfile") {
        const idx = typeof args.index === "number" ? args.index : undefined;
        const rawUrl = typeof args.url === "string" ? args.url.trim() : undefined;
        const q = typeof args.query === "string" ? args.query.trim() : undefined;
        let resolvedUrl =
          rawUrl && rawUrl.startsWith("https://www.facebook.com/") ? rawUrl : undefined;
        if (!resolvedUrl && latestFacebookSnapshot?.searchResults?.length) {
          if (idx && idx >= 1 && latestFacebookSnapshot.searchResults[idx - 1]) {
            resolvedUrl = latestFacebookSnapshot.searchResults[idx - 1].url;
          } else if (q) {
            const found = latestFacebookSnapshot.searchResults.find((r) =>
              r.name.toLowerCase().includes(q.toLowerCase()),
            );
            resolvedUrl = found?.url;
          } else {
            resolvedUrl = latestFacebookSnapshot.searchResults[0]?.url;
          }
        }
        actions.push({
          name: "openFacebookProfile",
          args: { url: resolvedUrl, index: idx, query: q },
        });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              result: resolvedUrl
                ? `Queued opening Facebook profile: ${resolvedUrl}`
                : `Queued searching and opening Facebook profile for "${q || ""}"`,
            },
          },
        });
      } else if (callName === "learnNewSkill") {
        let parsedSteps: SkillStep[] = [];
        try {
          const raw = typeof args.stepsJson === "string" ? JSON.parse(args.stepsJson) : [];
          if (Array.isArray(raw)) {
            parsedSteps = raw.filter(
              (s): s is SkillStep => Boolean(s) && typeof s === "object" && typeof s.tool === "string",
            );
          }
        } catch {
          parsedSteps = [];
        }
        const triggers = Array.isArray(args.triggerPhrases)
          ? args.triggerPhrases.map((p) => String(p))
          : [typeof args.name === "string" ? args.name : message];
        const saved = saveLearnedSkill({
          name: typeof args.name === "string" ? args.name : "Custom Skill",
          triggerPhrases: triggers,
          description: typeof args.description === "string" ? args.description : message,
          steps: parsedSteps,
          learnedFrom: "ai-synthesized",
        });
        const episode = logLearningEpisode({
          userCommand:
            typeof args.originalCommand === "string" ? args.originalCommand : message,
          gapReason:
            typeof args.gapReason === "string"
              ? args.gapReason
              : "Synthesized reusable workflow for new user command",
          learnedSkillId: saved.id,
          resolutionSummary: `Learned '${saved.name}' with ${saved.steps.length} step(s).`,
          status: "learned",
        });
        broadcastMessageEvent({
          type: "brain_updated",
          skills: listLearnedSkills(50),
          episodes: listLearningEpisodes(25),
        });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              learnedSkill: saved,
              episode,
            },
          },
        });
      } else if (callName === "executeLearnedSkill") {
        const key =
          typeof args.skillIdOrName === "string" ? args.skillIdOrName : message;
        const skill = findLearnedSkill(key);
        if (!skill) {
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: { error: `No learned skill found matching "${key}".` },
            },
          });
        } else {
          markSkillUsed(skill.id);
          logLearningEpisode({
            userCommand: message,
            gapReason: "Matched learned skill in Brain",
            learnedSkillId: skill.id,
            resolutionSummary: `Executed learned skill '${skill.name}'.`,
            status: "executed",
          });
          broadcastMessageEvent({
            type: "brain_updated",
            skills: listLearnedSkills(50),
            episodes: listLearningEpisodes(25),
          });
          actions.push({
            name: "executeLearnedSkill",
            args: { skillId: skill.id, skillName: skill.name, steps: skill.steps },
          });
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                result: `Queued learned skill "${skill.name}" (${skill.steps.length} steps).`,
                skill,
              },
            },
          });
        }
      } else if (callName === "listLearnedSkills") {
        const skills = listLearnedSkills(50);
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: { count: skills.length, skills },
          },
        });
      } else if (callName === "generateImage") {
        try {
          const imgPrompt = typeof args.prompt === "string" ? args.prompt.trim() : message;
          const ratio = typeof args.aspectRatio === "string" ? args.aspectRatio : "1:1";
          const imgItem = await generateArtworkWithGemini(ai, imgPrompt, ratio);
          generatedImages.push(imgItem);
          actions.push({ name: "manageAppWindow", args: { appId: "image", operation: "open" } });
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                ok: true,
                prompt: imgItem.prompt,
                aspectRatio: imgItem.aspectRatio,
                result: "Generated artwork image and opened Mayra Image Studio on screen.",
              },
            },
          });
        } catch (err) {
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                error: err instanceof Error ? err.message : "Failed to generate image.",
              },
            },
          });
        }
      } else if (callName === "showCodeOnDisplay") {
        const snippet: CodeSnippetItem = {
          id: crypto.randomUUID(),
          title: typeof args.title === "string" && args.title.trim() ? args.title.trim() : "Code Snippet",
          language: typeof args.language === "string" && args.language.trim() ? args.language.trim() : "text",
          filename: typeof args.filename === "string" && args.filename.trim() ? args.filename.trim() : "code.txt",
          code: typeof args.code === "string" ? args.code : "",
          summary: typeof args.summary === "string" ? args.summary.trim() : undefined,
          createdAt: new Date().toISOString(),
        };
        if (snippet.code) {
          codeSnippets.push(snippet);
          actions.push({
            name: "showCodeOnDisplay",
            args: {
              title: snippet.title,
              language: snippet.language,
              filename: snippet.filename,
              code: snippet.code,
              summary: snippet.summary,
            },
          });
        }
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              ok: true,
              displayedTitle: snippet.title,
              lineCount: snippet.code.split("\n").length,
              result: "Full code sent to Mayra Code Display with Copy button.",
            },
          },
        });
      } else if (callName === "inspectFullDisplay") {
        try {
          const question = typeof args.question === "string" ? args.question : message;
          const inspection = await analyzeScreenWithGemini(ai, question);
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                ...inspection,
                messengerLive: latestMessengerSnapshot,
                facebookLive: latestFacebookSnapshot,
                pcAgentConnected: isPcAgentOnline(),
              },
            },
          });
        } catch (err) {
          toolResponseParts.push({
            functionResponse: {
              id: call.id,
              name: callName,
              response: {
                error: err instanceof Error ? err.message : "Failed to inspect full display.",
                telemetry: latestDisplayTelemetry,
                pcDesktop: isPcAgentOnline() ? pcAgentState.desktop || null : null,
              },
            },
          });
        }
      } else if (callName === "startScreenShare") {
        actions.push({
          name: "startScreenShare",
          args: { autoAnalyze: Boolean(args.autoAnalyze) },
        });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              ok: true,
              result: "Opened Display Vision panel to start Full Display Sharing.",
            },
          },
        });
      } else if (callName === "pcScreenClick") {
        const x = Math.max(0, Math.round(Number(args.x) || 0));
        const y = Math.max(0, Math.round(Number(args.y) || 0));
        const button =
          args.button === "right" || args.button === "double" ? args.button : "left";
        const label = typeof args.label === "string" ? args.label : undefined;
        actions.push({ name: "pcScreenClick", args: { x, y, button, label } });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              ok: true,
              pcAgentConnected: isPcAgentOnline(),
              result: `Queued PC desktop ${button} click at (${x}, ${y}) (waiting for user permission).`,
            },
          },
        });
      } else if (callName === "pcTypeAndEnter") {
        actions.push({
          name: "pcTypeAndEnter",
          args: {
            text: typeof args.text === "string" ? args.text : undefined,
            pressEnter: Boolean(args.pressEnter),
            key: typeof args.key === "string" ? args.key : undefined,
          },
        });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: {
              ok: true,
              pcAgentConnected: isPcAgentOnline(),
              result: "Queued PC desktop keyboard input (waiting for user permission).",
            },
          },
        });
      } else if (callName === "confirmPendingAction") {
        const decision = args.decision === "deny" ? "deny" : "approve";
        actions.push({
          name: "confirmPendingAction",
          args: {
            decision,
            requestId: typeof args.requestId === "string" ? args.requestId : undefined,
          },
        });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: { result: `Sent '${decision}' decision for pending action.` },
          },
        });
      } else if (isClientActionName(callName)) {
        actions.push({ name: callName, args });
        toolResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: { result: "Action dispatched to browser UI." },
          },
        });
      }
    }

    contents.push({ role: "user", parts: toolResponseParts });
  }

  const finalRes = await generateChatContentWithFallback(ai, contents, config);
  return {
    text: finalRes.text || "Done!",
    actions,
    news: latestNews,
    youtubeResults,
    youtubeQuery,
    generatedImages,
    codeSnippets,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "6mb" }));

  // Scoped CORS only for browser extension origins on companion/bridge endpoints (never wildcard)
  app.use(["/api/apps", "/api/messages/incoming"], (req: Request, res: Response, next: NextFunction) => {
    const origin = req.header("origin") || "";
    if (origin.startsWith("chrome-extension://") || origin.startsWith("moz-extension://")) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Mayra-Bridge-Token");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  // Full Display Vision & Screen Frame endpoints
  app.post("/api/screen/frame", (req: Request, res: Response) => {
    const { frameBase64, mimeType, width, height, telemetry } = req.body ?? {};
    const sanitizedTelemetry = sanitizeDisplayTelemetry(telemetry);
    if (sanitizedTelemetry) {
      latestDisplayTelemetry = sanitizedTelemetry;
    }

    if (typeof frameBase64 === "string" && frameBase64.length > 0) {
      if (frameBase64.length > 5_200_000) {
        res.status(413).json({ error: "Screen frame exceeds allowed size." });
        return;
      }
      const cleanMime: "image/jpeg" | "image/png" =
        mimeType === "image/png" ? "image/png" : "image/jpeg";
      latestBrowserScreen = {
        frameBase64,
        mimeType: cleanMime,
        width: Math.max(1, Math.round(Number(width) || 1280)),
        height: Math.max(1, Math.round(Number(height) || 720)),
        updatedAt: new Date().toISOString(),
      };
    }

    res.json({ ok: true, updatedAt: new Date().toISOString() });
  });

  app.get("/api/screen/latest", (_req: Request, res: Response) => {
    const best = getBestScreenFrame();
    res.json({
      source: best.source,
      width: best.frame?.width || 0,
      height: best.frame?.height || 0,
      updatedAt: best.frame?.updatedAt,
      dataUrl: best.frame
        ? `data:${best.frame.mimeType};base64,${best.frame.frameBase64}`
        : undefined,
      telemetry: latestDisplayTelemetry,
      pcDesktop: isPcAgentOnline() ? pcAgentState.desktop || null : null,
    });
  });

  app.post("/api/screen/analyze", async (req: Request, res: Response) => {
    const { question, telemetry } = req.body ?? {};
    const sanitizedTelemetry = sanitizeDisplayTelemetry(telemetry);
    if (sanitizedTelemetry) {
      latestDisplayTelemetry = sanitizedTelemetry;
    }
    try {
      const ai = getAiClient();
      const result = await analyzeScreenWithGemini(
        ai,
        typeof question === "string" ? question.slice(0, 1000) : undefined,
      );
      res.json(result);
    } catch (err) {
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
    }
  });

  // Health check
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Live News endpoint
  app.get("/api/news", async (req: Request, res: Response) => {
    try {
      const lang = typeof req.query.lang === "string" ? req.query.lang : "bn";
      const query = typeof req.query.q === "string" ? req.query.q : undefined;
      const topic = typeof req.query.topic === "string" ? req.query.topic : undefined;
      const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 8;

      const data = await fetchLatestNews({
        language: lang,
        query,
        topic,
        limit: Number.isFinite(limit) ? limit : 8,
      });
      res.json({ ...data, fetchedAt: new Date().toISOString() });
    } catch (err) {
      console.error("News Fetch Error:", err);
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to fetch latest news.",
      });
    }
  });

  // In-app YouTube Search endpoint
  app.get("/api/youtube/search", async (req: Request, res: Response) => {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!query) {
      res.status(400).json({ error: "A search query 'q' is required." });
      return;
    }
    try {
      const items = await searchYouTubeVideos(query, 8);
      res.json({ items, query });
    } catch (err) {
      console.error("YouTube Search Error:", err);
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to search YouTube.",
      });
    }
  });

  // Download pre-configured Chrome Companion Extension (.zip)
  app.get("/api/companion/extension.zip", (req: Request, res: Response) => {
    try {
      const extDir = path.resolve(__dirname, "companion-extension");
      const files = [
        "manifest.json",
        "background.js",
        "content-messenger.js",
        "content-facebook.js",
        "popup.html",
        "popup.js",
      ];
      const entries: Array<{ name: string; content: Buffer | string }> = [];
      for (const fileName of files) {
        const resolved = path.resolve(extDir, fileName);
        if (!resolved.startsWith(extDir + path.sep)) {
          res.status(400).json({ error: "Invalid file path." });
          return;
        }
        if (fs.existsSync(resolved)) {
          entries.push({
            name: `mayra-companion-extension/${fileName}`,
            content: fs.readFileSync(resolved),
          });
        }
      }

      const protoHeader = (req.header("x-forwarded-proto") || req.protocol || "https").split(",")[0].trim();
      const hostHeader = (req.header("x-forwarded-host") || req.header("host") || "").split(",")[0].trim();
      const serverUrl = hostHeader ? `${protoHeader}://${hostHeader}` : "";

      entries.push({
        name: "mayra-companion-extension/config.json",
        content: JSON.stringify({ serverUrl, bridgeToken: BRIDGE_TOKEN }, null, 2),
      });

      const zipBuf = buildZipArchive(entries);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="mayra-companion-extension.zip"',
      );
      res.send(zipBuf);
    } catch (err) {
      console.error("Extension ZIP error:", err);
      res.status(500).json({ error: "Failed to package companion extension." });
    }
  });

  // Download pre-configured PC Desktop Apps Agent (.zip)
  app.get("/api/companion/pc-agent.zip", (req: Request, res: Response) => {
    try {
      const agentDir = path.resolve(__dirname, "pc-agent");
      const files = [
        "mayra-pc-agent.mjs",
        "START-WINDOWS.bat",
        "start-mac-linux.sh",
        "README.txt",
      ];
      const entries: Array<{ name: string; content: Buffer | string }> = [];
      for (const fileName of files) {
        const resolved = path.resolve(agentDir, fileName);
        if (!resolved.startsWith(agentDir + path.sep)) {
          res.status(400).json({ error: "Invalid file path." });
          return;
        }
        if (fs.existsSync(resolved)) {
          entries.push({
            name: `mayra-pc-agent/${fileName}`,
            content: fs.readFileSync(resolved),
          });
        }
      }

      const protoHeader = (req.header("x-forwarded-proto") || req.protocol || "https")
        .split(",")[0]
        .trim();
      const hostHeader = (req.header("x-forwarded-host") || req.header("host") || "")
        .split(",")[0]
        .trim();
      const serverUrl = hostHeader ? `${protoHeader}://${hostHeader}` : "";

      entries.push({
        name: "mayra-pc-agent/config.json",
        content: JSON.stringify({ serverUrl, bridgeToken: BRIDGE_TOKEN }, null, 2),
      });

      const zipBuf = buildZipArchive(entries);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="mayra-pc-agent.zip"',
      );
      res.send(zipBuf);
    } catch (err) {
      console.error("PC Agent ZIP error:", err);
      res.status(500).json({ error: "Failed to package PC desktop agent." });
    }
  });

  // Apps & Companion Bridge endpoints
  app.get("/api/apps", (_req: Request, res: Response) => {
    res.json({
      apps: Array.from(connectedApps.values()),
      pendingCommands: pendingCompanionCommands,
      bridgeToken: BRIDGE_TOKEN,
      messengerLive: latestMessengerSnapshot,
      facebookLive: latestFacebookSnapshot,
      pcAgent: {
        ...pcAgentState,
        connected: isPcAgentOnline(),
      },
    });
  });

  app.post("/api/apps/pc-sync", (req: Request, res: Response) => {
    const providedToken = req.header("x-mayra-bridge-token") || "";
    if (providedToken !== BRIDGE_TOKEN) {
      res.status(401).json({ error: "Unauthorized PC agent bridge token." });
      return;
    }

    const { hostname, platform, apps, desktop } = req.body ?? {};
    const sanitizedApps: InstalledPcApp[] = Array.isArray(apps)
      ? apps
          .slice(0, 350)
          .map((item) => {
            const row = (item || {}) as Record<string, unknown>;
            const st = row.status;
            const status: "open" | "minimized" | "installed" =
              st === "open" || st === "minimized" ? st : "installed";
            return {
              id: String(row.id || "").slice(0, 80),
              name: String(row.name || "").slice(0, 120),
              status,
              exeName: typeof row.exeName === "string" ? row.exeName.slice(0, 80) : undefined,
              windowTitle:
                typeof row.windowTitle === "string" ? row.windowTitle.slice(0, 140) : undefined,
              platform: typeof row.platform === "string" ? row.platform.slice(0, 20) : undefined,
            };
          })
          .filter((a) => Boolean(a.id) && Boolean(a.name))
      : [];

    const sanitizedDesktop = sanitizePcDesktopTelemetry(desktop) || pcAgentState.desktop;

    pcAgentState = {
      connected: true,
      hostname: typeof hostname === "string" ? hostname.slice(0, 80) : "My PC",
      platform: typeof platform === "string" ? platform.slice(0, 20) : "desktop",
      updatedAt: new Date().toISOString(),
      apps: sanitizedApps,
      desktop: sanitizedDesktop,
      hasScreenFrame: Boolean(latestPcScreen),
      screenUpdatedAt: latestPcScreen?.updatedAt,
    };

    broadcastMessageEvent({
      type: "pc_apps_updated",
      pcAgent: pcAgentState,
    });

    const pcCommands = pendingCompanionCommands.filter((c) => c.targetRuntime === "pc");
    if (pcCommands.length > 0) {
      const consumedIds = new Set(pcCommands.map((c) => c.id));
      for (let i = pendingCompanionCommands.length - 1; i >= 0; i--) {
        if (consumedIds.has(pendingCompanionCommands[i].id)) {
          pendingCompanionCommands.splice(i, 1);
        }
      }
    }

    res.json({ ok: true, count: sanitizedApps.length, commands: pcCommands });
  });

  app.post("/api/apps/pc-screen", (req: Request, res: Response) => {
    const providedToken = req.header("x-mayra-bridge-token") || "";
    if (providedToken !== BRIDGE_TOKEN) {
      res.status(401).json({ error: "Unauthorized PC agent bridge token." });
      return;
    }

    const { frameBase64, mimeType, width, height, desktop } = req.body ?? {};
    if (typeof frameBase64 !== "string" || !frameBase64.length) {
      res.status(400).json({ error: "frameBase64 is required." });
      return;
    }
    if (frameBase64.length > 5_200_000) {
      res.status(413).json({ error: "Screen frame exceeds allowed size." });
      return;
    }
    const cleanMime: "image/jpeg" | "image/png" =
      mimeType === "image/png" ? "image/png" : "image/jpeg";
    const now = new Date().toISOString();
    latestPcScreen = {
      frameBase64,
      mimeType: cleanMime,
      width: Math.max(1, Math.round(Number(width) || 1280)),
      height: Math.max(1, Math.round(Number(height) || 720)),
      updatedAt: now,
    };

    const sanitizedDesktop = sanitizePcDesktopTelemetry(desktop) || pcAgentState.desktop;
    pcAgentState = {
      ...pcAgentState,
      connected: true,
      updatedAt: now,
      desktop: sanitizedDesktop,
      hasScreenFrame: true,
      screenUpdatedAt: now,
    };

    broadcastMessageEvent({
      type: "screen_updated",
      source: "pc-agent",
      width: latestPcScreen.width,
      height: latestPcScreen.height,
      updatedAt: now,
      pcDesktop: sanitizedDesktop || null,
    });

    res.json({ ok: true, updatedAt: now });
  });

  app.post("/api/apps/bridge", (req: Request, res: Response) => {
    const providedToken = req.header("x-mayra-bridge-token") || "";
    if (providedToken !== BRIDGE_TOKEN) {
      res.status(401).json({ error: "Unauthorized companion bridge token." });
      return;
    }

    const {
      appId,
      name,
      status,
      accountLabel,
      summary,
      details,
      messengerSnapshot,
      facebookSnapshot,
    } = req.body ?? {};
    if (typeof appId !== "string" || !appId.trim()) {
      res.status(400).json({ error: "A valid 'appId' string is required." });
      return;
    }
    const cleanId = appId.trim().toLowerCase().slice(0, 60);
    const cleanName =
      typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : cleanId;
    const normalizedStatus: "open" | "minimized" | "closed" =
      status === "minimized" || status === "closed" ? status : "open";

    const cleanDetails: Record<string, string | number | string[]> | undefined =
      details && typeof details === "object" && !Array.isArray(details)
        ? Object.fromEntries(
            Object.entries(details as Record<string, unknown>)
              .slice(0, 20)
              .map(([k, v]) => {
                if (typeof v === "number" || typeof v === "string") {
                  return [k.slice(0, 50), v];
                }
                if (Array.isArray(v)) {
                  return [
                    k.slice(0, 50),
                    v.slice(0, 30).map((item) => String(item).slice(0, 140)),
                  ];
                }
                return [k.slice(0, 50), String(v).slice(0, 200)];
              }),
          )
        : undefined;

    if (messengerSnapshot && typeof messengerSnapshot === "object") {
      const mSnap = messengerSnapshot as Record<string, unknown>;
      latestMessengerSnapshot = {
        activeThread: typeof mSnap.activeThread === "string" ? mSnap.activeThread.slice(0, 100) : "",
        unreadCount: typeof mSnap.unreadCount === "number" ? mSnap.unreadCount : 0,
        threads: Array.isArray(mSnap.threads)
          ? mSnap.threads.slice(0, 20).map((t) => {
              const row = (t || {}) as Record<string, unknown>;
              const rawUrl = typeof row.url === "string" ? row.url : "";
              return {
                name: String(row.name || "").slice(0, 80),
                snippet: String(row.snippet || "").slice(0, 160),
                unread: Boolean(row.unread),
                url: rawUrl.startsWith("https://") ? rawUrl : undefined,
              };
            })
          : [],
        activeMessages: Array.isArray(mSnap.activeMessages)
          ? mSnap.activeMessages.slice(-20).map((msg) => {
              const row = (msg || {}) as Record<string, unknown>;
              return {
                sender: String(row.sender || "Contact").slice(0, 80),
                text: String(row.text || "").slice(0, 300),
                direction: row.direction === "outgoing" ? "outgoing" : "incoming",
              };
            })
          : [],
        updatedAt: new Date().toISOString(),
      };
    }

    if (facebookSnapshot && typeof facebookSnapshot === "object") {
      const fSnap = facebookSnapshot as Record<string, unknown>;
      const rawUrl = typeof fSnap.currentUrl === "string" ? fSnap.currentUrl : "";
      latestFacebookSnapshot = {
        currentUrl: rawUrl.startsWith("https://") ? rawUrl : "https://www.facebook.com/",
        pageTitle: typeof fSnap.pageTitle === "string" ? fSnap.pageTitle.slice(0, 140) : "Facebook",
        heading: typeof fSnap.heading === "string" ? fSnap.heading.slice(0, 120) : undefined,
        friendsVisible:
          typeof fSnap.friendsVisible === "string" ? fSnap.friendsVisible.slice(0, 40) : undefined,
        searchResults: Array.isArray(fSnap.searchResults)
          ? fSnap.searchResults
              .slice(0, 12)
              .map((item) => {
                const row = (item || {}) as Record<string, unknown>;
                const itemUrl = typeof row.url === "string" ? row.url : "";
                return {
                  name: String(row.name || "").slice(0, 100),
                  url: itemUrl.startsWith("https://www.facebook.com/") ? itemUrl : "",
                  subtitle: typeof row.subtitle === "string" ? row.subtitle.slice(0, 160) : undefined,
                };
              })
              .filter((r) => Boolean(r.name) && Boolean(r.url))
          : [],
        visiblePosts: Array.isArray(fSnap.visiblePosts)
          ? fSnap.visiblePosts.slice(0, 6).map((p) => String(p).slice(0, 220))
          : [],
        updatedAt: new Date().toISOString(),
      };
    }

    const snapshot: ConnectedAppSnapshot = {
      appId: cleanId,
      name: cleanName,
      status: normalizedStatus,
      accountLabel:
        typeof accountLabel === "string" ? accountLabel.trim().slice(0, 120) : undefined,
      summary: typeof summary === "string" ? summary.trim().slice(0, 400) : undefined,
      details: cleanDetails,
      updatedAt: new Date().toISOString(),
    };

    connectedApps.set(cleanId, snapshot);
    broadcastMessageEvent({
      type: "app_updated",
      apps: Array.from(connectedApps.values()),
      messengerLive: latestMessengerSnapshot,
      facebookLive: latestFacebookSnapshot,
    });

    const matchingCommands = pendingCompanionCommands.filter((c) => c.appId === cleanId);
    res.json({ app: snapshot, pendingCommands: matchingCommands });
  });

  app.get("/api/apps/commands", (req: Request, res: Response) => {
    const providedToken = req.header("x-mayra-bridge-token") || "";
    if (providedToken !== BRIDGE_TOKEN) {
      res.status(401).json({ error: "Unauthorized companion bridge token." });
      return;
    }

    const appId = typeof req.query.appId === "string" ? req.query.appId.trim().toLowerCase() : "";
    const runtime = typeof req.query.runtime === "string" ? req.query.runtime.trim().toLowerCase() : "";
    const consume = req.query.consume === "true";

    const matching = pendingCompanionCommands.filter((c) => {
      if (runtime === "pc" && c.targetRuntime !== "pc") return false;
      if (runtime !== "pc" && c.targetRuntime === "pc") return false;
      if (appId && c.appId !== appId) return false;
      return true;
    });

    if (consume && matching.length > 0) {
      const matchedIds = new Set(matching.map((c) => c.id));
      for (let i = pendingCompanionCommands.length - 1; i >= 0; i--) {
        if (matchedIds.has(pendingCompanionCommands[i].id)) {
          pendingCompanionCommands.splice(i, 1);
        }
      }
    }
    res.json({ commands: matching });
  });

  app.post("/api/apps/command", (req: Request, res: Response) => {
    const { appId, operation, payload } = req.body ?? {};
    if (typeof appId !== "string" || !appId.trim()) {
      res.status(400).json({ error: "A valid 'appId' string is required." });
      return;
    }
    const allowedOps = new Set([
      "open",
      "close",
      "minimize",
      "restore",
      "inspect",
      "open_thread",
      "send_reply",
      "search_facebook",
      "search_profile",
      "open_profile",
    ]);
    const normalizedOp =
      typeof operation === "string" && allowedOps.has(operation) ? operation : "open";
    const rawCleanId = appId.trim().toLowerCase().slice(0, 80);

    const payloadObj =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : undefined;
    const requestedRuntime = payloadObj?.targetRuntime === "pc" ? "pc" : undefined;
    const pcMatch =
      rawCleanId !== "facebook" && rawCleanId !== "messenger"
        ? findInstalledPcApp(rawCleanId)
        : undefined;
    const isPcTarget =
      requestedRuntime === "pc" || rawCleanId.startsWith("pc:") || Boolean(pcMatch);
    const cleanId = pcMatch ? pcMatch.id : rawCleanId;

    const command: CompanionCommandRecord = {
      id: crypto.randomUUID(),
      appId: cleanId,
      operation: normalizedOp,
      targetRuntime: isPcTarget ? "pc" : "browser",
      payload: payloadObj,
      createdAt: new Date().toISOString(),
    };
    pendingCompanionCommands.push(command);
    if (pendingCompanionCommands.length > 50) {
      pendingCompanionCommands.shift();
    }

    if (isPcTarget && pcMatch) {
      if (normalizedOp === "close") pcMatch.status = "installed";
      else if (normalizedOp === "minimize") pcMatch.status = "minimized";
      else if (normalizedOp === "open" || normalizedOp === "restore") pcMatch.status = "open";
      broadcastMessageEvent({
        type: "pc_apps_updated",
        pcAgent: { ...pcAgentState, connected: isPcAgentOnline() },
      });
    }

    const existing = connectedApps.get(cleanId);
    if (
      existing &&
      (normalizedOp === "open" ||
        normalizedOp === "close" ||
        normalizedOp === "minimize" ||
        normalizedOp === "restore")
    ) {
      existing.status =
        normalizedOp === "close"
          ? "closed"
          : normalizedOp === "minimize"
            ? "minimized"
            : "open";
      existing.updatedAt = new Date().toISOString();
      connectedApps.set(cleanId, existing);
      broadcastMessageEvent({
        type: "app_updated",
        apps: Array.from(connectedApps.values()),
        messengerLive: latestMessengerSnapshot,
        facebookLive: latestFacebookSnapshot,
      });
    }

    res.json({ command });
  });

  app.post("/api/apps/inspect-url", async (req: Request, res: Response) => {
    const { url } = req.body ?? {};
    if (typeof url !== "string" || !url.trim()) {
      res.status(400).json({ error: "A public https:// URL is required." });
      return;
    }
    try {
      const result = await inspectPublicWebUrl(url.trim());
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to inspect URL.",
      });
    }
  });

  // Self-Learning Brain endpoints (persistent SQLite)
  app.get("/api/brain", (_req: Request, res: Response) => {
    res.json({
      skills: listLearnedSkills(50),
      episodes: listLearningEpisodes(25),
    });
  });

  app.post("/api/brain/skills", (req: Request, res: Response) => {
    const { name, triggerPhrases, description, steps } = req.body ?? {};
    if (typeof name !== "string" || !name.trim()) {
      res.status(400).json({ error: "Skill name is required." });
      return;
    }
    const cleanTriggers = Array.isArray(triggerPhrases)
      ? triggerPhrases.map((p) => String(p)).filter(Boolean)
      : [name.trim()];
    const cleanSteps: SkillStep[] = Array.isArray(steps)
      ? steps.filter(
          (s): s is SkillStep => Boolean(s) && typeof s === "object" && typeof s.tool === "string",
        )
      : [];

    const skill = saveLearnedSkill({
      name: name.trim(),
      triggerPhrases: cleanTriggers,
      description: typeof description === "string" ? description : name.trim(),
      steps: cleanSteps,
      learnedFrom: "user-taught",
    });
    const episode = logLearningEpisode({
      userCommand: cleanTriggers[0] || name.trim(),
      gapReason: "User taught new skill",
      learnedSkillId: skill.id,
      resolutionSummary: `Saved '${skill.name}' (${skill.steps.length} steps).`,
      status: "learned",
    });
    broadcastMessageEvent({
      type: "brain_updated",
      skills: listLearnedSkills(50),
      episodes: listLearningEpisodes(25),
    });
    res.status(201).json({ skill, episode });
  });

  app.post("/api/brain/learn", async (req: Request, res: Response) => {
    const { command, instruction } = req.body ?? {};
    if (typeof command !== "string" || !command.trim()) {
      res.status(400).json({ error: "A command string is required to learn." });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
    } catch (err) {
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
      return;
    }

    try {
      const synthesisPrompt = `You are upgrading Mayra's Self-Learning Brain.
User command / trigger: "${command.trim()}"
${typeof instruction === "string" && instruction.trim() ? `User guidance: "${instruction.trim()}"` : ""}

Convert this into a reusable skill JSON object with exact keys:
{
  "name": "short skill title",
  "triggerPhrases": ["phrase1", "phrase2"],
  "description": "concise description",
  "steps": [
    { "tool": "<one of: searchFacebook, openFacebookProfile, readMessenger, sendMessengerReply, searchYouTube, playYouTubeVideo, getLatestNews, searchWebInfo, executeBrowserAction, manageAppWindow, typeText, pressKey, clickElement>", "args": { ... }, "note": "optional step note" }
  ]
}
Return ONLY valid JSON.`;

      const resp = await generateChatContentWithFallback(
        ai,
        [{ role: "user", parts: [{ text: synthesisPrompt }] }],
        {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
        },
      );

      const parsed = JSON.parse(resp.text || "{}") as {
        name?: string;
        triggerPhrases?: unknown[];
        description?: string;
        steps?: unknown[];
      };

      const cleanSteps: SkillStep[] = Array.isArray(parsed.steps)
        ? parsed.steps.filter(
            (s): s is SkillStep =>
              Boolean(s) && typeof s === "object" && typeof (s as SkillStep).tool === "string",
          )
        : [{ tool: "searchWebInfo", args: { query: command.trim() } }];

      const skill = saveLearnedSkill({
        name: parsed.name || command.trim().slice(0, 60),
        triggerPhrases: Array.isArray(parsed.triggerPhrases)
          ? parsed.triggerPhrases.map((p) => String(p))
          : [command.trim()],
        description: parsed.description || command.trim(),
        steps: cleanSteps,
        learnedFrom: "ai-synthesized",
      });

      const episode = logLearningEpisode({
        userCommand: command.trim(),
        gapReason: "Auto-learned new workflow on request",
        learnedSkillId: skill.id,
        resolutionSummary: `Synthesized '${skill.name}' with ${skill.steps.length} step(s).`,
        status: "learned",
      });

      broadcastMessageEvent({
        type: "brain_updated",
        skills: listLearnedSkills(50),
        episodes: listLearningEpisodes(25),
      });
      res.status(201).json({ skill, episode });
    } catch (err) {
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
    }
  });

  app.post("/api/brain/skills/:id/run", (req: Request, res: Response) => {
    const skill = findLearnedSkill(req.params.id);
    if (!skill) {
      res.status(404).json({ error: "Learned skill not found." });
      return;
    }
    const updated = markSkillUsed(skill.id) || skill;
    logLearningEpisode({
      userCommand: skill.triggerPhrases[0] || skill.name,
      gapReason: "Manual/scheduled replay of learned skill",
      learnedSkillId: skill.id,
      resolutionSummary: `Ran '${skill.name}'.`,
      status: "executed",
    });
    broadcastMessageEvent({
      type: "brain_updated",
      skills: listLearnedSkills(50),
      episodes: listLearningEpisodes(25),
    });
    res.json({
      skill: updated,
      action: {
        name: "executeLearnedSkill",
        args: { skillId: updated.id, skillName: updated.name, steps: updated.steps },
      },
    });
  });

  app.delete("/api/brain/skills/:id", (req: Request, res: Response) => {
    const ok = deleteLearnedSkill(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Learned skill not found." });
      return;
    }
    broadcastMessageEvent({
      type: "brain_updated",
      skills: listLearnedSkills(50),
      episodes: listLearningEpisodes(25),
    });
    res.json({ ok: true });
  });

  // Incoming Messages & Auto-Reply Inbox endpoints
  app.get("/api/messages", (_req: Request, res: Response) => {
    res.json({ messages: incomingMessages });
  });

  app.get("/api/messages/stream", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    res.write(
      `data: ${JSON.stringify({
        type: "init",
        messages: incomingMessages,
        apps: Array.from(connectedApps.values()),
        messengerLive: latestMessengerSnapshot,
        facebookLive: latestFacebookSnapshot,
        pcAgent: { ...pcAgentState, connected: isPcAgentOnline() },
        skills: listLearnedSkills(50),
        episodes: listLearningEpisodes(25),
      })}\n\n`,
    );
    messageStreamClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(heartbeat);
        messageStreamClients.delete(res);
      }
    }, 25000);

    req.on("close", () => {
      clearInterval(heartbeat);
      messageStreamClients.delete(res);
    });
  });

  app.post("/api/messages/incoming", async (req: Request, res: Response) => {
    const { platform, sender, text, webhookCallbackUrl } = req.body ?? {};
    if (typeof sender !== "string" || !sender.trim()) {
      res.status(400).json({ error: "A sender name is required." });
      return;
    }
    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Message text is required." });
      return;
    }

    const allowedPlatforms = new Set<MessagePlatform>([
      "Messenger",
      "YouTube",
      "Facebook",
      "WhatsApp",
      "Other",
    ]);
    const normalizedPlatform: MessagePlatform =
      typeof platform === "string" && allowedPlatforms.has(platform as MessagePlatform)
        ? (platform as MessagePlatform)
        : "Messenger";

    let draftReply = "ধন্যবাদ! একটু পরই উত্তর দিচ্ছি।";
    try {
      const ai = getAiClient();
      draftReply = await generateAutoReplyDraft(
        ai,
        normalizedPlatform,
        sender.trim(),
        text.trim(),
      );
    } catch {
      draftReply = /[\u0980-\u09FF]/.test(text)
        ? "ধন্যবাদ আপনার মেসেজের জন্য, একটু পরেই উত্তর দিচ্ছি!"
        : "Thanks for your message! I'll reply shortly.";
    }

    const record: IncomingMessageRecord = {
      id: crypto.randomUUID(),
      platform: normalizedPlatform,
      sender: sender.trim().slice(0, 80),
      text: text.trim().slice(0, 2000),
      draftReply,
      status: "pending",
      webhookCallbackUrl:
        typeof webhookCallbackUrl === "string" && isSafeWebhookUrl(webhookCallbackUrl)
          ? webhookCallbackUrl
          : undefined,
      createdAt: new Date().toISOString(),
    };

    incomingMessages.unshift(record);
    if (incomingMessages.length > 50) {
      incomingMessages.length = 50;
    }

    broadcastMessageEvent({ type: "incoming", message: record });
    res.status(201).json({ message: record });
  });

  app.post("/api/messages/:id/reply", async (req: Request, res: Response) => {
    const { id } = req.params;
    const { replyText } = req.body ?? {};
    const result = await executeReplyAction(
      "approve",
      id,
      typeof replyText === "string" ? replyText : undefined,
    );
    if (!result.ok || !result.record) {
      res.status(404).json({ error: result.info });
      return;
    }
    res.json({ message: result.record });
  });

  app.post("/api/messages/:id/dismiss", async (req: Request, res: Response) => {
    const { id } = req.params;
    const result = await executeReplyAction("reject", id);
    if (!result.ok || !result.record) {
      res.status(404).json({ error: result.info });
      return;
    }
    res.json({ message: result.record });
  });

  // Chat endpoint
  app.post("/api/chat", async (req: Request, res: Response) => {
    const { message, history, stream, language, telemetry } = req.body ?? {};
    if (typeof message !== "string" || !message.trim()) {
      res.status(400).json({ error: "A non-empty message string is required." });
      return;
    }
    if (message.length > 16000) {
      res.status(400).json({ error: "Message exceeds maximum allowed length." });
      return;
    }
    const sanitizedTelemetry = sanitizeDisplayTelemetry(telemetry);
    if (sanitizedTelemetry) {
      latestDisplayTelemetry = sanitizedTelemetry;
    }

    const preferredLang =
      language === "bn" || language === "en" || language === "hi" ? language : "auto";

    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
    } catch (err) {
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
      return;
    }

    const formattedHistory = formatChatHistory(history);

    if (stream === true) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      try {
        const result = await runChatWithTools(
          ai,
          message.trim(),
          formattedHistory,
          preferredLang,
        );
        res.write(`data: ${JSON.stringify({ chunk: result.text })}\n\n`);
        res.write(
          `data: ${JSON.stringify({
            done: true,
            text: result.text,
            actions: result.actions,
            news: result.news,
            youtubeResults: result.youtubeResults,
            youtubeQuery: result.youtubeQuery,
            generatedImages: result.generatedImages,
            codeSnippets: result.codeSnippets,
          })}\n\n`,
        );
        res.end();
      } catch (err) {
        console.error("Gemini Chat Stream Error:", err);
        const { status, message: errMsg } = extractErrorDetails(err);
        res.write(`data: ${JSON.stringify({ error: errMsg, status })}\n\n`);
        res.end();
      }
      return;
    }

    try {
      const result = await runChatWithTools(
        ai,
        message.trim(),
        formattedHistory,
        preferredLang,
      );
      res.json(result);
    } catch (err) {
      console.error("Gemini Chat Error:", err);
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
    }
  });

  // Image Generation endpoint (uses server-side Gemini artwork generator)
  app.post("/api/image/generate", async (req: Request, res: Response) => {
    const { prompt, aspectRatio } = req.body ?? {};
    if (typeof prompt !== "string" || !prompt.trim()) {
      res.status(400).json({ error: "A non-empty image description prompt is required." });
      return;
    }
    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
      const image = await generateArtworkWithGemini(
        ai,
        prompt.trim().slice(0, 1200),
        typeof aspectRatio === "string" ? aspectRatio : "1:1",
      );
      res.json({ image });
    } catch (err) {
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
    }
  });

  // Text-to-Speech endpoint (supports Bengali/English/Hindi natural voices)
  app.post("/api/tts", async (req: Request, res: Response) => {
    const { text, stream } = req.body ?? {};
    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "A non-empty text string is required." });
      return;
    }
    if (text.length > 4000) {
      res.status(400).json({ error: "Text exceeds maximum allowed length." });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
    } catch (err) {
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
      return;
    }

    const hasBengali = /[\u0980-\u09FF]/.test(text);
    const styleHint = hasBengali
      ? "Natural, fluent, clear standard Bengali female voice with accurate pronunciation"
      : undefined;

    const ttsContents = [
      {
        role: "user",
        parts: [
          styleHint
            ? { text: text.trim(), speechMetadata: { style: styleHint } }
            : { text: text.trim() },
        ],
      },
    ];

    const ttsConfig = {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: "Kore" },
        },
      },
    };

    if (stream === true) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      try {
        const responseStream = await ai.models.generateContentStream({
          model: TTS_MODEL,
          contents: ttsContents,
          config: ttsConfig,
        });

        for await (const chunk of responseStream) {
          const c = chunk as GenerateContentResponse;
          const data = c.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (data) {
            res.write(`data: ${JSON.stringify({ chunk: data })}\n\n`);
          }
        }
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
        res.end();
      } catch (err) {
        console.error("Gemini TTS Stream Error:", err);
        const { status, message: errMsg } = extractErrorDetails(err);
        res.write(`data: ${JSON.stringify({ error: errMsg, status })}\n\n`);
        res.end();
      }
      return;
    }

    try {
      const response = await callWithRetry(() =>
        ai.models.generateContent({
          model: TTS_MODEL,
          contents: ttsContents,
          config: ttsConfig,
        }),
      );

      const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inlineData?.data) {
        res.status(502).json({ error: "No audio data returned from TTS model." });
        return;
      }

      res.json({
        audio: inlineData.data,
        mimeType: inlineData.mimeType || "audio/wav",
      });
    } catch (err) {
      console.error("Gemini TTS Error:", err);
      const { status, message: errMsg } = extractErrorDetails(err);
      res.status(status).json({ error: errMsg });
    }
  });

  const server = http.createServer(app);

  // WebSocket proxy for Gemini Live API
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    try {
      const url = new URL(request.url || "", "http://localhost");
      if (url.pathname === "/api/live") {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit("connection", ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs: WebSocket, request: http.IncomingMessage) => {
    let preferredLang = "auto";
    try {
      const reqUrl = new URL(request.url || "", "http://localhost");
      const langParam = reqUrl.searchParams.get("lang");
      if (langParam === "bn" || langParam === "en" || langParam === "hi") {
        preferredLang = langParam;
      }
    } catch {
      // default to auto
    }

    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
    } catch (err) {
      const { message } = extractErrorDetails(err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: "error", message }));
        clientWs.close(1011, message);
      }
      return;
    }

    let liveSession: Session | null = null;
    let clientClosed = false;
    const pendingMessages: Array<Record<string, unknown>> = [];

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const forwardToLive = (session: Session, msg: Record<string, unknown>) => {
      if (msg.type === "audio" && typeof msg.data === "string") {
        session.sendRealtimeInput({
          audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
        });
      } else if (msg.type === "video" && typeof msg.data === "string") {
        session.sendRealtimeInput({
          video: { data: msg.data, mimeType: "image/jpeg" },
        });
      } else if (msg.type === "telemetry" && msg.telemetry && typeof msg.telemetry === "object") {
        const sanitized = sanitizeDisplayTelemetry(msg.telemetry);
        if (sanitized) {
          latestDisplayTelemetry = sanitized;
        }
      } else if (msg.type === "text" && typeof msg.text === "string" && msg.text.trim()) {
        session.sendRealtimeInput({ text: msg.text });
      } else if (msg.type === "toolResponse" && Array.isArray(msg.functionResponses)) {
        session.sendToolResponse({
          functionResponses: msg.functionResponses,
        });
      }
    };

    clientWs.on("message", (rawData) => {
      try {
        const parsed = JSON.parse(rawData.toString()) as Record<string, unknown>;
        if (liveSession) {
          forwardToLive(liveSession, parsed);
        } else {
          if (pendingMessages.length < 100) {
            pendingMessages.push(parsed);
          }
        }
      } catch (err) {
        console.error("Invalid WebSocket message from client:", err);
      }
    });

    clientWs.on("close", () => {
      clientClosed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    });

    clientWs.on("error", () => {
      clientClosed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    });

    try {
      const session = await ai.live.connect({
        model: LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
          },
          systemInstruction: buildSystemInstruction(preferredLang),
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [
            {
              functionDeclarations: LIVE_FUNCTION_DECLARATIONS,
            },
          ],
        },
        callbacks: {
          onopen: () => {
            sendToClient({ type: "open" });
          },
          onmessage: async (message: LiveServerMessage) => {
            const serverContent = message.serverContent;
            if (serverContent?.modelTurn?.parts) {
              for (const part of serverContent.modelTurn.parts) {
                if (part.inlineData?.data) {
                  sendToClient({ type: "audio", data: part.inlineData.data });
                }
                if (part.text) {
                  sendToClient({ type: "text", text: part.text });
                }
              }
            }

            if (serverContent?.interrupted) {
              sendToClient({ type: "interrupted" });
            }

            if (serverContent?.inputTranscription?.text) {
              sendToClient({
                type: "inputTranscript",
                text: serverContent.inputTranscription.text,
              });
            }

            if (serverContent?.outputTranscription?.text) {
              sendToClient({
                type: "outputTranscript",
                text: serverContent.outputTranscription.text,
              });
            }

            if (serverContent?.turnComplete) {
              sendToClient({ type: "turnComplete" });
            }

            const functionCalls = message.toolCall?.functionCalls;
            if (functionCalls && functionCalls.length > 0) {
              const clientCalls: typeof functionCalls = [];

              for (const call of functionCalls) {
                const args = (call.args || {}) as Record<string, unknown>;

                if (call.name === "getLatestNews") {
                  try {
                    const newsLang =
                      typeof args.language === "string"
                        ? args.language
                        : preferredLang === "bn" || preferredLang === "hi" || preferredLang === "en"
                          ? preferredLang
                          : "bn";
                    const newsResult = await fetchLatestNews({
                      query: typeof args.query === "string" ? args.query : undefined,
                      language: newsLang,
                      topic: typeof args.topic === "string" ? args.topic : undefined,
                      limit: 6,
                    });
                    sendToClient({ type: "news", items: newsResult.items });
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            headlines: newsResult.items.map((item) => ({
                              title: item.title,
                              source: item.source,
                              pubDate: item.pubDate,
                            })),
                          },
                        },
                      ],
                    });
                  } catch (err) {
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            error: err instanceof Error ? err.message : "Failed to fetch news",
                          },
                        },
                      ],
                    });
                  }
                } else if (call.name === "searchWebInfo") {
                  try {
                    const query = typeof args.query === "string" ? args.query : "";
                    const summary = await searchLiveWeb(
                      ai,
                      query,
                      preferredLang === "auto" ? "bn" : preferredLang,
                    );
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: { summary },
                        },
                      ],
                    });
                  } catch (err) {
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            error: err instanceof Error ? err.message : "Web search failed",
                          },
                        },
                      ],
                    });
                  }
                } else if (call.name === "searchYouTube") {
                  try {
                    const q = typeof args.query === "string" ? args.query : "";
                    const videos = await searchYouTubeVideos(q, 8);
                    sendToClient({ type: "youtubeResults", items: videos, query: q });
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            results: videos.map((v, idx) => ({
                              index: idx + 1,
                              videoId: v.videoId,
                              title: v.title,
                              channel: v.channel,
                              duration: v.duration,
                            })),
                          },
                        },
                      ],
                    });
                  } catch (err) {
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            error: err instanceof Error ? err.message : "YouTube search failed",
                          },
                        },
                      ],
                    });
                  }
                } else if (call.name === "checkIncomingMessages") {
                  const pending = incomingMessages.filter((m) => m.status === "pending");
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          pendingCount: pending.length,
                          messages: pending.map((m) => ({
                            id: m.id,
                            platform: m.platform,
                            sender: m.sender,
                            text: m.text,
                            suggestedReply: m.draftReply,
                          })),
                        },
                      },
                    ],
                  });
                } else if (call.name === "inspectConnectedApps") {
                  const targetApp = typeof args.appId === "string" ? args.appId : undefined;
                  const targetUrl = typeof args.url === "string" ? args.url.trim() : undefined;
                  let urlDetails: Record<string, unknown> | undefined;
                  if (targetUrl) {
                    try {
                      urlDetails = await inspectPublicWebUrl(targetUrl);
                    } catch (err) {
                      urlDetails = {
                        error: err instanceof Error ? err.message : "Failed to inspect URL.",
                      };
                    }
                  }
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          ...buildAppsInspectionSummary(targetApp),
                          urlInspection: urlDetails,
                        },
                      },
                    ],
                  });
                } else if (call.name === "readMessenger") {
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          connected: Boolean(latestMessengerSnapshot),
                          messengerLive: latestMessengerSnapshot,
                          pendingInbox: incomingMessages
                            .filter((m) => m.platform === "Messenger")
                            .slice(0, 6),
                        },
                      },
                    ],
                  });
                } else if (call.name === "learnNewSkill") {
                  let parsedSteps: SkillStep[] = [];
                  try {
                    const raw = typeof args.stepsJson === "string" ? JSON.parse(args.stepsJson) : [];
                    if (Array.isArray(raw)) {
                      parsedSteps = raw.filter(
                        (s): s is SkillStep =>
                          Boolean(s) && typeof s === "object" && typeof s.tool === "string",
                      );
                    }
                  } catch {
                    parsedSteps = [];
                  }
                  const triggers = Array.isArray(args.triggerPhrases)
                    ? args.triggerPhrases.map((p) => String(p))
                    : [typeof args.name === "string" ? args.name : "Custom Skill"];
                  const saved = saveLearnedSkill({
                    name: typeof args.name === "string" ? args.name : "Custom Skill",
                    triggerPhrases: triggers,
                    description:
                      typeof args.description === "string" ? args.description : "Learned Skill",
                    steps: parsedSteps,
                    learnedFrom: "ai-synthesized",
                  });
                  logLearningEpisode({
                    userCommand:
                      typeof args.originalCommand === "string"
                        ? args.originalCommand
                        : triggers[0] || saved.name,
                    gapReason:
                      typeof args.gapReason === "string"
                        ? args.gapReason
                        : "Learned via Live voice session",
                    learnedSkillId: saved.id,
                    resolutionSummary: `Learned '${saved.name}' with ${saved.steps.length} step(s).`,
                    status: "learned",
                  });
                  broadcastMessageEvent({
                    type: "brain_updated",
                    skills: listLearnedSkills(50),
                    episodes: listLearningEpisodes(25),
                  });
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: { learnedSkill: saved },
                      },
                    ],
                  });
                } else if (call.name === "executeLearnedSkill") {
                  const key = typeof args.skillIdOrName === "string" ? args.skillIdOrName : "";
                  const skill = findLearnedSkill(key);
                  if (!skill) {
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: { error: `No learned skill found matching "${key}".` },
                        },
                      ],
                    });
                  } else {
                    markSkillUsed(skill.id);
                    broadcastMessageEvent({
                      type: "brain_updated",
                      skills: listLearnedSkills(50),
                      episodes: listLearningEpisodes(25),
                    });
                    clientCalls.push({
                      id: call.id,
                      name: "executeLearnedSkill",
                      args: { skillId: skill.id, skillName: skill.name, steps: skill.steps },
                    });
                  }
                } else if (call.name === "listLearnedSkills") {
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: { skills: listLearnedSkills(50) },
                      },
                    ],
                  });
                } else if (call.name === "listPcInstalledApps") {
                  const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
                  const statusFilter =
                    typeof args.statusFilter === "string" ? args.statusFilter : "all";
                  const pcOnline = isPcAgentOnline();
                  const filtered = pcAgentState.apps.filter((a) => {
                    if (statusFilter === "open" && a.status !== "open") return false;
                    if (statusFilter === "minimized" && a.status !== "minimized") return false;
                    if (statusFilter === "running" && a.status === "installed") return false;
                    if (statusFilter === "installed" && a.status !== "installed") return false;
                    if (
                      q &&
                      !a.name.toLowerCase().includes(q) &&
                      !(a.exeName || "").toLowerCase().includes(q)
                    ) {
                      return false;
                    }
                    return true;
                  });
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          connected: pcOnline,
                          hostname: pcAgentState.hostname,
                          platform: pcAgentState.platform,
                          totalApps: pcAgentState.apps.length,
                          apps: filtered.slice(0, 50),
                        },
                      },
                    ],
                  });
                } else if (call.name === "generateImage") {
                  try {
                    const imgPrompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
                    const ratio = typeof args.aspectRatio === "string" ? args.aspectRatio : "1:1";
                    const imgItem = await generateArtworkWithGemini(ai, imgPrompt, ratio);
                    sendToClient({ type: "generatedImage", image: imgItem });
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            ok: true,
                            result: "Image generated and opened inside Mayra Image Studio.",
                          },
                        },
                      ],
                    });
                  } catch (err) {
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            error: err instanceof Error ? err.message : "Image generation failed.",
                          },
                        },
                      ],
                    });
                  }
                } else if (call.name === "showCodeOnDisplay") {
                  const snippet: CodeSnippetItem = {
                    id: crypto.randomUUID(),
                    title:
                      typeof args.title === "string" && args.title.trim()
                        ? args.title.trim()
                        : "Code Snippet",
                    language:
                      typeof args.language === "string" && args.language.trim()
                        ? args.language.trim()
                        : "text",
                    filename:
                      typeof args.filename === "string" && args.filename.trim()
                        ? args.filename.trim()
                        : "code.txt",
                    code: typeof args.code === "string" ? args.code : "",
                    summary: typeof args.summary === "string" ? args.summary.trim() : undefined,
                    createdAt: new Date().toISOString(),
                  };
                  if (snippet.code) {
                    sendToClient({ type: "codeSnippet", snippet });
                  }
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          ok: true,
                          result: "Full code displayed on screen with Copy button.",
                        },
                      },
                    ],
                  });
                } else if (call.name === "inspectFullDisplay") {
                  try {
                    const question =
                      typeof args.question === "string" ? args.question : undefined;
                    const inspection = await analyzeScreenWithGemini(ai, question);
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            ...inspection,
                            messengerLive: latestMessengerSnapshot,
                            facebookLive: latestFacebookSnapshot,
                            pcAgentConnected: isPcAgentOnline(),
                          },
                        },
                      ],
                    });
                  } catch (err) {
                    liveSession?.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            error:
                              err instanceof Error ? err.message : "Failed to inspect display.",
                            telemetry: latestDisplayTelemetry,
                            pcDesktop: isPcAgentOnline() ? pcAgentState.desktop || null : null,
                          },
                        },
                      ],
                    });
                  }
                } else if (call.name === "respondToIncomingMessage") {
                  const decision = args.decision === "reject" ? "reject" : "approve";
                  const result = await executeReplyAction(
                    decision,
                    typeof args.messageId === "string" ? args.messageId : undefined,
                    typeof args.customReply === "string" ? args.customReply : undefined,
                  );
                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: { result: result.info },
                      },
                    ],
                  });
                } else {
                  clientCalls.push(call);
                }
              }

              if (clientCalls.length > 0) {
                sendToClient({
                  type: "toolCall",
                  functionCalls: clientCalls,
                });
              }
            }
          },
          onclose: () => {
            sendToClient({ type: "close" });
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.close();
            }
          },
          onerror: (err) => {
            console.error("Live API Error:", err);
            const { message: errMsg } = extractErrorDetails(err);
            sendToClient({ type: "error", message: errMsg });
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.close(1011, errMsg);
            }
          },
        },
      });

      if (clientClosed) {
        session.close();
        return;
      }

      liveSession = session;
      while (pendingMessages.length > 0) {
        const queued = pendingMessages.shift();
        if (queued) {
          forwardToLive(session, queued);
        }
      }
    } catch (err) {
      console.error("Failed to connect to Gemini Live API:", err);
      const { message: errMsg } = extractErrorDetails(err);
      sendToClient({ type: "error", message: errMsg });
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(1011, errMsg);
      }
    }
  });

  // Vite dev middleware or static production build
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
