import type {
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
  PcDesktopTelemetry,
  ScreenVisionSnapshot,
  UiAction,
  YouTubeVideoItem,
} from "../types/assistant";

export interface ChatHistoryEntry {
  sender: "user" | "mayra" | "zoya";
  text: string;
}

export interface ChatResponseResult {
  text: string;
  actions: UiAction[];
  news: NewsItem[];
  youtubeResults: YouTubeVideoItem[];
  youtubeQuery?: string;
  generatedImages: GeneratedImageItem[];
  codeSnippets: CodeSnippetItem[];
}

export function resetMayraSession() {
  // Chat history is passed per-request from the client sliding window.
}

export async function getMayraChatResult(
  prompt: string,
  history: ChatHistoryEntry[] = [],
  language: LanguagePreference = "auto",
  onChunk?: (partialText: string) => void,
  telemetry?: DisplayTelemetry,
): Promise<ChatResponseResult> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: prompt,
      history: history.slice(-20),
      language,
      stream: true,
      telemetry,
    }),
  });

  if (!response.ok) {
    let errorMessage = `Request failed (${response.status})`;
    try {
      const errData = await response.json();
      if (typeof errData?.error === "string" && errData.error) {
        errorMessage = errData.error;
      }
    } catch {
      // ignore JSON parse failure
    }
    throw new Error(errorMessage);
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    const data = await response.json();
    return {
      text: data.text || "Okay, done!",
      actions: Array.isArray(data.actions) ? data.actions : [],
      news: Array.isArray(data.news) ? data.news : [],
      youtubeResults: Array.isArray(data.youtubeResults) ? data.youtubeResults : [],
      youtubeQuery: typeof data.youtubeQuery === "string" ? data.youtubeQuery : undefined,
      generatedImages: Array.isArray(data.generatedImages) ? data.generatedImages : [],
      codeSnippets: Array.isArray(data.codeSnippets) ? data.codeSnippets : [],
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let assembledText = "";
  let finalText = "";
  let actions: UiAction[] = [];
  let news: NewsItem[] = [];
  let youtubeResults: YouTubeVideoItem[] = [];
  let youtubeQuery: string | undefined;
  let generatedImages: GeneratedImageItem[] = [];
  let codeSnippets: CodeSnippetItem[] = [];

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";

    for (const event of events) {
      const line = event
        .split("\n")
        .find((l) => l.startsWith("data: "));
      if (!line) continue;

      const payload = JSON.parse(line.slice(6));
      if (payload.error) {
        throw new Error(payload.error);
      }
      if (typeof payload.chunk === "string") {
        assembledText += payload.chunk;
        onChunk?.(assembledText);
      }
      if (payload.done) {
        if (typeof payload.text === "string") {
          finalText = payload.text;
        }
        if (Array.isArray(payload.actions)) {
          actions = payload.actions;
        }
        if (Array.isArray(payload.news)) {
          news = payload.news;
        }
        if (Array.isArray(payload.youtubeResults)) {
          youtubeResults = payload.youtubeResults;
        }
        if (typeof payload.youtubeQuery === "string") {
          youtubeQuery = payload.youtubeQuery;
        }
        if (Array.isArray(payload.generatedImages)) {
          generatedImages = payload.generatedImages;
        }
        if (Array.isArray(payload.codeSnippets)) {
          codeSnippets = payload.codeSnippets;
        }
      }
    }
  }

  return {
    text: finalText || assembledText || "Okay, done!",
    actions,
    news,
    youtubeResults,
    youtubeQuery,
    generatedImages,
    codeSnippets,
  };
}

export async function getMayraAudio(text: string): Promise<string | null> {
  try {
    const response = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });

    if (!response.ok) {
      let errorMessage = `TTS failed (${response.status})`;
      try {
        const errData = await response.json();
        if (typeof errData?.error === "string") {
          errorMessage = errData.error;
        }
      } catch {
        // ignore
      }
      console.error("TTS Error:", errorMessage);
      return null;
    }

    const data = await response.json();
    return typeof data?.audio === "string" ? data.audio : null;
  } catch (error) {
    console.error("TTS Error:", error);
    return null;
  }
}

export async function fetchLatestNewsApi(params?: {
  lang?: LanguagePreference;
  query?: string;
  topic?: string;
}): Promise<NewsItem[]> {
  const search = new URLSearchParams();
  const effectiveLang =
    params?.lang === "en" || params?.lang === "hi" || params?.lang === "bn"
      ? params.lang
      : "bn";
  search.set("lang", effectiveLang);
  if (params?.query) search.set("q", params.query);
  if (params?.topic) search.set("topic", params.topic);

  const response = await fetch(`/api/news?${search.toString()}`);
  if (!response.ok) {
    throw new Error("Failed to fetch latest news.");
  }
  const data = await response.json();
  return Array.isArray(data?.items) ? data.items : [];
}

