import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  LayoutGrid,
  Minus,
  X,
  ShieldCheck,
  ExternalLink,
  Search,
  Loader2,
  Eye,
  Maximize2,
  Download,
  Copy,
  Check,
  MessageCircle,
  UserSearch,
  Send,
  Monitor,
  Code2,
} from "lucide-react";
import type {
  AppId,
  AppWindowState,
  ConnectedAppSnapshot,
  FacebookLiveSnapshot,
  MessengerLiveSnapshot,
  PcAgentState,
} from "../types/assistant";

interface AppsManagerPanelProps {
  isOpen: boolean;
  appWindows: Record<AppId, AppWindowState>;
  connectedApps: ConnectedAppSnapshot[];
  bridgeToken: string;
  messengerLive: MessengerLiveSnapshot | null;
  facebookLive: FacebookLiveSnapshot | null;
  pcAgent: PcAgentState;
  requirePermission: boolean;
  onToggleRequirePermission: () => void;
  showCodeOnDisplay: boolean;
  onToggleShowCodeOnDisplay: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onAppOperation: (appId: string, operation: "open" | "close" | "minimize" | "restore") => void;
  onInspectUrl: (url: string) => Promise<{ title: string; description: string; headings: string[] }>;
  onSearchFacebook: (query: string, searchType: "people" | "top") => void;
  onOpenFacebookProfile: (url: string) => void;
  onOpenMessengerThread: (threadName: string) => void;
  onSendMessengerReply: (threadName: string, message: string) => void;
}

const BUILTIN_APPS: Array<{ id: AppId; name: string; desc: string }> = [
  { id: "screen", name: "Display Vision", desc: "Full screen, taskbar, mouse & media vision" },
  { id: "image", name: "Image Studio", desc: "Generate & view AI artwork" },
  { id: "code", name: "Code Display", desc: "Full code viewer with copy button" },
  { id: "youtube", name: "YouTube Player", desc: "Search songs and play videos in-app" },
  { id: "inbox", name: "Messenger & Auto-Reply", desc: "Incoming messages with permission-based reply" },
  { id: "news", name: "Live News", desc: "Real-time Bengali & international headlines" },
  { id: "brain", name: "Self-Learning Brain", desc: "Learned commands & adaptive skills" },
  { id: "apps", name: "Apps & Permissions", desc: "Window manager & Messenger/FB bridge" },
];

