import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Inbox,
  X,
  Minus,
  Check,
  Volume2,
  Plus,
  Send,
  Link2,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import type { IncomingMessageItem, MessagePlatform } from "../types/assistant";

interface InboxPanelProps {
  isOpen: boolean;
  messages: IncomingMessageItem[];
  autoReplyEnabled: boolean;
  onToggleAutoReply: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onApproveReply: (id: string, replyText: string) => Promise<void>;
  onDismissMessage: (id: string) => Promise<void>;
  onReadAloud: (msg: IncomingMessageItem) => void;
  onReceiveMessage: (params: {
    platform: MessagePlatform;
    sender: string;
    text: string;
  }) => Promise<void>;
}

const PLATFORMS: MessagePlatform[] = ["Messenger", "YouTube", "Facebook", "WhatsApp", "Other"];

export default function InboxPanel({
  isOpen,
  messages,
  autoReplyEnabled,
  onToggleAutoReply,
  onMinimize,
  onClose,
  onApproveReply,
  onDismissMessage,
  onReadAloud,
  onReceiveMessage,
}: InboxPanelProps) {
  const [showComposer, setShowComposer] = useState(false);
  const [platform, setPlatform] = useState<MessagePlatform>("Messenger");
  const [sender, setSender] = useState("");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editedReplies, setEditedReplies] = useState<Record<string, string>>({});

  const handleReceiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sender.trim() || !text.trim()) return;
    setSubmitting(true);
    try {
      await onReceiveMessage({
        platform,
        sender: sender.trim(),
        text: text.trim(),
      });
      setSender("");
      setText("");
      setShowComposer(false);
    } finally {
      setSubmitting(false);
    }
  };

  const webhookUrl =
    typeof window !== "undefined" ? `${window.location.origin}/api/messages/incoming` : "/api/messages/incoming";

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, x: 30 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 30 }}
          className="absolute top-20 right-4 md:right-12 z-30 w-[calc(100vw-2rem)] max-w-md max-h-[68dvh] bg-black/80 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <div className="flex items-center gap-2 text-sm font-medium text-pink-200">
              <Inbox size={16} />
              <span>Auto-Reply Inbox</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-action="auto-reply-toggle"
                onClick={onToggleAutoReply}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                  autoReplyEnabled
                    ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200"
                    : "bg-white/5 border-white/15 text-white/60"
                }`}
                title="Toggle Auto-Reply Assistant"
              >
                Auto-Reply: {autoReplyEnabled ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                onClick={onMinimize}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Minimize Inbox"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                data-action="close"
                onClick={onClose}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Close Inbox"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="px-4 py-2 border-b border-white/10 bg-white/[0.02] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] text-white/50 truncate">
              <Link2 size={12} className="shrink-0 text-violet-300" />
              <span className="truncate">Webhook: {webhookUrl}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowComposer(!showComposer)}
              className="shrink-0 px-2.5 py-1 rounded-lg bg-violet-500/20 hover:bg-violet-500/35 text-violet-200 text-[11px] font-medium flex items-center gap-1 transition-colors"
            >
              <Plus size={12} />
              <span>Receive Message</span>
            </button>
          </div>

          {showComposer && (
            <form
              onSubmit={handleReceiveSubmit}
              className="p-3 border-b border-white/10 bg-white/[0.04] space-y-2"
            >
              <div className="flex gap-2">
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as MessagePlatform)}
                  className="bg-black/60 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                >
                  {PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={sender}
                  onChange={(e) => setSender(e.target.value)}
                  placeholder="Sender name..."
                  className="flex-1 bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-white/35 outline-none"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Incoming message text..."
                  className="flex-1 bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-white/35 outline-none"
                />
                <button
                  type="submit"
                  disabled={submitting || !sender.trim() || !text.trim()}
                  className="px-3 py-1.5 rounded-lg bg-pink-500 hover:bg-pink-600 disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1"
                >
                  <Send size={12} />
                  <span>Add</span>
                </button>
              </div>
            </form>
          )}

          <div className="p-3 overflow-y-auto scrollbar-hide space-y-2.5">
            {messages.length === 0 ? (
              <div className="text-center py-8 px-4 space-y-2">
                <p className="text-xs text-white/60">
                  No incoming messages yet.
                </p>
                <p className="text-[11px] text-white/40 leading-relaxed">
                  Connect Messenger, YouTube, or Facebook webhooks to{" "}
                  <code className="text-violet-300">/api/messages/incoming</code> or click{" "}
                  <span className="text-white/70">Receive Message</span> above. Mayra will read incoming messages aloud and ask your permission before auto-replying.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const replyValue = editedReplies[msg.id] ?? msg.draftReply;
                return (
                  <div
                    key={msg.id}
                    className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded-full bg-violet-500/25 border border-violet-400/40 text-[10px] font-medium text-violet-200">
                          {msg.platform}
                        </span>
                        <span className="text-xs font-semibold text-white truncate">
                          {msg.sender}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onReadAloud(msg)}
                          className="p-1 rounded-lg hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                          title="Read aloud"
                        >
                          <Volume2 size={13} />
                        </button>
                        {msg.status === "replied" && (
                          <span className="text-[10px] text-emerald-300 flex items-center gap-1">
                            <CheckCircle2 size={12} /> Replied
                          </span>
                        )}
                        {msg.status === "dismissed" && (
                          <span className="text-[10px] text-white/40 flex items-center gap-1">
                            <XCircle size={12} /> Ignored
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-white/90 leading-relaxed bg-black/35 rounded-lg p-2 border border-white/5">
                      {msg.text}
                    </p>

                    {msg.status === "pending" ? (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={replyValue}
                          onChange={(e) =>
                            setEditedReplies((prev) => ({ ...prev, [msg.id]: e.target.value }))
                          }
                          className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-pink-100 outline-none focus:border-pink-400/60"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            data-action="approve-reply"
                            onClick={() => onApproveReply(msg.id, replyValue)}
                            className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/40 text-emerald-100 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Check size={13} />
                            <span>Approve &amp; Send</span>
                          </button>
                          <button
                            type="button"
                            data-action="reject-reply"
                            onClick={() => onDismissMessage(msg.id)}
                            className="py-1.5 px-3 rounded-lg bg-white/5 hover:bg-red-500/20 border border-white/10 text-white/70 hover:text-red-200 text-xs font-medium transition-colors"
                          >
                            Ignore
                          </button>
                        </div>
                      </div>
                    ) : (
                      msg.sentReply && (
                        <p className="text-[11px] text-emerald-200/80">
                          Sent reply: &ldquo;{msg.sentReply}&rdquo;
                        </p>
                      )
                    )}
                  </div>
                );
              })
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