export async function searchYouTubeApi(query: string): Promise<YouTubeVideoItem[]> {
  const response = await fetch(`/api/youtube/search?q=${encodeURIComponent(query)}`);
  if (!response.ok) {
    throw new Error("Failed to search YouTube.");
  }
  const data = await response.json();
  return Array.isArray(data?.items) ? data.items : [];
}

export async function submitIncomingMessageApi(params: {
  platform: MessagePlatform;
  sender: string;
  text: string;
  webhookCallbackUrl?: string;
}): Promise<IncomingMessageItem> {
  const response = await fetch("/api/messages/incoming", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to receive incoming message.");
  }
  const data = await response.json();
  return data.message;
}

export async function approveIncomingReplyApi(
  id: string,
  replyText?: string,
): Promise<IncomingMessageItem> {
  const response = await fetch(`/api/messages/${encodeURIComponent(id)}/reply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ replyText }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to send reply.");
  }
  const data = await response.json();
  return data.message;
}

export async function dismissIncomingMessageApi(id: string): Promise<IncomingMessageItem> {
  const response = await fetch(`/api/messages/${encodeURIComponent(id)}/dismiss`, {
    method: "POST",
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to dismiss message.");
  }
  const data = await response.json();
  return data.message;
}

export async function fetchAppsStateApi(): Promise<{
  apps: ConnectedAppSnapshot[];
  bridgeToken: string;
  messengerLive: MessengerLiveSnapshot | null;
  facebookLive: FacebookLiveSnapshot | null;
  pcAgent: PcAgentState;
}> {
  const response = await fetch("/api/apps");
  if (!response.ok) {
    throw new Error("Failed to fetch connected apps.");
  }
  const data = await response.json();
  return {
    apps: Array.isArray(data?.apps) ? data.apps : [],
    bridgeToken: typeof data?.bridgeToken === "string" ? data.bridgeToken : "",
    messengerLive: data?.messengerLive ?? null,
    facebookLive: data?.facebookLive ?? null,
    pcAgent: data?.pcAgent ?? { connected: false, apps: [] },
  };
}

export async function sendCompanionAppCommandApi(
  appId: string,
  operation: string,
  payload?: Record<string, unknown>,
): Promise<void> {
  const response = await fetch("/api/apps/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appId, operation, payload }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to send app command.");
  }
}

export async function inspectPublicUrlApi(
  url: string,
): Promise<{ url: string; title: string; description: string; headings: string[] }> {
  const response = await fetch("/api/apps/inspect-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to inspect URL.");
  }
  return response.json();
}

export async function fetchBrainStateApi(): Promise<{
  skills: LearnedSkillItem[];
  episodes: LearningEpisodeItem[];
}> {
  const response = await fetch("/api/brain");
  if (!response.ok) {
    throw new Error("Failed to load Mayra brain.");
  }
  const data = await response.json();
  return {
    skills: Array.isArray(data?.skills) ? data.skills : [],
    episodes: Array.isArray(data?.episodes) ? data.episodes : [],
  };
}

export async function learnBrainCommandApi(
  command: string,
  instruction?: string,
): Promise<{ skill: LearnedSkillItem; episode: LearningEpisodeItem }> {
  const response = await fetch("/api/brain/learn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command, instruction }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to learn command.");
  }
  return response.json();
}

export async function runLearnedSkillApi(
  id: string,
): Promise<{ skill: LearnedSkillItem; action: UiAction }> {
  const response = await fetch(`/api/brain/skills/${encodeURIComponent(id)}/run`, {
    method: "POST",
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to run skill.");
  }
  return response.json();
}

export async function deleteLearnedSkillApi(id: string): Promise<void> {
  const response = await fetch(`/api/brain/skills/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to delete skill.");
  }
}

export async function generateImageApi(
  prompt: string,
  aspectRatio = "1:1",
): Promise<GeneratedImageItem> {
  const response = await fetch("/api/image/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, aspectRatio }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to generate image.");
  }
  const data = await response.json();
  return data.image;
}

export async function uploadScreenFrameApi(params: {
  frameBase64?: string;
  mimeType?: "image/jpeg" | "image/png";
  width?: number;
  height?: number;
  telemetry?: DisplayTelemetry;
}): Promise<void> {
  await fetch("/api/screen/frame", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
}

export async function fetchLatestScreenApi(): Promise<ScreenVisionSnapshot> {
  const response = await fetch("/api/screen/latest");
  if (!response.ok) {
    throw new Error("Failed to fetch latest screen frame.");
  }
  return response.json();
}

export async function analyzeScreenApi(
  question?: string,
  telemetry?: DisplayTelemetry,
): Promise<{
  source: "browser" | "pc-agent" | "none";
  updatedAt?: string;
  visualAnalysis: string;
  telemetry: DisplayTelemetry | null;
  pcDesktop: PcDesktopTelemetry | null;
}> {
  const response = await fetch("/api/screen/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, telemetry }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error || "Failed to analyze display.");
  }
  return response.json();
}
