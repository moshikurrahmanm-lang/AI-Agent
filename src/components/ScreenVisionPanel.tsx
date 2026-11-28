import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Monitor,
  Eye,
  Minus,
  X,
  ScreenShare,
  ScreenShareOff,
  Loader2,
  MousePointer2,
  RefreshCw,
  Film,
  Layers,
  CornerDownLeft,
} from "lucide-react";
import type {
  DisplayTelemetry,
  PcAgentState,
  ScreenVisionSnapshot,
} from "../types/assistant";

interface ScreenVisionPanelProps {
  isOpen: boolean;
  isBrowserScreenSharing: boolean;
  browserPreviewUrl: string | null;
  pcScreenPreview: ScreenVisionSnapshot | null;
  browserTelemetry: DisplayTelemetry;
  pcAgent: PcAgentState;
  analysisResult: string | null;
  isAnalyzing: boolean;
  onStartScreenShare: () => Promise<void>;
  onStopScreenShare: () => void;
  onAnalyzeScreen: (question?: string) => Promise<void>;
  onRefreshPcScreen: () => Promise<void>;
  onMinimize: () => void;
  onClose: () => void;
}

export default function ScreenVisionPanel({
  isOpen,
  isBrowserScreenSharing,
  browserPreviewUrl,
  pcScreenPreview,
  browserTelemetry,
  pcAgent,
  analysisResult,
  isAnalyzing,
  onStartScreenShare,
  onStopScreenShare,
  onAnalyzeScreen,
  onRefreshPcScreen,
  onMinimize,
  onClose,
}: ScreenVisionPanelProps) {
  const [questionInput, setQuestionInput] = useState("");
  const [shareError, setShareError] = useState<string | null>(null);

  const activePreviewUrl = isBrowserScreenSharing
    ? browserPreviewUrl || pcScreenPreview?.dataUrl || null
    : pcScreenPreview?.dataUrl || browserPreviewUrl || null;

  const pcDesktop = pcAgent.connected ? pcAgent.desktop : pcScreenPreview?.pcDesktop || undefined;

  const handleToggleShare = async () => {
    setShareError(null);
    if (isBrowserScreenSharing) {
      onStopScreenShare();
      return;
    }
    try {
      await onStartScreenShare();
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : "Screen share permission was cancelled.",
      );
    }
  };

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAnalyzing) return;
    setShareError(null);
    try {
      await onAnalyzeScreen(questionInput.trim() || undefined);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Failed to inspect display.");
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          className="absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-2rem)] max-w-2xl max-h-[78dvh] bg-black/90 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-cyan-200 min-w-0">
              <Eye size={16} className="shrink-0" />
              <span className="truncate">Full Display Vision &amp; Control</span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full shrink-0 ${
                  isBrowserScreenSharing
                    ? "bg-emerald-500/25 text-emerald-200 border border-emerald-400/30"
                    : pcAgent.connected && pcAgent.hasScreenFrame
                      ? "bg-cyan-500/25 text-cyan-200 border border-cyan-400/30"
                      : "bg-white/10 text-white/60"
                }`}
              >
                {isBrowserScreenSharing
                  ? "Display Share Live"
                  : pcAgent.connected && pcAgent.hasScreenFrame
                    ? "PC Desktop Live"
                    : "Telemetry Ready"}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onMinimize}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Minimize Display Vision"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                data-action="close"
                onClick={onClose}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Close Display Vision"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="p-4 overflow-y-auto scrollbar-hide space-y-3.5">
            {/* Screen Share + Analyze Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-action="screen-share-toggle"
                onClick={handleToggleShare}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                  isBrowserScreenSharing
                    ? "bg-red-500/25 hover:bg-red-500/35 border-red-400/50 text-red-100"
                    : "bg-cyan-500/30 hover:bg-cyan-500/45 border-cyan-400/45 text-cyan-50"
                }`}
              >
                {isBrowserScreenSharing ? (
                  <>
                    <ScreenShareOff size={14} />
                    <span>Stop Full Display Share</span>
                  </>
                ) : (
                  <>
                    <ScreenShare size={14} />
                    <span>Share Full Display (Screen / Taskbar)</span>
                  </>
                )}
              </button>

              {pcAgent.connected && (
                <button
                  type="button"
                  onClick={onRefreshPcScreen}
                  className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/35 text-xs text-amber-100 flex items-center gap-1.5"
                  title="Capture fresh PC Desktop screenshot"
                >
                  <RefreshCw size={13} />
                  <span>Capture PC Display</span>
                </button>
              )}
            </div>

            {shareError && <p className="text-[11px] text-red-300">{shareError}</p>}

            {/* Ask Mayra about Display */}
            <form onSubmit={handleAnalyzeSubmit} className="flex gap-2">
              <input
                type="text"
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                placeholder="ডিসপ্লেতে কী চলছে? মাউস/এন্টার কোথায়? কী ভিডিও বা ছবি ওপেন আছে?"
                className="flex-1 bg-black/55 border border-white/15 rounded-xl px-3 py-2 text-xs text-white placeholder:text-white/35 outline-none"
              />
              <button
                type="submit"
                data-action="analyze-screen"
                disabled={isAnalyzing}
                className="px-3.5 py-2 rounded-xl bg-violet-500/30 hover:bg-violet-500/45 border border-violet-400/45 text-xs font-medium text-violet-50 flex items-center gap-1.5 disabled:opacity-50"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>দেখছে...</span>
                  </>
                ) : (
                  <>
                    <Eye size={13} />
                    <span>Inspect Display</span>
                  </>
                )}
              </button>
            </form>

            {/* Live Screen Preview */}
            {activePreviewUrl ? (
              <div className="rounded-xl overflow-hidden border border-white/15 bg-black/60">
                <div className="relative">
                  <img
                    src={activePreviewUrl}
                    alt="Live Display Vision Preview"
                    className="w-full max-h-60 object-contain bg-black"
                  />
                  <div className="absolute bottom-2 left-2 px-2 py-1 rounded-lg bg-black/75 border border-white/15 text-[10px] text-cyan-200 flex items-center gap-1.5">
                    <Monitor size={11} />
                    <span>
                      {isBrowserScreenSharing
                        ? "Live Full Display Feed"
                        : "PC Desktop Live Feed"}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-white/[0.03] border border-white/10 text-center space-y-1">
                <p className="text-xs text-white/80">
                  এখনো ফুল ডিসপ্লে শেয়ার চালু করা হয়নি।
                </p>
                <p className="text-[11px] text-white/50">
                  উপরের &ldquo;Share Full Display&rdquo; বাটনে ক্লিক করে &ldquo;Entire Screen&rdquo; সিলেক্ট করুন, অথবা PC Desktop Agent চালু রাখুন যাতে মায়রা টাস্কবার, মাউস, ভিডিও ও ছবি সব দেখতে পায়।
                </p>
              </div>
            )}

            {/* Mouse, Enter & Resolution Telemetry */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1.5">
                <p className="text-[11px] uppercase tracking-wider text-cyan-200/80 font-medium flex items-center gap-1.5">
                  <MousePointer2 size={12} />
                  <span>Mouse &amp; Enter Position</span>
                </p>
                <p className="text-xs text-white/90">
                  Browser Mouse: <span className="text-cyan-300 font-mono">({browserTelemetry.mouseX}, {browserTelemetry.mouseY})</span>
                </p>
                {pcDesktop && (
                  <p className="text-xs text-white/90">
                    PC OS Mouse: <span className="text-amber-300 font-mono">({pcDesktop.mouseX}, {pcDesktop.mouseY})</span>
                    {pcDesktop.screenWidth > 0 && (
                      <span className="text-white/50 text-[10px] ml-1">
                        / {pcDesktop.screenWidth}×{pcDesktop.screenHeight}
                      </span>
                    )}
                  </p>
                )}
                <p className="text-[11px] text-white/75 flex items-center gap-1">
                  <CornerDownLeft size={11} className="text-emerald-300 shrink-0" />
                  <span>
                    Enter Target:{" "}
                    {browserTelemetry.enterButton
                      ? `${browserTelemetry.enterButton.label} (${browserTelemetry.enterButton.x}, ${browserTelemetry.enterButton.y})`
                      : browserTelemetry.activeElement
                        ? `${browserTelemetry.activeElement.label} (${browserTelemetry.activeElement.x}, ${browserTelemetry.activeElement.y})`
                        : "Ready on chat input"}
                  </span>
                </p>
              </div>

              <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1.5">
                <p className="text-[11px] uppercase tracking-wider text-pink-200/80 font-medium flex items-center gap-1.5">
                  <Film size={12} />
                  <span>Active Media, Video &amp; Image</span>
                </p>
                {browserTelemetry.activeYouTubeTitle && (
                  <p className="text-xs text-red-200 truncate">
                    YouTube: {browserTelemetry.activeYouTubeTitle}
                  </p>
                )}
                {browserTelemetry.activeImagePrompt && (
                  <p className="text-xs text-pink-200 truncate">
                    Image Open: {browserTelemetry.activeImagePrompt}
                  </p>
                )}
                {browserTelemetry.activeCodeTitle && (
                  <p className="text-xs text-emerald-200 truncate">
                    Code Open: {browserTelemetry.activeCodeTitle}
                  </p>
                )}
                {pcDesktop?.mediaDetected && pcDesktop.mediaDetected.length > 0 && (
                  <div className="space-y-0.5">
                    {pcDesktop.mediaDetected.slice(0, 3).map((m, i) => (
                      <p key={i} className="text-[11px] text-amber-200 truncate">
                        • {m}
                      </p>
                    ))}
                  </div>
                )}
                {!browserTelemetry.activeYouTubeTitle &&
                  !browserTelemetry.activeImagePrompt &&
                  !browserTelemetry.activeCodeTitle &&
                  (!pcDesktop?.mediaDetected || pcDesktop.mediaDetected.length === 0) && (
                    <p className="text-[11px] text-white/50">
                      Open Panels: {browserTelemetry.openPanels.length > 0 ? browserTelemetry.openPanels.join(", ") : "Home Visualizer"}
                    </p>
                  )}
              </div>
            </div>

            {/* PC Taskbar & Open Windows */}
            {pcDesktop && pcDesktop.taskbarWindows.length > 0 && (
              <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] uppercase tracking-wider text-white/60 font-medium flex items-center gap-1.5">
                    <Layers size={12} />
                    <span>Taskbar &amp; Open Windows ({pcDesktop.taskbarWindows.length})</span>
                  </p>
                  {pcDesktop.activeWindowTitle && (
                    <span className="text-[10px] text-emerald-300 truncate max-w-[55%]">
                      Active: {pcDesktop.activeWindowTitle}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {pcDesktop.taskbarWindows.map((win, idx) => (
                    <span
                      key={idx}
                      className={`px-2 py-1 rounded-lg text-[11px] border truncate max-w-xs ${
                        win.active
                          ? "bg-emerald-500/20 border-emerald-400/45 text-emerald-100"
                          : win.minimized
                            ? "bg-amber-500/15 border-amber-400/25 text-amber-200/80"
                            : "bg-white/5 border-white/10 text-white/80"
                      }`}
                      title={`${win.processName}: ${win.title}`}
                    >
                      {win.processName} — {win.title}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* AI Visual Breakdown */}
            {analysisResult && (
              <div className="p-3.5 rounded-xl bg-violet-500/10 border border-violet-400/25 space-y-1.5">
                <p className="text-[11px] uppercase tracking-wider text-violet-200 font-semibold">
                  Mayra Display Analysis
                </p>
                <p className="text-xs text-white/90 whitespace-pre-wrap leading-relaxed">
                  {analysisResult}
                </p>
              </div>
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
