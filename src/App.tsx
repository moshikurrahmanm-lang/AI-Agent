import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Mic,
  MicOff,
  Loader2,
  Volume2,
  VolumeX,
  Keyboard,
  Send,
  Trash2,
  Newspaper,
  Globe,
  ExternalLink,
  X,
  Youtube,
  Inbox,
  Check,
  LayoutGrid,
  Minus,
  ShieldAlert,
  Maximize2,
  Brain,
  Image as ImageIcon,
  Code2,
  Eye,
} from "lucide-react";
import {
  getMayraChatResult,
  getMayraAudio,
  resetMayraSession,
  fetchLatestNewsApi,
  searchYouTubeApi,
  submitIncomingMessageApi,
  approveIncomingReplyApi,
  dismissIncomingMessageApi,
  fetchAppsStateApi,
  sendCompanionAppCommandApi,
  inspectPublicUrlApi,
  fetchBrainStateApi,
  learnBrainCommandApi,
  runLearnedSkillApi,
  deleteLearnedSkillApi,
  generateImageApi,
  uploadScreenFrameApi,
  fetchLatestScreenApi,
  analyzeScreenApi,
} from "./services/geminiService";
import { processCommand } from "./services/commandService";
import { LiveSessionManager } from "./services/liveService";
import Visualizer from "./components/Visualizer";
import PermissionModal from "./components/PermissionModal";
import VirtualCursor from "./components/VirtualCursor";
import YouTubePanel from "./components/YouTubePanel";
import InboxPanel from "./components/InboxPanel";
import AppsManagerPanel from "./components/AppsManagerPanel";
import BrainPanel from "./components/BrainPanel";
import ImagePanel from "./components/ImagePanel";
import CodePanel from "./components/CodePanel";
import ScreenVisionPanel from "./components/ScreenVisionPanel";
import { playPCM } from "./utils/audioUtils";
import {
  buildBrowserActionUrl,
  dispatchDomKey,
  findEnterTargetInfo,
  getElementCenterInfo,
  resolveElementTarget,
  setReactInputValue,
  triggerDomClick,
} from "./utils/domAutomation";
import type {
  AppId,
  AppWindowState,
  CodeSnippetItem,
  ConnectedAppSnapshot,
  DisplayTelemetry,
  FacebookLiveSnapshot,
  GeneratedImageItem,
  IncomingMessageItem,
  LanguagePreference,
  LearnedSkillItem,
  LearningEpisodeItem,
  MessagePlatform,
  MessengerLiveSnapshot,
  NewsItem,
  PcAgentState,
  PendingActionRequest,
  ScreenVisionSnapshot,
  SkillStep,
  UiAction,
  VirtualCursorState,
  YouTubeVideoItem,
} from "./types/assistant";
import { motion, AnimatePresence } from "motion/react";

type AppState = "idle" | "listening" | "processing" | "speaking";

interface ChatMessage {
  id: string;
  sender: "user" | "mayra" | "zoya";
  text: string;
}

const LANGUAGE_CYCLE: LanguagePreference[] = ["auto", "bn", "en", "hi"];
const LANGUAGE_LABELS: Record<LanguagePreference, string> = {
  auto: "Auto",
  bn: "বাংলা",
  en: "EN",
  hi: "हिं",
};

const DEFAULT_APP_WINDOWS: Record<AppId, AppWindowState> = {
  youtube: { open: false, minimized: false },
  inbox: { open: false, minimized: false },
  news: { open: false, minimized: false },
  apps: { open: false, minimized: false },
  brain: { open: false, minimized: false },
  image: { open: false, minimized: false },
  code: { open: false, minimized: false },
  screen: { open: false, minimized: false },
};

const APP_DISPLAY_NAMES: Record<AppId, string> = {
  youtube: "YouTube",
  inbox: "Inbox",
  news: "News",
  apps: "Apps Center",
  brain: "Brain",
  image: "Image Studio",
  code: "Code Display",
  screen: "Display Vision",
};

function isBuiltinAppId(value: string): value is AppId {
  return (
    value === "youtube" ||
    value === "inbox" ||
    value === "news" ||
    value === "apps" ||
    value === "brain" ||
    value === "image" ||
    value === "code" ||
    value === "screen"
  );
}

const LANG_EXTENSION_MAP: Record<string, string> = {
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  jsx: "jsx",
  py: "py",
  python: "py",
  html: "html",
  css: "css",
  json: "json",
  sh: "sh",
  bash: "sh",
  sql: "sql",
  java: "java",
  cpp: "cpp",
  "c++": "cpp",
  c: "c",
  cs: "cs",
  csharp: "cs",
  go: "go",
  rs: "rs",
  rust: "rs",
  php: "php",
};