export default function AppsManagerPanel({
  isOpen,
  appWindows,
  connectedApps,
  bridgeToken,
  messengerLive,
  facebookLive,
  pcAgent,
  requirePermission,
  onToggleRequirePermission,
  showCodeOnDisplay,
  onToggleShowCodeOnDisplay,
  onMinimize,
  onClose,
  onAppOperation,
  onInspectUrl,
  onSearchFacebook,
  onOpenFacebookProfile,
  onOpenMessengerThread,
  onSendMessengerReply,
}: AppsManagerPanelProps) {
  const [inspectUrlInput, setInspectUrlInput] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectResult, setInspectResult] = useState<{
    title: string;
    description: string;
    headings: string[];
  } | null>(null);

  const [fbSearchInput, setFbSearchInput] = useState("");
  const [fbSearchType, setFbSearchType] = useState<"people" | "top">("people");
  const [messengerReplyInput, setMessengerReplyInput] = useState("");
  const [pcSearchInput, setPcSearchInput] = useState("");
  const [copiedToken, setCopiedToken] = useState(false);

  const handleInspectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectUrlInput.trim()) return;
    setInspecting(true);
    setInspectError(null);
    try {
      const result = await onInspectUrl(inspectUrlInput.trim());
      setInspectResult(result);
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : "Failed to inspect URL.");
    } finally {
      setInspecting(false);
    }
  };

  const handleCopyToken = async () => {
    if (!bridgeToken) return;
    try {
      await navigator.clipboard.writeText(bridgeToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleFbSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbSearchInput.trim()) return;
    onSearchFacebook(fbSearchInput.trim(), fbSearchType);
  };

  const handleMessengerReplySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!messengerReplyInput.trim()) return;
    onSendMessengerReply(messengerLive?.activeThread || "", messengerReplyInput.trim());
    setMessengerReplyInput("");
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          className="absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-2rem)] max-w-xl max-h-[72dvh] bg-black/85 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <div className="flex items-center gap-2 text-sm font-medium text-cyan-200">
              <LayoutGrid size={16} />
              <span>Apps &amp; Messenger / Facebook Access</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onMinimize}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Minimize Apps"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                data-action="close"
                onClick={onClose}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Close Apps"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="p-4 overflow-y-auto scrollbar-hide space-y-4">
            {/* Permission Guard Setting */}
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-400/25 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck size={18} className="text-emerald-300 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-emerald-100">
                    Ask Permission Before Every Action
                  </p>
                  <p className="text-[11px] text-emerald-200/70">
                    Mayra asks your approval before opening/closing apps, searching Facebook, playing songs, or sending Messenger replies.
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-action="permission-mode-toggle"
                onClick={onToggleRequirePermission}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  requirePermission
                    ? "bg-emerald-500/30 border-emerald-400 text-emerald-100"
                    : "bg-white/5 border-white/15 text-white/60"
                }`}
              >
                {requirePermission ? "ON" : "OFF"}
              </button>
            </div>

            {/* Auto-Show Full Code on Display Setting */}
            <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-400/25 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Code2 size={18} className="text-cyan-300 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-cyan-100">
                    Auto-Show Full Code on Display
                  </p>
                  <p className="text-[11px] text-cyan-200/70">
                    Whenever Mayra writes any code, automatically open Code Display with the complete code and a Copy button.
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-action="code-display-toggle"
                onClick={onToggleShowCodeOnDisplay}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  showCodeOnDisplay
                    ? "bg-cyan-500/30 border-cyan-400 text-cyan-100"
                    : "bg-white/5 border-white/15 text-white/60"
                }`}
              >
                {showCodeOnDisplay ? "ON" : "OFF"}
              </button>
            </div>

            {/* Messenger & Facebook Live Companion Extension Setup */}
            <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-400/25 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <p className="text-xs font-semibold text-blue-100">
                    Messenger &amp; Facebook Live Access (Companion Extension)
                  </p>
                  <p className="text-[11px] text-blue-200/75">
                    Install this extension in Chrome/Edge so Mayra can read inside your open Messenger &amp; Facebook tabs, reply, and search profiles like a human.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full ${
                      messengerLive || facebookLive
                        ? "bg-emerald-500/25 text-emerald-200"
                        : "bg-white/10 text-white/60"
                    }`}
                  >
                    {messengerLive || facebookLive ? "Live Connected" : "Not Connected"}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="/api/companion/extension.zip"
                  download="mayra-companion-extension.zip"
                  className="px-3 py-1.5 rounded-lg bg-blue-500/30 hover:bg-blue-500/45 border border-blue-400/40 text-xs font-medium text-blue-50 flex items-center gap-1.5"
                >
                  <Download size={13} />
                  <span>Download Companion Extension (.zip)</span>
                </a>
                <button
                  type="button"
                  onClick={handleCopyToken}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] text-white/85 flex items-center gap-1"
                  title="Copy Bridge Token"
                >
                  {copiedToken ? <Check size={12} className="text-emerald-300" /> : <Copy size={12} />}
                  <span>{copiedToken ? "Copied Token" : "Copy Bridge Token"}</span>
                </button>
              </div>
              <p className="text-[10px] text-white/55 leading-relaxed">
                Setup: 1) Unzip downloaded file · 2) Open <code className="text-cyan-300">chrome://extensions</code> &amp; enable Developer mode · 3) Click &ldquo;Load unpacked&rdquo; and select the unzipped folder (Server URL &amp; Token are pre-configured!).
              </p>
            </div>

            {/* PC Installed Desktop Apps Agent */}
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-start gap-2">
                  <Monitor size={16} className="text-amber-300 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-semibold text-amber-100">
                      PC Installed Apps Access (Desktop Agent)
                    </p>
                    <p className="text-[11px] text-amber-200/75">
                      Run this lightweight PC agent so Mayra can list, open, minimize, restore, and close any app installed on your Windows/Mac/Linux PC.
                    </p>
                  </div>
                </div>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full ${
                    pcAgent.connected
                      ? "bg-emerald-500/25 text-emerald-200"
                      : "bg-white/10 text-white/60"
                  }`}
                >
                  {pcAgent.connected
                    ? `PC Connected (${pcAgent.apps.length} apps)`
                    : "PC Not Connected"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="/api/companion/pc-agent.zip"
                  download="mayra-pc-agent.zip"
                  className="px-3 py-1.5 rounded-lg bg-amber-500/30 hover:bg-amber-500/45 border border-amber-400/40 text-xs font-medium text-amber-50 flex items-center gap-1.5"
                >
                  <Download size={13} />
                  <span>Download PC Desktop Agent (.zip)</span>
                </a>
                {pcAgent.connected && pcAgent.hostname && (
                  <span className="text-[11px] text-amber-200/80">
                    {pcAgent.hostname} · {pcAgent.platform}
                  </span>
                )}
              </div>

              <p className="text-[10px] text-white/55 leading-relaxed">
                Setup: 1) Unzip downloaded folder · 2) On Windows double-click{" "}
                <code className="text-amber-300">START-WINDOWS.bat</code> (on Mac/Linux run{" "}
                <code className="text-amber-300">bash start-mac-linux.sh</code>). Requires Node.js 18+.
              </p>

              {pcAgent.apps.length > 0 && (
                <div className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={pcSearchInput}
                    onChange={(e) => setPcSearchInput(e.target.value)}
                    placeholder={`Search ${pcAgent.apps.length} installed PC apps (Chrome, Notepad, VLC...)`}
                    className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-white/35 outline-none"
                  />
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                    {pcAgent.apps
                      .filter((a) => {
                        const q = pcSearchInput.trim().toLowerCase();
                        return (
                          !q ||
                          a.name.toLowerCase().includes(q) ||
                          (a.exeName || "").toLowerCase().includes(q)
                        );
                      })
                      .slice(0, 30)
                      .map((pcApp) => (
                        <div
                          key={pcApp.id}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg bg-black/45 border border-white/10"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-white truncate">
                                {pcApp.name}
                              </span>
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded-full shrink-0 ${
                                  pcApp.status === "open"
                                    ? "bg-emerald-500/25 text-emerald-200"
                                    : pcApp.status === "minimized"
                                      ? "bg-amber-500/25 text-amber-200"
                                      : "bg-white/10 text-white/50"
                                }`}
                              >
                                {pcApp.status}
                              </span>
                            </div>
                            {pcApp.windowTitle && (
                              <p className="text-[10px] text-white/50 truncate">{pcApp.windowTitle}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onAppOperation(
                                  pcApp.id,
                                  pcApp.status === "minimized" ? "restore" : "open",
                                )
                              }
                              className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white"
                            >
                              {pcApp.status === "minimized" ? "Restore" : "Open"}
                            </button>
                            <button
                              type="button"
                              onClick={() => onAppOperation(pcApp.id, "minimize")}
                              className="p-1 rounded bg-white/5 hover:bg-white/15 text-white/75"
                              title="Minimize"
                            >
                              <Minus size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onAppOperation(pcApp.id, "close")}
                              className="p-1 rounded bg-white/5 hover:bg-red-500/25 text-white/75"
                              title="Close"
                            >
                              <X size={11} />
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {/* Live Messenger Reader & Quick Reply */}
            {messengerLive && (
              <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-pink-200 flex items-center gap-1.5">
                    <MessageCircle size={13} />
                    <span>Live Messenger ({messengerLive.unreadCount} unread)</span>
                  </span>
                  {messengerLive.activeThread && (
                    <span className="text-[11px] text-cyan-200">
                      Open: {messengerLive.activeThread}
                    </span>
                  )}
                </div>

                {messengerLive.threads.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {messengerLive.threads.slice(0, 6).map((t, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => onOpenMessengerThread(t.name)}
                        className={`px-2 py-1 rounded-lg text-[11px] border transition-colors ${
                          t.unread
                            ? "bg-pink-500/20 border-pink-400/40 text-pink-100"
                            : "bg-white/5 border-white/10 text-white/80 hover:bg-white/15"
                        }`}
                      >
                        {t.name}
                      </button>
                    ))}
                  </div>
                )}

                {messengerLive.activeMessages.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1 bg-black/40 p-2 rounded-lg text-[11px]">
                    {messengerLive.activeMessages.slice(-5).map((m, i) => (
                      <p key={i} className={m.direction === "outgoing" ? "text-cyan-200" : "text-white/90"}>
                        <span className="font-semibold">{m.sender}:</span> {m.text}
                      </p>
                    ))}
                  </div>
                )}

                <form onSubmit={handleMessengerReplySubmit} className="flex gap-2">
                  <input
                    type="text"
                    value={messengerReplyInput}
                    onChange={(e) => setMessengerReplyInput(e.target.value)}
                    placeholder={`Reply to ${messengerLive.activeThread || "active chat"}...`}
                    className="flex-1 bg-black/50 border border-white/15 rounded-lg px-2.5 py-1 text-xs text-white placeholder:text-white/35 outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!messengerReplyInput.trim()}
                    className="px-2.5 py-1 rounded-lg bg-pink-500/25 hover:bg-pink-500/40 border border-pink-400/40 text-xs text-pink-100 flex items-center gap-1 disabled:opacity-50"
                  >
                    <Send size={11} />
                    <span>Send</span>
                  </button>
                </form>
              </div>
            )}

            {/* Human-Like Facebook Search & Profile Results */}
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2">
              <p className="text-[11px] uppercase tracking-wider text-white/50 font-medium flex items-center gap-1.5">
                <UserSearch size={12} />
                <span>Facebook Search (People / Posts)</span>
              </p>
              <form onSubmit={handleFbSearchSubmit} className="flex gap-2 flex-wrap sm:flex-nowrap">
                <select
                  value={fbSearchType}
                  onChange={(e) => setFbSearchType(e.target.value === "top" ? "top" : "people")}
                  className="bg-black/60 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                >
                  <option value="people">Profiles</option>
                  <option value="top">All FB</option>
                </select>
                <input
                  type="text"
                  value={fbSearchInput}
                  onChange={(e) => setFbSearchInput(e.target.value)}
                  placeholder="Search Facebook profile or topic..."
                  className="flex-1 bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-white/35 outline-none"
                />
                <button
                  type="submit"
                  disabled={!fbSearchInput.trim()}
                  className="px-3 py-1.5 rounded-lg bg-blue-500/30 hover:bg-blue-500/45 border border-blue-400/40 text-xs text-blue-100 flex items-center gap-1 disabled:opacity-50"
                >
                  <Search size={12} />
                  <span>Search</span>
                </button>
              </form>

              {facebookLive && (
                <div className="space-y-1.5 pt-1">
                  <p className="text-[11px] text-white/70">
                    Current FB Page: <span className="text-cyan-200">{facebookLive.heading || facebookLive.pageTitle}</span>
                    {facebookLive.friendsVisible ? ` · ${facebookLive.friendsVisible} friends` : ""}
                  </p>
                  {facebookLive.searchResults.length > 0 && (
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {facebookLive.searchResults.map((r, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg bg-black/40 border border-white/10 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="text-white font-medium truncate">{r.name}</p>
                            {r.subtitle && <p className="text-[10px] text-white/55 truncate">{r.subtitle}</p>}
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenFacebookProfile(r.url)}
                            className="shrink-0 px-2 py-1 rounded bg-blue-500/25 hover:bg-blue-500/40 text-[11px] text-blue-100"
                          >
                            Open Profile
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Built-in App Windows */}
            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-wider text-white/45 font-medium">
                App Windows
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {BUILTIN_APPS.map((app) => {
                  const st = appWindows[app.id];
                  const statusLabel = st.open ? (st.minimized ? "Minimized" : "Open") : "Closed";
                  return (
                    <div
                      key={app.id}
                      className="p-2.5 rounded-xl bg-white/5 border border-white/10 flex flex-col justify-between gap-2"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white">{app.name}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                              st.open && !st.minimized
                                ? "bg-cyan-500/20 text-cyan-200"
                                : st.minimized
                                  ? "bg-amber-500/20 text-amber-200"
                                  : "bg-white/10 text-white/50"
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-white/50 mt-0.5">{app.desc}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onAppOperation(app.id, st.minimized ? "restore" : "open")}
                          className="flex-1 py-1 px-2 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] text-white flex items-center justify-center gap-1"
                        >
                          <Maximize2 size={11} />
                          <span>{st.minimized ? "Restore" : "Open"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onAppOperation(app.id, "minimize")}
                          disabled={!st.open || st.minimized}
                          className="py-1 px-2 rounded-lg bg-white/5 hover:bg-white/15 disabled:opacity-35 text-[11px] text-white/80"
                          title="Minimize"
                        >
                          <Minus size={11} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onAppOperation(app.id, "close")}
                          disabled={!st.open}
                          className="py-1 px-2 rounded-lg bg-white/5 hover:bg-red-500/25 disabled:opacity-35 text-[11px] text-white/80"
                          title="Close"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* External / Companion App Snapshots */}
            {connectedApps.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] uppercase tracking-wider text-white/45 font-medium">
                  Synced External App Snapshots
                </p>
                <div className="space-y-2">
                  {connectedApps.map((app) => (
                    <div
                      key={app.appId}
                      className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">{app.name}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-200">
                          {app.status}
                        </span>
                      </div>
                      {app.accountLabel && (
                        <p className="text-[11px] text-cyan-200/80">{app.accountLabel}</p>
                      )}
                      {app.summary && <p className="text-[11px] text-white/75">{app.summary}</p>}
                      <div className="flex gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => onAppOperation(app.appId, "open")}
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px]"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => onAppOperation(app.appId, "minimize")}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-[11px]"
                        >
                          Minimize
                        </button>
                        <button
                          type="button"
                          onClick={() => onAppOperation(app.appId, "close")}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-red-500/25 text-[11px]"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Public URL Inspector */}
            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-wider text-white/45 font-medium flex items-center gap-1.5">
                <Eye size={12} />
                <span>Inspect Any Public Website / Page</span>
              </p>
              <form onSubmit={handleInspectSubmit} className="flex gap-2">
                <input
                  type="url"
                  value={inspectUrlInput}
                  onChange={(e) => setInspectUrlInput(e.target.value)}
                  placeholder="https://example.com"
                  className="flex-1 bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-white/35 outline-none"
                />
                <button
                  type="submit"
                  disabled={inspecting || !inspectUrlInput.trim()}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/40 text-xs text-cyan-100 flex items-center gap-1 disabled:opacity-50"
                >
                  {inspecting ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                  <span>Inspect</span>
                </button>
              </form>
              {inspectError && <p className="text-[11px] text-red-300">{inspectError}</p>}
              {inspectResult && (
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/10 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-white truncate">{inspectResult.title}</p>
                    {inspectUrlInput.startsWith("https://") && (
                      <a
                        href={inspectUrlInput}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-cyan-300 hover:text-cyan-200 shrink-0"
                      >
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                  {inspectResult.description && (
                    <p className="text-[11px] text-white/65">{inspectResult.description}</p>
                  )}
                  {inspectResult.headings.length > 0 && (
                    <p className="text-[11px] text-white/50">
                      Sections: {inspectResult.headings.slice(0, 5).join(" · ")}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
