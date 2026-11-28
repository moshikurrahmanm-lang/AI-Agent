import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Code2,
  Minus,
  X,
  Copy,
  Check,
  Download,
  Trash2,
} from "lucide-react";
import type { CodeSnippetItem } from "../types/assistant";

interface CodePanelProps {
  isOpen: boolean;
  snippets: CodeSnippetItem[];
  activeSnippet: CodeSnippetItem | null;
  showCodeOnDisplay: boolean;
  onToggleShowCodeOnDisplay: () => void;
  onSelectSnippet: (snippet: CodeSnippetItem) => void;
  onClearSnippets: () => void;
  onMinimize: () => void;
  onClose: () => void;
}

export default function CodePanel({
  isOpen,
  snippets,
  activeSnippet,
  showCodeOnDisplay,
  onToggleShowCodeOnDisplay,
  onSelectSnippet,
  onClearSnippets,
  onMinimize,
  onClose,
}: CodePanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyCode = async (snippet: CodeSnippetItem) => {
    try {
      await navigator.clipboard.writeText(snippet.code);
      setCopiedId(snippet.id);
      setTimeout(() => setCopiedId(null), 1800);
      return;
    } catch {
      // Fallback textarea copy inside restricted frames
    }
    const ta = document.createElement("textarea");
    ta.value = snippet.code;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand("copy");
      setCopiedId(snippet.id);
      setTimeout(() => setCopiedId(null), 1800);
    } finally {
      document.body.removeChild(ta);
    }
  };

  const handleDownloadCode = (snippet: CodeSnippetItem) => {
    const safeName = (snippet.filename || "code.txt").replace(/[^a-zA-Z0-9._-]/g, "_");
    const blob = new Blob([snippet.code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = safeName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const lines = activeSnippet ? activeSnippet.code.split("\n") : [];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          className="absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-2rem)] max-w-2xl max-h-[76dvh] bg-black/90 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-emerald-200 min-w-0">
              <Code2 size={16} className="shrink-0" />
              <span className="truncate">Mayra Code Display</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-action="code-display-toggle"
                onClick={onToggleShowCodeOnDisplay}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                  showCodeOnDisplay
                    ? "bg-emerald-500/25 border-emerald-400/50 text-emerald-100"
                    : "bg-white/5 border-white/15 text-white/55"
                }`}
                title="Toggle auto-showing generated code on display"
              >
                Auto-Show: {showCodeOnDisplay ? "ON" : "OFF"}
              </button>
              {snippets.length > 0 && (
                <button
                  type="button"
                  onClick={onClearSnippets}
                  className="p-1.5 rounded-full hover:bg-red-500/20 text-white/55 hover:text-red-300 transition-colors"
                  title="Clear Code Snippets"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={onMinimize}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Minimize Code Display"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                data-action="close"
                onClick={onClose}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Close Code Display"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="p-3.5 flex-1 flex flex-col gap-3 overflow-hidden">
            {/* Snippet Tabs */}
            {snippets.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1 shrink-0">
                {snippets.map((snip) => (
                  <button
                    key={snip.id}
                    type="button"
                    onClick={() => onSelectSnippet(snip)}
                    className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                      activeSnippet?.id === snip.id
                        ? "bg-emerald-500/25 border-emerald-400/50 text-emerald-100"
                        : "bg-white/5 border-white/10 text-white/70 hover:bg-white/15"
                    }`}
                  >
                    {snip.filename || snip.title}
                  </button>
                ))}
              </div>
            )}

            {!activeSnippet ? (
              <div className="py-10 text-center space-y-1.5 bg-white/[0.03] rounded-xl border border-white/10">
                <p className="text-xs text-white/75">এখনো কোনো কোড লেখা হয়নি।</p>
                <p className="text-[11px] text-white/45">
                  মায়রাকে যেকোনো প্রোগ্রাম বা কোড লিখতে বললে ফুল কোডটি এখানে দেখাবে এবং সরাসরি কপি করতে পারবেন।
                </p>
              </div>
            ) : (
              <div className="flex-1 flex flex-col rounded-xl bg-[#0b0d12] border border-white/10 overflow-hidden min-h-0">
                {/* Code Toolbar */}
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white/[0.04] border-b border-white/10 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-white truncate">
                        {activeSnippet.title}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 uppercase">
                        {activeSnippet.language || "code"}
                      </span>
                      <span className="text-[10px] text-white/45">
                        {lines.length} lines
                      </span>
                    </div>
                    {activeSnippet.summary && (
                      <p className="text-[11px] text-white/60 truncate mt-0.5">
                        {activeSnippet.summary}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDownloadCode(activeSnippet)}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] text-white/90 flex items-center gap-1"
                      title={`Download ${activeSnippet.filename}`}
                    >
                      <Download size={12} />
                      <span>Download</span>
                    </button>
                    <button
                      type="button"
                      data-action="copy-code"
                      onClick={() => handleCopyCode(activeSnippet)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/30 hover:bg-emerald-500/45 border border-emerald-400/50 text-xs font-medium text-emerald-50 flex items-center gap-1.5"
                    >
                      {copiedId === activeSnippet.id ? (
                        <>
                          <Check size={13} className="text-emerald-300" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy size={13} />
                          <span>Copy Code</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Full Scrollable Code with Line Numbers */}
                <div className="flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed text-emerald-100/95">
                  <table className="w-full border-collapse">
                    <tbody>
                      {lines.map((line, idx) => (
                        <tr key={idx} className="hover:bg-white/[0.03]">
                          <td className="select-none pr-3 text-right text-[11px] text-white/30 align-top w-8">
                            {idx + 1}
                          </td>
                          <td className="whitespace-pre text-white/90">{line}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