function extractMarkdownCodeSnippets(text: string): CodeSnippetItem[] {
  const results: CodeSnippetItem[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let idx = 1;
  while ((match = regex.exec(text)) !== null) {
    const rawLang = (match[1] || "text").trim().toLowerCase();
    const code = match[2].replace(/\s+$/, "");
    if (!code.trim()) continue;
    const ext = LANG_EXTENSION_MAP[rawLang] || rawLang || "txt";
    results.push({
      id: `md-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      title: `Generated ${rawLang ? rawLang.toUpperCase() : "Code"} #${idx}`,
      language: rawLang || "text",
      filename: `snippet_${idx}.${ext}`,
      code,
      createdAt: new Date().toISOString(),
    });
    idx++;
  }
  return results;
}

function describeUiAction(action: UiAction, isBn: boolean): string {
  switch (action.name) {
    case "manageAppWindow":
      return isBn
        ? `'${action.args.appId}' অ্যাপটি ${action.args.operation} করতে চান?`
        : `${action.args.operation} '${action.args.appId}' app window?`;
    case "searchYouTube":
      return isBn
        ? `YouTube-এ "${action.args.query}" সার্চ করতে চান?`
        : `Search YouTube for "${action.args.query}"?`;
    case "playYouTubeVideo":
      return isBn
        ? `YouTube-এ গান/ভিডিও প্লে করতে চান?`
        : `Play the selected YouTube track?`;
    case "searchFacebook":
      return isBn
        ? `Facebook-এ "${action.args.query}" (${action.args.searchType === "people" ? "প্রোফাইল" : "পোস্ট/সার্চ"}) খুঁজতে চান?`
        : `Search Facebook (${action.args.searchType || "people"}) for "${action.args.query}"?`;
    case "openFacebookProfile":
      return isBn
        ? `Facebook প্রোফাইলটি (${action.args.query || action.args.url || "নির্বাচিত"}) ওপেন করতে চান?`
        : `Open Facebook profile (${action.args.query || action.args.url || "selected"})?`;
    case "openMessengerThread":
      return isBn
        ? `Messenger-এ "${action.args.threadName}" চ্যাটটি ওপেন করতে চান?`
        : `Open Messenger chat with "${action.args.threadName}"?`;
    case "sendMessengerReply":
      return isBn
        ? `Messenger-এ${action.args.threadName ? ` "${action.args.threadName}"-কে` : ""} "${action.args.message}" রিপ্লাই পাঠাতে চান?`
        : `Send Messenger reply "${action.args.message}"${action.args.threadName ? ` to "${action.args.threadName}"` : ""}?`;
    case "executeLearnedSkill":
      return isBn
        ? `শেখা স্কিল "${action.args.skillName}" চালাতে চান?`
        : `Run learned skill "${action.args.skillName}"?`;
    case "generateImage":
      return isBn
        ? `"${action.args.prompt}" বিবরণ দিয়ে ছবি তৈরি করে দেখাতে চান?`
        : `Generate and open image for "${action.args.prompt}"?`;
    case "showCodeOnDisplay":
      return isBn
        ? `ডিসপ্লেতে "${action.args.title}" কোডটি দেখাতে চান?`
        : `Display "${action.args.title}" code on screen?`;
    case "startScreenShare":
      return isBn
        ? `মায়রাকে ফুল ডিসপ্লে ও টাস্কবার দেখার শেয়ার অনুমতি দিতে চান?`
        : `Start Full Display Share so Mayra can see your screen & taskbar?`;
    case "pcScreenClick":
      return isBn
        ? `পিসি ডিসপ্লের (${action.args.x}, ${action.args.y}) পজিশনে${action.args.label ? ` "${action.args.label}"-এ` : ""} মাউস ক্লিক করতে চান?`
        : `Click PC screen at (${action.args.x}, ${action.args.y})${action.args.label ? ` (${action.args.label})` : ""}?`;
    case "pcTypeAndEnter":
      return isBn
        ? `পিসি ডিসপ্লেতে ${action.args.text ? `"${action.args.text}" টাইপ করে ` : ""}${action.args.pressEnter ? "Enter" : action.args.key || "কিবোর্ড"} চাপতে চান?`
        : `Type/press ${action.args.pressEnter ? "Enter" : action.args.key || "key"}${action.args.text ? ` ("${action.args.text}")` : ""} on PC?`;
    case "clickElement":
      return isBn
        ? `"${action.args.target || "Element"}"-এ ক্লিক করতে চান?`
        : `Click "${action.args.target || "Element"}"?`;
    case "typeText":
      return isBn
        ? `"${action.args.text}" টাইপ করতে চান?`
        : `Type "${action.args.text}"?`;
    case "pressKey":
      return isBn
        ? `"${action.args.key}" কি প্রেস করতে চান?`
        : `Press "${action.args.key}" key?`;
    case "sendMessage":
      return isBn
        ? `"${action.args.message}" মেসেজটি পাঠাতে চান?`
        : `Send message "${action.args.message}"?`;
    case "executeBrowserAction":
      return isBn
        ? `${action.args.actionType || "web"} (${action.args.query || ""}) ওপেন করতে চান?`
        : `Open ${action.args.actionType || "web"} (${action.args.query || ""})?`;
    default:
      return isBn ? "এই অ্যাকশনটি চালাতে চান?" : "Allow this action?";
  }
}

declare global {
  interface Window {
    SpeechRecognition: unknown;
    webkitSpeechRecognition: unknown;
  }
}

export default function App() {
  const [appState, setAppState] = useState<AppState>("idle");
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved =
      localStorage.getItem("mayra_chat_history") ||
      localStorage.getItem("zoya_chat_history");
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Failed to parse chat history", e);
      }
    }
    return [];
  });
  const messagesRef = useRef(messages);

  useEffect(() => {
    messagesRef.current = messages;
    localStorage.setItem("mayra_chat_history", JSON.stringify(messages));
  }, [messages]);

  const [language, setLanguage] = useState<LanguagePreference>(() => {
    const saved =
      localStorage.getItem("mayra_language") ||
      localStorage.getItem("zoya_language");
    if (saved === "bn" || saved === "en" || saved === "hi" || saved === "auto") {
      return saved;
    }
    return "auto";
  });
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
    localStorage.setItem("mayra_language", language);
  }, [language]);

  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(isMuted);
  useEffect(() => {
    isMutedRef.current = isMuted;
    if (liveSessionRef.current) {
      liveSessionRef.current.isMuted = isMuted;
    }
  }, [isMuted]);

  const [autoReplyEnabled, setAutoReplyEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("mayra_auto_reply");
    return saved === null ? true : saved === "true";
  });
  const autoReplyEnabledRef = useRef(autoReplyEnabled);
  useEffect(() => {
    autoReplyEnabledRef.current = autoReplyEnabled;
    localStorage.setItem("mayra_auto_reply", String(autoReplyEnabled));
  }, [autoReplyEnabled]);

  const [showTextInput, setShowTextInput] = useState(false);
  const [textInput, setTextInput] = useState("");
  const textInputValueRef = useRef("");
  useEffect(() => {
    textInputValueRef.current = textInput;
  }, [textInput]);

  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [isSessionActive, setIsSessionActive] = useState(false);
  const isSessionActiveRef = useRef(isSessionActive);
  useEffect(() => {
    isSessionActiveRef.current = isSessionActive;
  }, [isSessionActive]);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [liveCaption, setLiveCaption] = useState<{
    sender: "user" | "mayra";
    text: string;
  } | null>(null);

  // Unified app windows state (open / minimized / closed)
  const [appWindows, setAppWindows] = useState<Record<AppId, AppWindowState>>(DEFAULT_APP_WINDOWS);
  const [connectedApps, setConnectedApps] = useState<ConnectedAppSnapshot[]>([]);
  const [bridgeToken, setBridgeToken] = useState("");
  const [messengerLive, setMessengerLive] = useState<MessengerLiveSnapshot | null>(null);
  const messengerLiveRef = useRef<MessengerLiveSnapshot | null>(null);
  useEffect(() => {
    messengerLiveRef.current = messengerLive;
  }, [messengerLive]);
  const [facebookLive, setFacebookLive] = useState<FacebookLiveSnapshot | null>(null);
  const facebookLiveRef = useRef<FacebookLiveSnapshot | null>(null);
  useEffect(() => {
    facebookLiveRef.current = facebookLive;
  }, [facebookLive]);
  const [pcAgent, setPcAgent] = useState<PcAgentState>({ connected: false, apps: [] });
  const pcAgentRef = useRef<PcAgentState>({ connected: false, apps: [] });
  useEffect(() => {
    pcAgentRef.current = pcAgent;
  }, [pcAgent]);

  // Self-Learning Brain state
  const [brainSkills, setBrainSkills] = useState<LearnedSkillItem[]>([]);
  const [brainEpisodes, setBrainEpisodes] = useState<LearningEpisodeItem[]>([]);
  const [autoLearnEnabled, setAutoLearnEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("mayra_auto_learn");
    return saved === null ? true : saved === "true";
  });
  useEffect(() => {
    localStorage.setItem("mayra_auto_learn", String(autoLearnEnabled));
  }, [autoLearnEnabled]);

  // Permission-first guard (ON by default)
  const [requirePermission, setRequirePermission] = useState<boolean>(() => {
    const saved = localStorage.getItem("mayra_require_permission");
    return saved === null ? true : saved === "true";
  });
  const requirePermissionRef = useRef(requirePermission);
  useEffect(() => {
    requirePermissionRef.current = requirePermission;
    localStorage.setItem("mayra_require_permission", String(requirePermission));
  }, [requirePermission]);

  const [pendingAction, setPendingAction] = useState<PendingActionRequest | null>(null);
  const pendingActionRef = useRef<PendingActionRequest | null>(null);
  useEffect(() => {
    pendingActionRef.current = pendingAction;
  }, [pendingAction]);

  // News state
  const [newsItems, setNewsItems] = useState<NewsItem[]>([]);
  const [isLoadingNews, setIsLoadingNews] = useState(false);

  // YouTube search & player state
  const [youtubeVideos, setYoutubeVideos] = useState<YouTubeVideoItem[]>([]);
  const youtubeVideosRef = useRef<YouTubeVideoItem[]>([]);
  useEffect(() => {
    youtubeVideosRef.current = youtubeVideos;
  }, [youtubeVideos]);
  const [activeYouTubeVideo, setActiveYouTubeVideo] = useState<YouTubeVideoItem | null>(null);
  const [youtubeQuery, setYoutubeQuery] = useState("");
  const [isLoadingYouTube, setIsLoadingYouTube] = useState(false);

  // Auto-Reply Inbox state
  const [incomingMessages, setIncomingMessages] = useState<IncomingMessageItem[]>([]);

  // Image Studio state
  const [generatedImages, setGeneratedImages] = useState<GeneratedImageItem[]>([]);
  const [activeGeneratedImage, setActiveGeneratedImage] = useState<GeneratedImageItem | null>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);

  // Code Display Setting & Snippets state
  const [showCodeOnDisplay, setShowCodeOnDisplay] = useState<boolean>(() => {
    const saved = localStorage.getItem("mayra_show_code_display");
    return saved === null ? true : saved === "true";
  });
  const showCodeOnDisplayRef = useRef(showCodeOnDisplay);
  useEffect(() => {
    showCodeOnDisplayRef.current = showCodeOnDisplay;
    localStorage.setItem("mayra_show_code_display", String(showCodeOnDisplay));
  }, [showCodeOnDisplay]);

  const [codeSnippets, setCodeSnippets] = useState<CodeSnippetItem[]>([]);
  const codeSnippetsRef = useRef<CodeSnippetItem[]>([]);
  useEffect(() => {
    codeSnippetsRef.current = codeSnippets;
  }, [codeSnippets]);
  const [activeCodeSnippet, setActiveCodeSnippet] = useState<CodeSnippetItem | null>(null);

  // Full Display Vision & Screen Share state
  const [isBrowserScreenSharing, setIsBrowserScreenSharing] = useState(false);
  const [browserScreenPreviewUrl, setBrowserScreenPreviewUrl] = useState<string | null>(null);
  const [pcScreenSnapshot, setPcScreenSnapshot] = useState<ScreenVisionSnapshot | null>(null);
  const [screenAnalysisResult, setScreenAnalysisResult] = useState<string | null>(null);
  const [isAnalyzingScreen, setIsAnalyzingScreen] = useState(false);
  const [browserTelemetry, setBrowserTelemetry] = useState<DisplayTelemetry>(() => ({
    mouseX: 0,
    mouseY: 0,
    screenWidth: typeof window !== "undefined" ? window.innerWidth : 1280,
    screenHeight: typeof window !== "undefined" ? window.innerHeight : 720,
    openPanels: [],
    updatedAt: new Date().toISOString(),
  }));

  const mousePosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const appWindowsRef = useRef(appWindows);
  useEffect(() => {
    appWindowsRef.current = appWindows;
  }, [appWindows]);
  const activeYouTubeVideoRef = useRef(activeYouTubeVideo);
  useEffect(() => {
    activeYouTubeVideoRef.current = activeYouTubeVideo;
  }, [activeYouTubeVideo]);
  const activeGeneratedImageRef = useRef(activeGeneratedImage);
  useEffect(() => {
    activeGeneratedImageRef.current = activeGeneratedImage;
  }, [activeGeneratedImage]);
  const activeCodeSnippetRef = useRef(activeCodeSnippet);
  useEffect(() => {
    activeCodeSnippetRef.current = activeCodeSnippet;
  }, [activeCodeSnippet]);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenIntervalRef = useRef<number | null>(null);
  const liveTelemetryIntervalRef = useRef<number | null>(null);

  const buildDisplayTelemetry = useCallback((): DisplayTelemetry => {
    const wins = appWindowsRef.current;
    const openPanels = (Object.keys(wins) as AppId[]).filter(
      (id) => wins[id].open && !wins[id].minimized,
    );
    return {
      mouseX: mousePosRef.current.x,
      mouseY: mousePosRef.current.y,
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
      activeElement: getElementCenterInfo(document.activeElement as HTMLElement | null),
      enterButton: findEnterTargetInfo(),
      openPanels,
      activeYouTubeTitle: activeYouTubeVideoRef.current?.title,
      activeImagePrompt: activeGeneratedImageRef.current?.prompt,
      activeCodeTitle: activeCodeSnippetRef.current?.title,
      updatedAt: new Date().toISOString(),
    };
  }, []);

  useEffect(() => {
    let lastUiSync = 0;
    const onMouseMove = (e: MouseEvent) => {
      mousePosRef.current = { x: Math.round(e.clientX), y: Math.round(e.clientY) };
      const now = Date.now();
      if (
        appWindowsRef.current.screen.open &&
        !appWindowsRef.current.screen.minimized &&
        now - lastUiSync > 120
      ) {
        lastUiSync = now;
        setBrowserTelemetry(buildDisplayTelemetry());
      }
    };
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    return () => window.removeEventListener("mousemove", onMouseMove);
  }, [buildDisplayTelemetry]);

  const stopBrowserScreenShare = useCallback(() => {
    if (screenIntervalRef.current) {
      window.clearInterval(screenIntervalRef.current);
      screenIntervalRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    setIsBrowserScreenSharing(false);
  }, []);

  const captureAndUploadCurrentFrame = useCallback(async () => {
    const video = screenVideoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return;
    }
    if (!screenCanvasRef.current) {
      screenCanvasRef.current = document.createElement("canvas");
    }
    const canvas = screenCanvasRef.current;
    const scale = Math.min(1, 1280 / video.videoWidth);
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.65);
    const base64 = dataUrl.split(",")[1] || "";
    if (!base64) return;

    const telemetry = buildDisplayTelemetry();
    setBrowserScreenPreviewUrl(dataUrl);
    setBrowserTelemetry(telemetry);

    uploadScreenFrameApi({
      frameBase64: base64,
      mimeType: "image/jpeg",
      width,
      height,
      telemetry,
    }).catch(() => {});

    if (isSessionActiveRef.current && liveSessionRef.current) {
      liveSessionRef.current.sendVideoFrame(base64);
      liveSessionRef.current.sendTelemetry(telemetry);
    }
  }, [buildDisplayTelemetry]);

  const startBrowserScreenShare = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("Screen Share is not supported in this browser.");
    }
    stopBrowserScreenShare();

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: "always" } as MediaTrackConstraints,
      audio: false,
    });
    screenStreamRef.current = stream;

    const video = screenVideoRef.current || document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    screenVideoRef.current = video;

    await video.play();
    setIsBrowserScreenSharing(true);

    const [videoTrack] = stream.getVideoTracks();
    if (videoTrack) {
      videoTrack.onended = () => {
        stopBrowserScreenShare();
      };
    }

    await captureAndUploadCurrentFrame();
    screenIntervalRef.current = window.setInterval(() => {
      captureAndUploadCurrentFrame().catch(() => {});
    }, 1250);
  }, [captureAndUploadCurrentFrame, stopBrowserScreenShare]);

  const handleAnalyzeScreen = useCallback(
    async (question?: string) => {
      setIsAnalyzingScreen(true);
      try {
        if (screenStreamRef.current) {
          await captureAndUploadCurrentFrame();
        }
        const telemetry = buildDisplayTelemetry();
        setBrowserTelemetry(telemetry);
        const res = await analyzeScreenApi(question, telemetry);
        setScreenAnalysisResult(res.visualAnalysis);
      } finally {
        setIsAnalyzingScreen(false);
      }
    },
    [buildDisplayTelemetry, captureAndUploadCurrentFrame],
  );

  const handleRefreshPcScreen = useCallback(async () => {
    try {
      await sendCompanionAppCommandApi("pc-screen", "capture_screen", {
        targetRuntime: "pc",
      });
      await new Promise((r) => setTimeout(r, 900));
    } catch {
      // fallback to fetching latest stored snapshot
    }
    try {
      const snap = await fetchLatestScreenApi();
      setPcScreenSnapshot(snap);
    } catch {
      // ignore fetch error
    }
  }, []);

  const updateAppWindow = useCallback(
    (appId: AppId, operation: "open" | "close" | "minimize" | "restore") => {
      setAppWindows((prev) => {
        const next = { ...prev };
        if (operation === "open" || operation === "restore") {
          if (appId === "inbox") {
            next.news = { ...next.news, open: false, minimized: false };
          } else if (appId === "news") {
            next.inbox = { ...next.inbox, open: false, minimized: false };
          }
          next[appId] = { open: true, minimized: false };
        } else if (operation === "minimize") {
          next[appId] = { open: true, minimized: true };
        } else if (operation === "close") {
          next[appId] = { open: false, minimized: false };
        }
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    if (appWindows.screen.open && !appWindows.screen.minimized) {
      setBrowserTelemetry(buildDisplayTelemetry());
      fetchLatestScreenApi()
        .then((snap) => setPcScreenSnapshot(snap))
        .catch(() => {});
    }
  }, [appWindows.screen.open, appWindows.screen.minimized, buildDisplayTelemetry]);

  const [cursor, setCursor] = useState<VirtualCursorState>({
    visible: false,
    x: 0,
    y: 0,
    clicking: false,
  });
  const cursorTimeoutRef = useRef<number | null>(null);

  const liveSessionRef = useRef<LiveSessionManager | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);

  const animateVirtualCursor = useCallback(
    (x: number, y: number, clicking: boolean, label?: string) => {
      if (cursorTimeoutRef.current) {
        window.clearTimeout(cursorTimeoutRef.current);
      }
      setCursor({ visible: true, x, y, clicking, label });
      cursorTimeoutRef.current = window.setTimeout(() => {
        setCursor((prev) => ({ ...prev, visible: false, clicking: false }));
      }, 1400);
    },
    [],
  );

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, appState]);

  const speakTextInIdle = useCallback(async (text: string) => {
    if (isMutedRef.current) return;
    setAppState("speaking");
    try {
      const audioBase64 = await getMayraAudio(text);
      if (audioBase64) {
        await playPCM(audioBase64);
      }
    } finally {
      setAppState("idle");
    }
  }, []);

  const announceIncomingMessage = useCallback(
    async (msg: IncomingMessageItem) => {
      const isBengali =
        languageRef.current === "bn" ||
        languageRef.current === "auto" ||
        /[\u0980-\u09FF]/.test(msg.text);

      const promptSpeech = isBengali
        ? `${msg.platform} থেকে ${msg.sender} মেসেজ পাঠিয়েছে: "${msg.text}"। আমি কি "${msg.draftReply}" অটো-রিপ্লাই পাঠাবো? আপনার পারমিশন দিন।`
        : `New message on ${msg.platform} from ${msg.sender}: "${msg.text}". Should I send the auto-reply "${msg.draftReply}"? Please confirm.`;

      setLiveCaption({ sender: "mayra", text: promptSpeech });

      if (isSessionActiveRef.current && liveSessionRef.current) {
        liveSessionRef.current.sendText(
          `[SYSTEM NOTIFICATION: New incoming message received on ${msg.platform} from "${msg.sender}": "${msg.text}". Suggested reply: "${msg.draftReply}". Read this message aloud to the user and ask for their permission before calling respondToIncomingMessage.]`,
        );
      } else {
        await speakTextInIdle(promptSpeech);
      }
    },
    [speakTextInIdle],
  );

  // Subscribe to real-time incoming messages, live Messenger/Facebook bridge & Brain SSE stream
  useEffect(() => {
    fetchAppsStateApi()
      .then((data) => {
        setConnectedApps(data.apps);
        setBridgeToken(data.bridgeToken);
        setMessengerLive(data.messengerLive);
        setFacebookLive(data.facebookLive);
        setPcAgent(data.pcAgent);
      })
      .catch(() => {});

    fetchBrainStateApi()
      .then((data) => {
        setBrainSkills(data.skills);
        setBrainEpisodes(data.episodes);
      })
      .catch(() => {});

    const es = new EventSource("/api/messages/stream");
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "init") {
          if (Array.isArray(data.messages)) {
            setIncomingMessages(data.messages);
          }
          if (Array.isArray(data.apps)) {
            setConnectedApps(data.apps);
          }
          if ("messengerLive" in data) {
            setMessengerLive(data.messengerLive ?? null);
          }
          if ("facebookLive" in data) {
            setFacebookLive(data.facebookLive ?? null);
          }
          if (data.pcAgent) {
            setPcAgent(data.pcAgent);
            if (data.pcAgent.hasScreenFrame) {
              fetchLatestScreenApi()
                .then((snap) => setPcScreenSnapshot(snap))
                .catch(() => {});
            }
          }
          if (Array.isArray(data.skills)) {
            setBrainSkills(data.skills);
          }
          if (Array.isArray(data.episodes)) {
            setBrainEpisodes(data.episodes);
          }
        } else if (data.type === "app_updated") {
          if (Array.isArray(data.apps)) {
            setConnectedApps(data.apps);
          }
          if ("messengerLive" in data) {
            setMessengerLive(data.messengerLive ?? null);
          }
          if ("facebookLive" in data) {
            setFacebookLive(data.facebookLive ?? null);
          }
        } else if (data.type === "pc_apps_updated" && data.pcAgent) {
          setPcAgent(data.pcAgent);
        } else if (data.type === "screen_updated") {
          if (data.pcAgent) {
            setPcAgent(data.pcAgent);
          }
          fetchLatestScreenApi()
            .then((snap) => setPcScreenSnapshot(snap))
            .catch(() => {});
        } else if (data.type === "brain_updated") {
          if (Array.isArray(data.skills)) {
            setBrainSkills(data.skills);
          }
          if (Array.isArray(data.episodes)) {
            setBrainEpisodes(data.episodes);
          }
        } else if (data.type === "incoming" && data.message) {
          const incoming = data.message as IncomingMessageItem;
          setIncomingMessages((prev) => {
            if (prev.some((m) => m.id === incoming.id)) return prev;
            return [incoming, ...prev];
          });
          updateAppWindow("inbox", "open");
          if (autoReplyEnabledRef.current) {
            announceIncomingMessage(incoming);
          }
        } else if (data.type === "updated" && data.message) {
          const updated = data.message as IncomingMessageItem;
          setIncomingMessages((prev) =>
            prev.map((m) => (m.id === updated.id ? updated : m)),
          );
        }
      } catch (err) {
        console.error("Failed to parse message stream event:", err);
      }
    };
    return () => {
      es.close();
    };
  }, [announceIncomingMessage, updateAppWindow]);

  const handleLoadNews = useCallback(
    async (query?: string) => {
      updateAppWindow("news", "open");
      setIsLoadingNews(true);
      try {
        const items = await fetchLatestNewsApi({ lang: languageRef.current, query });
        setNewsItems(items);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to load news.");
      } finally {
        setIsLoadingNews(false);
      }
    },
    [updateAppWindow],
  );

  const handleYouTubeSearch = useCallback(
    async (query: string) => {
      updateAppWindow("youtube", "open");
      setYoutubeQuery(query);
      setIsLoadingYouTube(true);
      try {
        const items = await searchYouTubeApi(query);
        setYoutubeVideos(items);
        return items;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to search YouTube.");
        return [];
      } finally {
        setIsLoadingYouTube(false);
      }
    },
    [updateAppWindow],
  );

  const handleGenerateImage = useCallback(
    async (prompt: string, aspectRatio = "1:1") => {
      updateAppWindow("image", "open");
      setIsGeneratingImage(true);
      try {
        const img = await generateImageApi(prompt, aspectRatio);
        setGeneratedImages((prev) => [img, ...prev]);
        setActiveGeneratedImage(img);
      } finally {
        setIsGeneratingImage(false);
      }
    },
    [updateAppWindow],
  );

  const handleAddCodeSnippets = useCallback(
    (incoming: CodeSnippetItem[], autoOpen = true) => {
      if (incoming.length === 0) return;
      const existingNormalized = new Set(
        codeSnippetsRef.current.map((s) => s.code.trim()),
      );
      const fresh: CodeSnippetItem[] = [];
      for (const item of incoming) {
        const key = item.code.trim();
        if (!key || existingNormalized.has(key)) continue;
        existingNormalized.add(key);
        fresh.push(item);
      }
      if (fresh.length > 0) {
        setCodeSnippets((prev) => [...fresh, ...prev]);
        setActiveCodeSnippet(fresh[0]);
      } else if (incoming[0]) {
        const matched = codeSnippetsRef.current.find(
          (s) => s.code.trim() === incoming[0].code.trim(),
        );
        if (matched) setActiveCodeSnippet(matched);
      }
      if (autoOpen && showCodeOnDisplayRef.current) {
        updateAppWindow("code", "open");
      }
    },
    [updateAppWindow],
  );

  const handleAppOperation = useCallback(
    async (
      appId: string,
      operation: "open" | "close" | "minimize" | "restore" | "inspect",
    ): Promise<string> => {
      const normalizedId = appId.toLowerCase().trim();
      if (isBuiltinAppId(normalizedId)) {
        if (operation === "inspect") {
          updateAppWindow(normalizedId, "open");
          return `Opened and inspecting '${normalizedId}' window.`;
        }
        if (normalizedId === "news" && operation === "open") {
          await handleLoadNews();
          return "Opened Live News window.";
        }
        updateAppWindow(normalizedId, operation);
        return `${operation}d built-in '${normalizedId}' app window.`;
      }

      const currentPc = pcAgentRef.current;
      const stripped = normalizedId.replace(/^pc:/, "");
      const matchedPcApp =
        currentPc.apps.find(
          (a) =>
            a.id.toLowerCase() === normalizedId ||
            a.name.toLowerCase() === stripped ||
            (a.exeName && a.exeName.toLowerCase() === stripped),
        ) ||
        currentPc.apps.find(
          (a) =>
            a.name.toLowerCase().includes(stripped) ||
            stripped.includes(a.name.toLowerCase()),
        );

      const knownExternalUrls: Record<string, string> = {
        facebook: "https://www.facebook.com",
        messenger: "https://www.messenger.com",
        whatsapp: "https://web.whatsapp.com",
        instagram: "https://www.instagram.com",
        spotify: "https://open.spotify.com",
      };

      // Route to PC Desktop Agent if matched in installed PC apps or PC agent is connected (except pure web sites when not installed locally)
      if (
        matchedPcApp ||
        normalizedId.startsWith("pc:") ||
        (currentPc.connected && normalizedId !== "facebook" && normalizedId !== "messenger")
      ) {
        const targetId = matchedPcApp ? matchedPcApp.id : normalizedId;
        const targetName = matchedPcApp ? matchedPcApp.name : appId;
        await sendCompanionAppCommandApi(targetId, operation, {
          targetRuntime: "pc",
          appName: targetName,
        });
        return `Sent '${operation}' command to PC Desktop Agent for '${targetName}'.`;
      }

      const targetUrl = knownExternalUrls[normalizedId];
      if (targetUrl) {
        await sendCompanionAppCommandApi(normalizedId, operation);
        if (operation === "open" || operation === "restore") {
          setTimeout(() => {
            window.open(targetUrl, "_blank", "noopener,noreferrer");
          }, 500);
        }
        return `Sent '${operation}' command for '${normalizedId}'.`;
      }

      // Desktop app requested while PC Agent is not connected yet
      await sendCompanionAppCommandApi(normalizedId, operation, {
        targetRuntime: "pc",
        appName: appId,
      });
      if (!currentPc.connected) {
        updateAppWindow("apps", "open");
        return `PC Desktop Agent is not connected yet. Open Apps Center and run PC Desktop Agent (.zip) so Mayra can ${operation} '${appId}' on your PC.`;
      }
      return `Sent '${operation}' command for '${appId}'.`;
    },
    [handleLoadNews, updateAppWindow],
  );

  const handleApproveReply = useCallback(
    async (id: string, replyText?: string) => {
      const updated = await approveIncomingReplyApi(id, replyText);
      setIncomingMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      const confirmText =
        languageRef.current === "en"
          ? `Reply sent to ${updated.sender} on ${updated.platform}.`
          : `${updated.platform}-এ ${updated.sender}-কে রিপ্লাই পাঠানো হয়েছে।`;
      setLiveCaption({ sender: "mayra", text: confirmText });
      if (!isSessionActiveRef.current) {
        await speakTextInIdle(confirmText);
      }
    },
    [speakTextInIdle],
  );

  const handleDismissMessage = useCallback(async (id: string) => {
    const updated = await dismissIncomingMessageApi(id);
    setIncomingMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
  }, []);

  const handleTextCommandRef = useRef<(transcript: string) => Promise<void>>(async () => {});

  const executeUiActionImmediate = useCallback(
    async (action: UiAction): Promise<string> => {
      if (action.name === "manageAppWindow") {
        return handleAppOperation(action.args.appId, action.args.operation);
      }

      if (action.name === "searchYouTube") {
        const items = await handleYouTubeSearch(action.args.query);
        return items.length > 0
          ? `Searched YouTube for "${action.args.query}" (${items.length} results).`
          : `Searched YouTube for "${action.args.query}".`;
      }

      if (action.name === "clickElement") {
        const { target, x, y } = action.args;
        const resolved = resolveElementTarget(target, x, y);
        animateVirtualCursor(resolved.x, resolved.y, true, `Click: ${resolved.label}`);
        await new Promise((r) => setTimeout(r, 220));
        const clicked = triggerDomClick(resolved.element, resolved.x, resolved.y);
        return clicked
          ? `Clicked ${resolved.label}`
          : `Moved cursor and clicked at (${Math.round(resolved.x)}, ${Math.round(resolved.y)})`;
      }

      if (action.name === "playYouTubeVideo") {
        const { index, query, videoId } = action.args;
        updateAppWindow("youtube", "open");

        if (videoId) {
          const found = youtubeVideosRef.current.find((v) => v.videoId === videoId);
          const video: YouTubeVideoItem = found || {
            videoId,
            title: query || "YouTube Video",
            channel: "YouTube",
            duration: "",
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          };
          setActiveYouTubeVideo(video);
          return `Playing "${video.title}" in embedded YouTube player.`;
        }

        let list = youtubeVideosRef.current;
        if (query && (!list.length || typeof index !== "number")) {
          list = await handleYouTubeSearch(query);
        }

        if (!list.length) {
          return "No YouTube videos found to play.";
        }

        const zeroBasedIdx =
          typeof index === "number" && index >= 1
            ? Math.min(Math.floor(index) - 1, list.length - 1)
            : 0;
        const targetVideo = list[zeroBasedIdx];

        await new Promise((r) => setTimeout(r, 120));
        const songBtn = document.querySelector<HTMLElement>(
          `[data-action="youtube-item-${zeroBasedIdx + 1}"]`,
        );
        if (songBtn) {
          const rect = songBtn.getBoundingClientRect();
          animateVirtualCursor(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
            true,
            `Play #${zeroBasedIdx + 1}`,
          );
          await new Promise((r) => setTimeout(r, 220));
        }

        setActiveYouTubeVideo(targetVideo);
        return `Clicked and playing "${targetVideo.title}" inside Mayra YouTube player.`;
      }

      if (action.name === "respondToIncomingMessage") {
        const { decision, messageId, customReply } = action.args;
        const target = messageId
          ? incomingMessages.find((m) => m.id === messageId)
          : incomingMessages.find((m) => m.status === "pending");

        if (!target) {
          return "No pending incoming message found.";
        }
        if (decision === "reject") {
          await handleDismissMessage(target.id);
          return `Ignored message from ${target.sender}.`;
        }
        await handleApproveReply(target.id, customReply);
        return `Sent auto-reply to ${target.sender} on ${target.platform}.`;
      }

      if (action.name === "typeText") {
        const { text, pressEnter, append } = action.args;
        setShowTextInput(true);
        await new Promise((r) => setTimeout(r, 80));
        const inputEl = textInputRef.current;
        const nextValue =
          append && textInputValueRef.current
            ? `${textInputValueRef.current} ${text}`
            : text;

        if (inputEl) {
          const rect = inputEl.getBoundingClientRect();
          animateVirtualCursor(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
            false,
            "Typing...",
          );
          inputEl.focus();
          setReactInputValue(inputEl, nextValue);
        }
        setTextInput(nextValue);

        if (pressEnter && nextValue.trim()) {
          await new Promise((r) => setTimeout(r, 200));
          const sendBtn = document.querySelector<HTMLElement>('[data-action="send"]');
          if (sendBtn) {
            const rect = sendBtn.getBoundingClientRect();
            animateVirtualCursor(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
              true,
              "Enter / Send",
            );
          }
          setTextInput("");
          setShowTextInput(false);
          await handleTextCommandRef.current(nextValue);
          return `Typed "${nextValue}" and pressed Enter`;
        }
        return `Typed "${nextValue}"`;
      }

      if (action.name === "pressKey") {
        const { key } = action.args;
        const normalized = key.toLowerCase().trim();
        if (normalized === "escape" || normalized === "esc") {
          setAppWindows(DEFAULT_APP_WINDOWS);
          setShowTextInput(false);
          setShowPermissionModal(false);
          dispatchDomKey("Escape");
          return "Pressed Escape";
        }
        if (normalized === "enter" || key === "এন্টার") {
          if (showTextInput && textInputValueRef.current.trim()) {
            const msgToSend = textInputValueRef.current.trim();
            const sendBtn = document.querySelector<HTMLElement>('[data-action="send"]');
            if (sendBtn) {
              const rect = sendBtn.getBoundingClientRect();
              animateVirtualCursor(
                rect.left + rect.width / 2,
                rect.top + rect.height / 2,
                true,
                "Press Enter",
              );
            }
            setTextInput("");
            setShowTextInput(false);
            await handleTextCommandRef.current(msgToSend);
            return `Pressed Enter and sent "${msgToSend}"`;
          }
          dispatchDomKey("Enter", textInputRef.current);
          return "Pressed Enter";
        }
        if (normalized === "backspace") {
          if (textInputValueRef.current.length > 0) {
            const shortened = textInputValueRef.current.slice(0, -1);
            setTextInput(shortened);
          }
          dispatchDomKey("Backspace", textInputRef.current);
          return "Pressed Backspace";
        }
        const pressed = dispatchDomKey(key);
        return `Pressed ${pressed}`;
      }

      if (action.name === "sendMessage") {
        const { message, platform, target } = action.args;
        if (platform === "whatsapp") {
          const url = buildBrowserActionUrl({
            actionType: "whatsapp",
            query: message,
            target,
          });
          if (url) {
            setTimeout(() => {
              window.open(url, "_blank", "noopener,noreferrer");
            }, 600);
          }
          return `Opening WhatsApp to send "${message}"`;
        }

        setShowTextInput(true);
        await new Promise((r) => setTimeout(r, 80));
        if (textInputRef.current) {
          textInputRef.current.focus();
          setReactInputValue(textInputRef.current, message);
        }
        setTextInput(message);
        await new Promise((r) => setTimeout(r, 220));
        const sendBtn = document.querySelector<HTMLElement>('[data-action="send"]');
        if (sendBtn) {
          const rect = sendBtn.getBoundingClientRect();
          animateVirtualCursor(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
            true,
            "Send Message",
          );
        }
        setTextInput("");
        setShowTextInput(false);
        setMessages((prev) => [
          ...prev,
          { id: Date.now().toString(), sender: "user", text: message },
        ]);
        setLiveCaption({ sender: "user", text: message });
        if (!isSessionActiveRef.current) {
          await handleTextCommandRef.current(message);
        }
        return `Sent message: "${message}"`;
      }

      if (action.name === "searchFacebook") {
        const query = action.args.query.trim();
        const searchType = action.args.searchType === "top" ? "top" : "people";
        const op = searchType === "people" ? "search_profile" : "search_facebook";
        await sendCompanionAppCommandApi("facebook", op, { query, searchType });
        if (!facebookLiveRef.current) {
          const fbUrl = `https://www.facebook.com/search/${searchType}/?q=${encodeURIComponent(query)}`;
          window.open(fbUrl, "_blank", "noopener,noreferrer");
        }
        return `Searching Facebook (${searchType}) for "${query}".`;
      }

      if (action.name === "openFacebookProfile") {
        const { url, index, query } = action.args;
        let targetUrl =
          typeof url === "string" && url.startsWith("https://www.facebook.com/") ? url : "";

        if (!targetUrl && typeof index === "number" && facebookLiveRef.current?.searchResults?.length) {
          const idx = Math.max(0, Math.min(Math.floor(index) - 1, facebookLiveRef.current.searchResults.length - 1));
          const candidate = facebookLiveRef.current.searchResults[idx]?.url || "";
          if (candidate.startsWith("https://www.facebook.com/")) {
            targetUrl = candidate;
          }
        }

        if (!targetUrl && query && facebookLiveRef.current?.searchResults?.length) {
          const qLower = query.toLowerCase();
          const matched = facebookLiveRef.current.searchResults.find((r) =>
            r.name.toLowerCase().includes(qLower),
          );
          if (matched?.url.startsWith("https://www.facebook.com/")) {
            targetUrl = matched.url;
          }
        }

        if (targetUrl) {
          await sendCompanionAppCommandApi("facebook", "open_profile", { url: targetUrl });
          if (!facebookLiveRef.current) {
            window.open(targetUrl, "_blank", "noopener,noreferrer");
          }
          return `Opening Facebook profile: ${targetUrl}`;
        }

        if (query) {
          await sendCompanionAppCommandApi("facebook", "search_profile", {
            query,
            searchType: "people",
          });
          if (!facebookLiveRef.current) {
            window.open(
              `https://www.facebook.com/search/people/?q=${encodeURIComponent(query)}`,
              "_blank",
              "noopener,noreferrer",
            );
          }
          return `Searching Facebook profiles for "${query}".`;
        }

        return "Please search for a profile name on Facebook first.";
      }

      if (action.name === "openMessengerThread") {
        const threadName = action.args.threadName.trim();
        await sendCompanionAppCommandApi("messenger", "open_thread", { threadName });
        if (!messengerLiveRef.current) {
          window.open("https://www.messenger.com", "_blank", "noopener,noreferrer");
        }
        return `Opening Messenger thread "${threadName}".`;
      }

      if (action.name === "sendMessengerReply") {
        const message = action.args.message.trim();
        const threadName =
          action.args.threadName?.trim() || messengerLiveRef.current?.activeThread || "";
        await sendCompanionAppCommandApi("messenger", "send_reply", { threadName, message });
        return `Sent Messenger reply${threadName ? ` to "${threadName}"` : ""}: "${message}"`;
      }

      if (action.name === "executeLearnedSkill") {
        const steps = Array.isArray(action.args.steps) ? action.args.steps : [];
        const outcomes: string[] = [];
        for (const step of steps) {
          const s = step as SkillStep;
          if (!s || typeof s.tool !== "string") continue;
          const args = (s.args || {}) as Record<string, unknown>;
          if (s.tool === "getLatestNews") {
            await handleLoadNews(typeof args.query === "string" ? args.query : undefined);
            outcomes.push("Loaded latest news");
          } else if (s.tool === "readMessenger") {
            if (typeof args.threadName === "string" && args.threadName.trim()) {
              await sendCompanionAppCommandApi("messenger", "open_thread", {
                threadName: args.threadName.trim(),
              });
            }
            outcomes.push("Checked Messenger");
          } else if (
            s.tool === "searchFacebook" ||
            s.tool === "openFacebookProfile" ||
            s.tool === "openMessengerThread" ||
            s.tool === "sendMessengerReply" ||
            s.tool === "searchYouTube" ||
            s.tool === "playYouTubeVideo" ||
            s.tool === "generateImage" ||
            s.tool === "showCodeOnDisplay" ||
            s.tool === "startScreenShare" ||
            s.tool === "pcScreenClick" ||
            s.tool === "pcTypeAndEnter" ||
            s.tool === "manageAppWindow" ||
            s.tool === "clickElement" ||
            s.tool === "typeText" ||
            s.tool === "pressKey" ||
            s.tool === "sendMessage" ||
            s.tool === "executeBrowserAction"
          ) {
            const res = await executeUiActionImmediate({
              name: s.tool,
              args,
            } as UiAction);
            outcomes.push(res);
          }
        }
        return outcomes.length > 0
          ? `Executed learned skill "${action.args.skillName}": ${outcomes.join(" · ")}`
          : `Executed learned skill "${action.args.skillName}".`;
      }

      if (action.name === "generateImage") {
        await handleGenerateImage(
          action.args.prompt,
          action.args.aspectRatio || "1:1",
        );
        return `Generated and opened image for "${action.args.prompt}".`;
      }

      if (action.name === "showCodeOnDisplay") {
        const snippet: CodeSnippetItem = {
          id: `code-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: action.args.title || "Generated Code",
          language: action.args.language || "text",
          filename: action.args.filename || "code.txt",
          code: action.args.code || "",
          summary: action.args.summary,
          createdAt: new Date().toISOString(),
        };
        handleAddCodeSnippets([snippet], true);
        return `Displayed "${snippet.title}" code on screen.`;
      }

      if (action.name === "startScreenShare") {
        updateAppWindow("screen", "open");
        await startBrowserScreenShare();
        if (action.args.autoAnalyze) {
          await handleAnalyzeScreen();
        }
        return "Full Display Share started. Mayra can now see your screen, taskbar, mouse, videos, and images live.";
      }

      if (action.name === "pcScreenClick") {
        const { x, y, button, label } = action.args;
        animateVirtualCursor(
          Math.min(Math.max(x, 0), window.innerWidth),
          Math.min(Math.max(y, 0), window.innerHeight),
          true,
          label ? `PC Click: ${label}` : `PC Click (${x}, ${y})`,
        );
        await sendCompanionAppCommandApi("pc-input", "pc_mouse_click", {
          targetRuntime: "pc",
          x,
          y,
          button: button || "left",
        });
        return `Clicked PC display at (${x}, ${y})${label ? ` (${label})` : ""}.`;
      }

      if (action.name === "pcTypeAndEnter") {
        const { text, pressEnter, key } = action.args;
        await sendCompanionAppCommandApi("pc-input", "pc_type_and_key", {
          targetRuntime: "pc",
          text: text || "",
          pressEnter: Boolean(pressEnter),
          key: key || "",
        });
        return `Sent PC keyboard input${text ? ` "${text}"` : ""}${pressEnter ? " + Enter" : key ? ` + ${key}` : ""}.`;
      }

      if (action.name === "executeBrowserAction") {
        if (action.args.actionType === "youtube" && action.args.query) {
          await handleYouTubeSearch(action.args.query);
          return `Searched YouTube for "${action.args.query}" inside Mayra.`;
        }
        const url = buildBrowserActionUrl(action.args);
        if (url) {
          setTimeout(() => {
            window.open(url, "_blank", "noopener,noreferrer");
          }, 800);
          return `Opened ${url}`;
        }
        return "No valid URL to open";
      }

      return "Action completed";
    },
    [
      animateVirtualCursor,
      handleAddCodeSnippets,
      handleAnalyzeScreen,
      handleAppOperation,
      handleApproveReply,
      handleDismissMessage,
      handleGenerateImage,
      handleLoadNews,
      handleYouTubeSearch,
      incomingMessages,
      showTextInput,
      startBrowserScreenShare,
      updateAppWindow,
    ],
  );

  const handleResolvePendingAction = useCallback(
    async (decision: "approve" | "deny"): Promise<string> => {
      const current = pendingActionRef.current;
      if (!current) {
        return "No pending action waiting for permission.";
      }
      setPendingAction(null);
      pendingActionRef.current = null;
      if (decision === "deny") {
        return "Action cancelled by user.";
      }
      return executeUiActionImmediate(current.action);
    },
    [executeUiActionImmediate],
  );

  const executeUiAction = useCallback(
    async (action: UiAction): Promise<string> => {
      if (action.name === "confirmPendingAction") {
        return handleResolvePendingAction(action.args.decision);
      }

      // respondToIncomingMessage is already triggered only after explicit permission;
      // generateImage, showCodeOnDisplay, and startScreenShare (which triggers browser's native picker) run directly.
      if (
        action.name === "respondToIncomingMessage" ||
        action.name === "generateImage" ||
        action.name === "showCodeOnDisplay" ||
        action.name === "startScreenShare"
      ) {
        return executeUiActionImmediate(action);
      }

      if (requirePermissionRef.current) {
        const isBn = languageRef.current !== "en";
        const desc = describeUiAction(action, isBn);
        const req: PendingActionRequest = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          description: desc,
          action,
          createdAt: new Date().toISOString(),
        };
        setPendingAction(req);
        pendingActionRef.current = req;
        return `Waiting for user permission: ${desc}`;
      }

      return executeUiActionImmediate(action);
    },
    [executeUiActionImmediate, handleResolvePendingAction],
  );

  const handleTextCommand = useCallback(
    async (finalTranscript: string) => {
      if (!finalTranscript.trim()) {
        setAppState("idle");
        return;
      }

      setMessages((prev) => [
        ...prev,
        { id: Date.now().toString(), sender: "user", text: finalTranscript },
      ]);
      setLiveCaption({ sender: "user", text: finalTranscript });

      // If live session is active, send text through it
      if (isSessionActiveRef.current && liveSessionRef.current) {
        liveSessionRef.current.sendText(finalTranscript);
        return;
      }

      setErrorMessage(null);
      setAppState("processing");

      try {
        // 1. Check for fast-path browser commands
        const commandResult = processCommand(finalTranscript);

        if (commandResult.isBrowserAction) {
          const ytMatch = finalTranscript.toLowerCase().trim().match(/^play\s+(.+?)\s+on\s+youtube$/);
          if (ytMatch) {
            const songQuery = ytMatch[1].trim();
            if (requirePermissionRef.current) {
              const promptMsg =
                languageRef.current === "en"
                  ? `May I search and play "${songQuery}" on YouTube? Please approve.`
                  : `আমি কি YouTube-এ "${songQuery}" সার্চ করে প্লে করবো? আপনার পারমিশন দিন।`;
              await executeUiAction({ name: "playYouTubeVideo", args: { query: songQuery } });
              setMessages((prev) => [
                ...prev,
                { id: Date.now().toString() + "-m", sender: "mayra", text: promptMsg },
              ]);
              setLiveCaption({ sender: "mayra", text: promptMsg });
              if (!isMuted) {
                await speakTextInIdle(promptMsg);
              } else {
                setAppState("idle");
              }
              return;
            }

            const items = await handleYouTubeSearch(songQuery);
            if (items.length > 0) {
              setActiveYouTubeVideo(items[0]);
            }
            const ytMsg =
              items.length > 0
                ? `Playing "${items[0].title}" on YouTube.`
                : commandResult.action;
            setMessages((prev) => [
              ...prev,
              { id: Date.now().toString() + "-m", sender: "mayra", text: ytMsg },
            ]);
            setLiveCaption({ sender: "mayra", text: ytMsg });
            if (!isMuted) {
              await speakTextInIdle(ytMsg);
            } else {
              setAppState("idle");
            }
            return;
          }

          if (requirePermissionRef.current && commandResult.url) {
            const promptMsg =
              languageRef.current === "en"
                ? `${commandResult.action} — please approve to open.`
                : `পারমিশন দিন: ${commandResult.action}`;
            await executeUiAction({
              name: "executeBrowserAction",
              args: { actionType: "open", query: commandResult.url },
            });
            setMessages((prev) => [
              ...prev,
              { id: Date.now().toString() + "-m", sender: "mayra", text: promptMsg },
            ]);
            setLiveCaption({ sender: "mayra", text: promptMsg });
            if (!isMuted) {
              await speakTextInIdle(promptMsg);
            } else {
              setAppState("idle");
            }
            return;
          }

          const responseText = commandResult.action;
          setMessages((prev) => [
            ...prev,
            { id: Date.now().toString() + "-m", sender: "mayra", text: responseText },
          ]);
          setLiveCaption({ sender: "mayra", text: responseText });

          if (!isMuted) {
            await speakTextInIdle(responseText);
          } else {
            setAppState("idle");
          }

          setTimeout(() => {
            if (commandResult.url) {
              window.open(commandResult.url, "_blank", "noopener,noreferrer");
            }
          }, 1200);
          return;
        }

        // 2. General Chat, News, YouTube, Inbox, Apps, Display Vision & UI Action Tools
        const chatResult = await getMayraChatResult(
          finalTranscript,
          messagesRef.current,
          languageRef.current,
          undefined,
          buildDisplayTelemetry(),
        );

        if (chatResult.news && chatResult.news.length > 0) {
          setNewsItems(chatResult.news);
          updateAppWindow("news", "open");
        }

        if (chatResult.youtubeResults && chatResult.youtubeResults.length > 0) {
          setYoutubeVideos(chatResult.youtubeResults);
          if (chatResult.youtubeQuery) {
            setYoutubeQuery(chatResult.youtubeQuery);
          }
          if (!requirePermissionRef.current) {
            updateAppWindow("youtube", "open");
          }
        }

        if (chatResult.generatedImages && chatResult.generatedImages.length > 0) {
          setGeneratedImages((prev) => [...chatResult.generatedImages, ...prev]);
          setActiveGeneratedImage(chatResult.generatedImages[0]);
          updateAppWindow("image", "open");
        }

        const extractedMdCode = extractMarkdownCodeSnippets(chatResult.text);
        const combinedSnippets = [...(chatResult.codeSnippets || []), ...extractedMdCode];
        if (combinedSnippets.length > 0) {
          handleAddCodeSnippets(combinedSnippets, true);
        }

        let queuedPermissionNotice: string | null = null;
        for (const act of chatResult.actions) {
          const outcome = await executeUiAction(act);
          if (outcome.startsWith("Waiting for user permission:")) {
            queuedPermissionNotice = outcome.replace("Waiting for user permission:", "").trim();
          }
        }

        const replyText = queuedPermissionNotice
          ? `${chatResult.text} (${queuedPermissionNotice})`
          : chatResult.text;

        setMessages((prev) => [
          ...prev,
          { id: Date.now().toString() + "-m", sender: "mayra", text: replyText },
        ]);
        setLiveCaption({ sender: "mayra", text: replyText });

        if (!isMuted) {
          await speakTextInIdle(replyText);
        } else {
          setAppState("idle");
        }
      } catch (error) {
        console.error("Failed to process command:", error);
        setErrorMessage(
          error instanceof Error ? error.message : "Failed to reach Mayra server.",
        );
        setAppState("idle");
      }
    },
    [
      buildDisplayTelemetry,
      executeUiAction,
      handleAddCodeSnippets,
      handleYouTubeSearch,
      isMuted,
      speakTextInIdle,
      updateAppWindow,
    ],
  );

  useEffect(() => {
    handleTextCommandRef.current = handleTextCommand;
  }, [handleTextCommand]);

  useEffect(() => {
    return () => {
      if (liveTelemetryIntervalRef.current) {
        window.clearInterval(liveTelemetryIntervalRef.current);
        liveTelemetryIntervalRef.current = null;
      }
      stopBrowserScreenShare();
      if (liveSessionRef.current) {
        liveSessionRef.current.stop();
      }
      if (cursorTimeoutRef.current) {
        window.clearTimeout(cursorTimeoutRef.current);
      }
    };
  }, [stopBrowserScreenShare]);

  const toggleListening = async () => {
    if (isSessionActive) {
      setIsSessionActive(false);
      if (liveTelemetryIntervalRef.current) {
        window.clearInterval(liveTelemetryIntervalRef.current);
        liveTelemetryIntervalRef.current = null;
      }
      if (liveSessionRef.current) {
        liveSessionRef.current.stop();
        liveSessionRef.current = null;
      }
      setAppState("idle");
      resetMayraSession();
    } else {
      try {
        setErrorMessage(null);
        setIsSessionActive(true);
        resetMayraSession();

        const session = new LiveSessionManager();
        session.isMuted = isMuted;
        liveSessionRef.current = session;

        session.onStateChange = (state) => {
          setAppState(state);
          if (state === "idle") {
            setIsSessionActive(false);
          }
        };

        session.onMessage = (sender, text) => {
          setMessages((prev) => [
            ...prev,
            { id: Date.now().toString() + "-" + sender, sender, text },
          ]);
          setLiveCaption({ sender, text });
          if (sender === "mayra") {
            const mdSnippets = extractMarkdownCodeSnippets(text);
            if (mdSnippets.length > 0) {
              handleAddCodeSnippets(mdSnippets, true);
            }
          }
        };

        session.onLiveTranscript = (sender, text) => {
          if (text) {
            setLiveCaption({ sender, text });
          }
        };

        session.onNews = (items) => {
          setNewsItems(items);
          updateAppWindow("news", "open");
        };

        session.onYouTubeResults = (items, query) => {
          setYoutubeVideos(items);
          if (query) setYoutubeQuery(query);
          if (!requirePermissionRef.current) {
            updateAppWindow("youtube", "open");
          } else {
            const req: PendingActionRequest = {
              id: `${Date.now()}-yt`,
              description:
                languageRef.current !== "en"
                  ? `YouTube-এ "${query || "গান"}" সার্চ রেজাল্ট ওপেন করতে চান?`
                  : `Open YouTube search results for "${query || "song"}"?`,
              action: { name: "manageAppWindow", args: { appId: "youtube", operation: "open" } },
              createdAt: new Date().toISOString(),
            };
            setPendingAction(req);
            pendingActionRef.current = req;
          }
        };

        session.onGeneratedImage = (img) => {
          setGeneratedImages((prev) => [img, ...prev]);
          setActiveGeneratedImage(img);
          updateAppWindow("image", "open");
        };

        session.onCodeSnippet = (snippet) => {
          handleAddCodeSnippets([snippet], true);
        };

        session.onAction = async (action) => {
          return executeUiAction(action);
        };

        session.onCommand = (url) => {
          setTimeout(() => {
            window.open(url, "_blank", "noopener,noreferrer");
          }, 1000);
        };

        session.onError = (message) => {
          setErrorMessage(message);
        };

        await session.start(languageRef.current);
        session.sendTelemetry(buildDisplayTelemetry());
        if (liveTelemetryIntervalRef.current) {
          window.clearInterval(liveTelemetryIntervalRef.current);
        }
        liveTelemetryIntervalRef.current = window.setInterval(() => {
          if (liveSessionRef.current) {
            liveSessionRef.current.sendTelemetry(buildDisplayTelemetry());
          }
        }, 2000);
      } catch (e) {
        console.error("Failed to start session", e);
        if (liveTelemetryIntervalRef.current) {
          window.clearInterval(liveTelemetryIntervalRef.current);
          liveTelemetryIntervalRef.current = null;
        }
        const errName = e instanceof DOMException ? e.name : "";
        if (
          errName === "NotAllowedError" ||
          errName === "PermissionDeniedError" ||
          errName === "NotFoundError"
        ) {
          setShowPermissionModal(true);
        } else {
          setErrorMessage(
            e instanceof Error ? e.message : "Failed to start live session.",
          );
        }
        setIsSessionActive(false);
        setAppState("idle");
      }
    }
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;

    const value = textInput;
    setTextInput("");
    setShowTextInput(false);
    handleTextCommand(value);
  };

  const cycleLanguage = () => {
    const idx = LANGUAGE_CYCLE.indexOf(language);
    const next = LANGUAGE_CYCLE[(idx + 1) % LANGUAGE_CYCLE.length];
    setLanguage(next);
  };

  const pendingMessages = incomingMessages.filter((m) => m.status === "pending");
  const latestPendingMessage = pendingMessages[0] || null;

  return (
    <div className="h-[100dvh] w-screen bg-[#050505] text-white flex flex-col items-center justify-between font-sans relative overflow-hidden m-0 p-0">
      <VirtualCursor cursor={cursor} />

      {showPermissionModal && (
        <PermissionModal onClose={() => setShowPermissionModal(false)} />
      )}

      {/* Cinematic Background Gradients */}
      <div className="absolute inset-0 w-full h-full overflow-hidden pointer-events-none">
        <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] bg-violet-900/20 blur-[120px] rounded-full" />
        <div className="absolute bottom-[-20%] right-[-10%] w-[50%] h-[50%] bg-pink-900/20 blur-[120px] rounded-full" />
      </div>

      {/* Header */}
      <header className="absolute top-0 left-0 w-full flex justify-between items-center z-20 shrink-0 px-4 py-4 md:px-12 md:py-6">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-violet-500 to-pink-500 flex items-center justify-center font-bold text-sm">
            M
          </div>
          <h1 className="text-xl font-serif font-medium tracking-wide opacity-90">Mayra</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-action="language"
            onClick={cycleLanguage}
            className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 transition-colors border border-white/10 flex items-center gap-1.5 text-xs font-medium text-white/80"
            title="Switch Language (Auto / বাংলা / English / हिन्दी)"
          >
            <Globe size={14} className="opacity-75" />
            <span>{LANGUAGE_LABELS[language]}</span>
          </button>

          <button
            type="button"
            data-action="screen"
            onClick={() => {
              const isVisible = appWindows.screen.open && !appWindows.screen.minimized;
              updateAppWindow("screen", isVisible ? "close" : "open");
            }}
            className={`relative p-2 rounded-full transition-colors border ${
              appWindows.screen.open && !appWindows.screen.minimized
                ? "bg-cyan-500/30 border-cyan-400/60 text-cyan-100"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="Full Display Vision & Control"
          >
            <Eye size={18} className="opacity-85" />
            {(isBrowserScreenSharing || (pcAgent.connected && pcAgent.hasScreenFrame)) && (
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse border border-black" />
            )}
          </button>

          <button
            type="button"
            data-action="apps"
            onClick={() => {
              const isVisible = appWindows.apps.open && !appWindows.apps.minimized;
              updateAppWindow("apps", isVisible ? "close" : "open");
            }}
            className={`p-2 rounded-full transition-colors border ${
              appWindows.apps.open && !appWindows.apps.minimized
                ? "bg-cyan-500/25 border-cyan-400/50 text-cyan-200"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="Apps & Permission Center"
          >
            <LayoutGrid size={18} className="opacity-85" />
          </button>

          <button
            type="button"
            data-action="brain"
            onClick={() => {
              const isVisible = appWindows.brain.open && !appWindows.brain.minimized;
              updateAppWindow("brain", isVisible ? "close" : "open");
            }}
            className={`relative p-2 rounded-full transition-colors border ${
              appWindows.brain.open && !appWindows.brain.minimized
                ? "bg-violet-500/25 border-violet-400/50 text-violet-200"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="Mayra Self-Learning Brain"
          >
            <Brain size={18} className="opacity-85" />
            {brainSkills.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-violet-500 text-[10px] font-bold flex items-center justify-center text-white">
                {brainSkills.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-action="image"
            onClick={() => {
              const isVisible = appWindows.image.open && !appWindows.image.minimized;
              updateAppWindow("image", isVisible ? "close" : "open");
            }}
            className={`relative p-2 rounded-full transition-colors border ${
              appWindows.image.open && !appWindows.image.minimized
                ? "bg-pink-500/25 border-pink-400/50 text-pink-200"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="Image Studio (Generate & View Images)"
          >
            <ImageIcon size={18} className="opacity-85" />
            {generatedImages.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-pink-500 text-[10px] font-bold flex items-center justify-center text-white">
                {generatedImages.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-action="code"
            onClick={() => {
              const isVisible = appWindows.code.open && !appWindows.code.minimized;
              updateAppWindow("code", isVisible ? "close" : "open");
            }}
            className={`relative p-2 rounded-full transition-colors border ${
              appWindows.code.open && !appWindows.code.minimized
                ? "bg-emerald-500/25 border-emerald-400/50 text-emerald-200"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="Code Display (Full Code & Copy)"
          >
            <Code2 size={18} className="opacity-85" />
            {codeSnippets.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-emerald-500 text-[10px] font-bold flex items-center justify-center text-white">
                {codeSnippets.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-action="youtube"
            onClick={() => {
              const isVisible = appWindows.youtube.open && !appWindows.youtube.minimized;
              updateAppWindow("youtube", isVisible ? "close" : "open");
            }}
            className={`p-2 rounded-full transition-colors border ${
              appWindows.youtube.open && !appWindows.youtube.minimized
                ? "bg-red-500/25 border-red-400/50 text-red-200"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="YouTube Player"
          >
            <Youtube size={18} className="opacity-85" />
          </button>

          <button
            type="button"
            data-action="inbox"
            onClick={() => {
              const isVisible = appWindows.inbox.open && !appWindows.inbox.minimized;
              updateAppWindow("inbox", isVisible ? "close" : "open");
            }}
            className={`relative p-2 rounded-full transition-colors border ${
              appWindows.inbox.open && !appWindows.inbox.minimized
                ? "bg-pink-500/25 border-pink-400/50 text-pink-200"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="Auto-Reply Inbox (Messenger / YouTube / Facebook)"
          >
            <Inbox size={18} className="opacity-85" />
            {pendingMessages.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-pink-500 text-[10px] font-bold flex items-center justify-center text-white">
                {pendingMessages.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-action="news"
            onClick={() => {
              const isVisible = appWindows.news.open && !appWindows.news.minimized;
              if (isVisible) {
                updateAppWindow("news", "close");
              } else {
                handleLoadNews();
              }
            }}
            className={`p-2 rounded-full transition-colors border ${
              appWindows.news.open && !appWindows.news.minimized
                ? "bg-violet-500/25 border-violet-400/50 text-violet-200"
                : "bg-white/5 hover:bg-white/10 border-white/10"
            }`}
            title="Latest News"
          >
            <Newspaper size={18} className="opacity-80" />
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              data-action="clear"
              onClick={() => {
                setMessages([]);
                setLiveCaption(null);
                resetMayraSession();
              }}
              className="p-2 rounded-full bg-white/5 hover:bg-red-500/20 hover:text-red-400 transition-colors border border-white/10"
              title="Clear Chat History"
            >
              <Trash2 size={18} className="opacity-70" />
            </button>
          )}

          <button
            type="button"
            data-action="mute"
            onClick={() => setIsMuted(!isMuted)}
            className="p-2 rounded-full bg-white/5 hover:bg-white/10 transition-colors border border-white/10"
            title={isMuted ? "Unmute" : "Mute"}
          >
            {isMuted ? (
              <VolumeX size={18} className="opacity-70" />
            ) : (
              <Volume2 size={18} className="opacity-70" />
            )}
          </button>
        </div>
      </header>

      {/* Main Content - Visualizer & Status */}
      <main className="absolute inset-0 flex flex-row items-center justify-between w-full h-full z-10 overflow-hidden pt-20 pb-24 px-4 md:px-12 pointer-events-none">
        {/* Left Column: Mayra Status */}
        <div className="flex w-[30%] lg:w-[25%] h-full flex-col justify-center gap-4 z-10">
          <div className="h-6">
            <AnimatePresence>
              {appState === "processing" && (
                <motion.div
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="flex items-center gap-2 text-cyan-300/80 text-sm md:text-base italic font-serif"
                >
                  <Loader2 size={16} className="animate-spin" />
                  Replying...
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Center Visualizer (Fixed Full Screen Background) */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-0">
          <Visualizer state={appState} />
        </div>

        {/* Right Column: User Status */}
        <div className="flex w-[30%] lg:w-[25%] h-full flex-col justify-center gap-4 z-10">
          <div className="h-6 flex justify-end">
            <AnimatePresence>
              {appState === "listening" && (
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="flex items-center gap-2 text-violet-300/80 text-sm md:text-base italic"
                >
                  <div className="w-2 h-2 rounded-full bg-violet-400 animate-pulse" />
                  Listening...
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </main>

      {/* Embedded YouTube Search & Player Panel */}
      <YouTubePanel
        isOpen={appWindows.youtube.open && !appWindows.youtube.minimized}
        videos={youtubeVideos}
        activeVideo={activeYouTubeVideo}
        searchQuery={youtubeQuery}
        isLoading={isLoadingYouTube}
        onMinimize={() => updateAppWindow("youtube", "minimize")}
        onClose={() => updateAppWindow("youtube", "close")}
        onSearch={(q) => {
          handleYouTubeSearch(q);
        }}
        onSelectVideo={(video) => {
          setActiveYouTubeVideo(video);
        }}
      />

      {/* Auto-Reply Inbox Panel */}
      <InboxPanel
        isOpen={appWindows.inbox.open && !appWindows.inbox.minimized}
        messages={incomingMessages}
        autoReplyEnabled={autoReplyEnabled}
        onToggleAutoReply={() => setAutoReplyEnabled(!autoReplyEnabled)}
        onMinimize={() => updateAppWindow("inbox", "minimize")}
        onClose={() => updateAppWindow("inbox", "close")}
        onApproveReply={handleApproveReply}
        onDismissMessage={handleDismissMessage}
        onReadAloud={(msg) => {
          announceIncomingMessage(msg);
        }}
        onReceiveMessage={async (params) => {
          await submitIncomingMessageApi(params);
        }}
      />

      {/* Apps & Permission Center Panel */}
      <AppsManagerPanel
        isOpen={appWindows.apps.open && !appWindows.apps.minimized}
        appWindows={appWindows}
        connectedApps={connectedApps}
        bridgeToken={bridgeToken}
        messengerLive={messengerLive}
        facebookLive={facebookLive}
        pcAgent={pcAgent}
        requirePermission={requirePermission}
        onToggleRequirePermission={() => setRequirePermission(!requirePermission)}
        showCodeOnDisplay={showCodeOnDisplay}
        onToggleShowCodeOnDisplay={() => setShowCodeOnDisplay((v) => !v)}
        onMinimize={() => updateAppWindow("apps", "minimize")}
        onClose={() => updateAppWindow("apps", "close")}
        onAppOperation={(appId, op) => {
          executeUiAction({ name: "manageAppWindow", args: { appId, operation: op } });
        }}
        onInspectUrl={inspectPublicUrlApi}
        onSearchFacebook={(query, searchType) => {
          executeUiAction({ name: "searchFacebook", args: { query, searchType } });
        }}
        onOpenFacebookProfile={(url) => {
          executeUiAction({ name: "openFacebookProfile", args: { url } });
        }}
        onOpenMessengerThread={(threadName) => {
          executeUiAction({ name: "openMessengerThread", args: { threadName } });
        }}
        onSendMessengerReply={(threadName, message) => {
          executeUiAction({ name: "sendMessengerReply", args: { threadName, message } });
        }}
      />

      {/* Image Studio Panel */}
      <ImagePanel
        isOpen={appWindows.image.open && !appWindows.image.minimized}
        images={generatedImages}
        activeImage={activeGeneratedImage}
        isGenerating={isGeneratingImage}
        onSelectImage={setActiveGeneratedImage}
        onGenerateImage={handleGenerateImage}
        onMinimize={() => updateAppWindow("image", "minimize")}
        onClose={() => updateAppWindow("image", "close")}
      />

      {/* Code Display Panel */}
      <CodePanel
        isOpen={appWindows.code.open && !appWindows.code.minimized}
        snippets={codeSnippets}
        activeSnippet={activeCodeSnippet}
        showCodeOnDisplay={showCodeOnDisplay}
        onToggleShowCodeOnDisplay={() => setShowCodeOnDisplay((v) => !v)}
        onSelectSnippet={setActiveCodeSnippet}
        onClearSnippets={() => {
          setCodeSnippets([]);
          setActiveCodeSnippet(null);
        }}
        onMinimize={() => updateAppWindow("code", "minimize")}
        onClose={() => updateAppWindow("code", "close")}
      />

      {/* Full Display Vision Panel */}
      <ScreenVisionPanel
        isOpen={appWindows.screen.open && !appWindows.screen.minimized}
        isBrowserScreenSharing={isBrowserScreenSharing}
        browserPreviewUrl={browserScreenPreviewUrl}
        pcScreenPreview={pcScreenSnapshot}
        browserTelemetry={browserTelemetry}
        pcAgent={pcAgent}
        analysisResult={screenAnalysisResult}
        isAnalyzing={isAnalyzingScreen}
        onStartScreenShare={startBrowserScreenShare}
        onStopScreenShare={stopBrowserScreenShare}
        onAnalyzeScreen={handleAnalyzeScreen}
        onRefreshPcScreen={handleRefreshPcScreen}
        onMinimize={() => updateAppWindow("screen", "minimize")}
        onClose={() => updateAppWindow("screen", "close")}
      />

      {/* Self-Learning Brain Panel */}
      <BrainPanel
        isOpen={appWindows.brain.open && !appWindows.brain.minimized}
        skills={brainSkills}
        episodes={brainEpisodes}
        autoLearnEnabled={autoLearnEnabled}
        onToggleAutoLearn={() => setAutoLearnEnabled(!autoLearnEnabled)}
        onMinimize={() => updateAppWindow("brain", "minimize")}
        onClose={() => updateAppWindow("brain", "close")}
        onLearnCommand={async (command, instruction) => {
          await learnBrainCommandApi(command, instruction);
        }}
        onRunSkill={async (skill) => {
          const res = await runLearnedSkillApi(skill.id);
          await executeUiAction(res.action);
        }}
        onDeleteSkill={async (id) => {
          await deleteLearnedSkillApi(id);
        }}
      />

      {/* Latest News Floating Panel */}
      <AnimatePresence>
        {appWindows.news.open && !appWindows.news.minimized && (
          <motion.aside
            initial={{ opacity: 0, x: 30 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 30 }}
            className="absolute top-20 right-4 md:right-12 z-30 w-[calc(100vw-2rem)] max-w-sm max-h-[60dvh] bg-black/75 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <div className="flex items-center gap-2 text-sm font-medium text-violet-200">
                <Newspaper size={15} />
                <span>Latest News ({LANGUAGE_LABELS[language]})</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateAppWindow("news", "minimize")}
                  className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                  title="Minimize News"
                >
                  <Minus size={15} />
                </button>
                <button
                  type="button"
                  data-action="close"
                  onClick={() => updateAppWindow("news", "close")}
                  className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                  title="Close"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="p-3 overflow-y-auto scrollbar-hide space-y-2">
              {isLoadingNews ? (
                <div className="flex items-center justify-center py-8 text-white/60 text-sm gap-2">
                  <Loader2 size={16} className="animate-spin" />
                  <span>Loading headlines...</span>
                </div>
              ) : newsItems.length === 0 ? (
                <p className="text-center py-6 text-white/50 text-xs">No headlines loaded yet.</p>
              ) : (
                newsItems.map((item, idx) => (
                  <a
                    key={idx}
                    href={item.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 transition-colors group"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs md:text-sm text-white/90 leading-snug group-hover:text-violet-200 transition-colors">
                        {item.title}
                      </p>
                      <ExternalLink
                        size={12}
                        className="shrink-0 mt-0.5 text-white/40 group-hover:text-violet-300"
                      />
                    </div>
                    {item.source && (
                      <p className="mt-1.5 text-[11px] text-white/45">{item.source}</p>
                    )}
                  </a>
                ))
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Controls */}
      <footer className="absolute bottom-0 left-0 w-full flex flex-col items-center justify-center pb-6 md:pb-8 z-20 shrink-0 gap-2.5 px-4">
        {/* Minimized Apps Dock */}
        <AnimatePresence>
          {(Object.keys(appWindows) as AppId[]).some(
            (id) => appWindows[id].open && appWindows[id].minimized,
          ) && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-full bg-black/70 border border-white/15 backdrop-blur-md shadow-lg"
            >
              {(Object.keys(appWindows) as AppId[])
                .filter((id) => appWindows[id].open && appWindows[id].minimized)
                .map((id) => (
                  <div
                    key={id}
                    className="flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-white/10 text-xs text-white/90"
                  >
                    <button
                      type="button"
                      onClick={() => updateAppWindow(id, "restore")}
                      className="flex items-center gap-1 hover:text-cyan-200 transition-colors"
                      title={`Restore ${APP_DISPLAY_NAMES[id]}`}
                    >
                      <Maximize2 size={11} />
                      <span>{APP_DISPLAY_NAMES[id]}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateAppWindow(id, "close")}
                      className="p-0.5 rounded-full hover:bg-red-500/30 text-white/50 hover:text-white"
                      title={`Close ${APP_DISPLAY_NAMES[id]}`}
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Permission-First Approval Banner */}
        <AnimatePresence>
          {pendingAction && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              className="max-w-lg w-full px-4 py-2.5 rounded-2xl bg-black/80 border border-amber-400/40 backdrop-blur-xl shadow-xl flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <ShieldAlert size={16} className="text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] text-amber-300 font-medium">Permission Required</p>
                  <p className="text-xs text-white/95 truncate">{pendingAction.description}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-action="approve-action"
                  onClick={() => handleResolvePendingAction("approve")}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/40 text-emerald-100 text-xs font-medium flex items-center gap-1"
                >
                  <Check size={13} />
                  <span>Approve</span>
                </button>
                <button
                  type="button"
                  data-action="deny-action"
                  onClick={() => handleResolvePendingAction("deny")}
                  className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 text-white/70 hover:text-red-200 text-xs"
                >
                  Deny
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Quick Permission Prompt for Pending Auto-Reply */}
        <AnimatePresence>
          {latestPendingMessage && !(appWindows.inbox.open && !appWindows.inbox.minimized) && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              className="max-w-lg w-full px-4 py-2.5 rounded-2xl bg-black/75 border border-pink-400/35 backdrop-blur-xl shadow-xl flex items-center justify-between gap-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-pink-300 font-medium">
                  {latestPendingMessage.platform} · {latestPendingMessage.sender}
                </p>
                <p className="text-xs text-white/90 truncate">{latestPendingMessage.text}</p>
                <p className="text-[11px] text-emerald-200/80 truncate">
                  Reply: &ldquo;{latestPendingMessage.draftReply}&rdquo;
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-action="approve-reply"
                  onClick={() => handleApproveReply(latestPendingMessage.id)}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/40 text-emerald-100 text-xs font-medium flex items-center gap-1"
                  title="Approve & Send Auto-Reply"
                >
                  <Check size={13} />
                  <span>Send</span>
                </button>
                <button
                  type="button"
                  data-action="reject-reply"
                  onClick={() => handleDismissMessage(latestPendingMessage.id)}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 text-white/60 hover:text-red-200"
                  title="Ignore"
                >
                  <X size={13} />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {liveCaption && (
            <motion.div
              key={liveCaption.text.slice(0, 24)}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="max-w-xl px-4 py-2 rounded-2xl bg-black/55 border border-white/10 backdrop-blur-md text-center text-xs md:text-sm text-white/90 shadow-lg"
            >
              <span className="font-semibold text-violet-300 mr-1.5">
                {liveCaption.sender === "user" ? "You:" : "Mayra:"}
              </span>
              <span>{liveCaption.text}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {errorMessage && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="px-4 py-2 rounded-full bg-red-500/20 border border-red-500/40 text-red-200 text-xs backdrop-blur-md flex items-center gap-2 max-w-md"
            >
              <span className="truncate">{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-red-300 hover:text-white ml-1"
                aria-label="Dismiss error"
              >
                ✕
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showTextInput && (
            <motion.form
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              onSubmit={handleTextSubmit}
              className="w-full max-w-md flex items-center gap-2 bg-white/5 border border-white/10 rounded-full p-1 pl-4 backdrop-blur-md shadow-2xl"
            >
              <input
                ref={textInputRef}
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Type a message to Mayra..."
                className="flex-1 bg-transparent border-none outline-none text-white placeholder:text-white/30 text-sm"
                autoFocus
              />
              <button
                type="submit"
                data-action="send"
                disabled={!textInput.trim()}
                title="Send"
                className="p-2 rounded-full bg-violet-500 hover:bg-violet-600 disabled:opacity-50 disabled:hover:bg-violet-500 transition-colors"
              >
                <Send size={16} />
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        <div className="flex items-center gap-4">
          <button
            type="button"
            data-action="session-toggle"
            onClick={toggleListening}
            className={`
              group relative flex items-center gap-3 px-8 py-4 rounded-full font-medium tracking-wide transition-all duration-300 shadow-2xl
              ${
                isSessionActive
                  ? "bg-red-500/20 text-red-400 border border-red-500/50 hover:bg-red-500/30"
                  : "bg-white/10 text-white border border-white/20 hover:bg-white/20 hover:scale-105"
              }
            `}
          >
            {isSessionActive ? (
              <>
                <MicOff size={20} />
                <span>End Session</span>
              </>
            ) : (
              <>
                <Mic size={20} className="group-hover:animate-bounce" />
                <span>Start Session</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-action="keyboard"
            onClick={() => setShowTextInput(!showTextInput)}
            className={`p-4 rounded-full border transition-colors shadow-2xl ${
              showTextInput
                ? "bg-violet-500/25 border-violet-400/50 text-violet-200"
                : "bg-white/5 border-white/10 hover:bg-white/10"
            }`}
            title="Type instead"
          >
            <Keyboard size={20} className="opacity-70" />
          </button>
        </div>
        <div ref={messagesEndRef} className="hidden" />
      </footer>
    </div>
  );
}
