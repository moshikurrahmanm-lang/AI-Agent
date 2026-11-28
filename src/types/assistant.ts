export type LanguagePreference = "auto" | "bn" | "en" | "hi";

export type AppId =
  | "youtube"
  | "inbox"
  | "news"
  | "apps"
  | "brain"
  | "image"
  | "code"
  | "screen";

export interface AppWindowState {
  open: boolean;
  minimized: boolean;
}

export interface MessengerThreadSnapshot {
  name: string;
  snippet: string;
  unread: boolean;
  url?: string;
}

export interface MessengerMessageSnapshot {
  sender: string;
  text: string;
  direction: "incoming" | "outgoing";
}

export interface MessengerLiveSnapshot {
  activeThread: string;
  unreadCount: number;
  threads: MessengerThreadSnapshot[];
  activeMessages: MessengerMessageSnapshot[];
  updatedAt: string;
}

export interface FacebookSearchResult {
  name: string;
  url: string;
  subtitle?: string;
}

export interface FacebookLiveSnapshot {
  currentUrl: string;
  pageTitle: string;
  heading?: string;
  friendsVisible?: string;
  searchResults: FacebookSearchResult[];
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

export interface ScreenVisionSnapshot {
  source: "browser" | "pc-agent" | "none";
  width: number;
  height: number;
  updatedAt?: string;
  dataUrl?: string;
  telemetry?: DisplayTelemetry | null;
  pcDesktop?: PcDesktopTelemetry | null;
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

export interface SkillStep {
  tool: string;
  args: Record<string, unknown>;
  note?: string;
}

export interface LearnedSkillItem {
  id: string;
  name: string;
  triggerPhrases: string[];
  description: string;
  steps: SkillStep[];
  learnedFrom: string;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string;
}

export interface LearningEpisodeItem {
  id: string;
  userCommand: string;
  gapReason: string;
  learnedSkillId?: string;
  resolutionSummary: string;
  status: "learned" | "executed";
  createdAt: string;
}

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

export type MessagePlatform = "Messenger" | "YouTube" | "Facebook" | "WhatsApp" | "Other";

export interface IncomingMessageItem {
  id: string;
  platform: MessagePlatform;
  sender: string;
  text: string;
  draftReply: string;
  status: "pending" | "replied" | "dismissed";
  sentReply?: string;
  createdAt: string;
  repliedAt?: string;
}

export type UiAction =
  | { name: "clickElement"; args: { target?: string; x?: number; y?: number } }
  | { name: "typeText"; args: { text: string; pressEnter?: boolean; append?: boolean } }
  | { name: "pressKey"; args: { key: string } }
  | { name: "sendMessage"; args: { message: string; platform?: string; target?: string } }
  | { name: "executeBrowserAction"; args: { actionType?: string; query?: string; target?: string } }
  | { name: "searchYouTube"; args: { query: string } }
  | { name: "playYouTubeVideo"; args: { index?: number; query?: string; videoId?: string } }
  | { name: "searchFacebook"; args: { query: string; searchType?: "people" | "top" } }
  | { name: "openFacebookProfile"; args: { url?: string; index?: number; query?: string } }
  | { name: "openMessengerThread"; args: { threadName: string } }
  | { name: "sendMessengerReply"; args: { threadName?: string; message: string } }
  | { name: "executeLearnedSkill"; args: { skillId: string; skillName: string; steps: SkillStep[] } }
  | { name: "generateImage"; args: { prompt: string; aspectRatio?: string } }
  | {
      name: "showCodeOnDisplay";
      args: { title: string; language: string; filename?: string; code: string; summary?: string };
    }
  | { name: "startScreenShare"; args: { autoAnalyze?: boolean } }
  | {
      name: "pcScreenClick";
      args: { x: number; y: number; button?: "left" | "right" | "double"; label?: string };
    }
  | {
      name: "pcTypeAndEnter";
      args: { text?: string; pressEnter?: boolean; key?: string };
    }
  | {
      name: "manageAppWindow";
      args: {
        appId: string;
        operation: "open" | "close" | "minimize" | "restore" | "inspect";
      };
    }
  | {
      name: "confirmPendingAction";
      args: { decision: "approve" | "deny"; requestId?: string };
    }
  | {
      name: "respondToIncomingMessage";
      args: { decision: "approve" | "reject"; messageId?: string; customReply?: string };
    };

export interface PendingActionRequest {
  id: string;
  description: string;
  action: UiAction;
  createdAt: string;
}

export interface VirtualCursorState {
  visible: boolean;
  x: number;
  y: number;
  clicking: boolean;
  label?: string;
}
