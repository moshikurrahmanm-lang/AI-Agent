import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Brain,
  Minus,
  X,
  Plus,
  Play,
  Trash2,
  Loader2,
  Sparkles,
  History,
} from "lucide-react";
import type { LearnedSkillItem, LearningEpisodeItem } from "../types/assistant";

interface BrainPanelProps {
  isOpen: boolean;
  skills: LearnedSkillItem[];
  episodes: LearningEpisodeItem[];
  autoLearnEnabled: boolean;
  onToggleAutoLearn: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onLearnCommand: (command: string, instruction?: string) => Promise<void>;
  onRunSkill: (skill: LearnedSkillItem) => void;
  onDeleteSkill: (id: string) => Promise<void>;
}

export default function BrainPanel({
  isOpen,
  skills,
  episodes,
  autoLearnEnabled,
  onToggleAutoLearn,
  onMinimize,
  onClose,
  onLearnCommand,
  onRunSkill,
  onDeleteSkill,
}: BrainPanelProps) {
  const [commandInput, setCommandInput] = useState("");
  const [instructionInput, setInstructionInput] = useState("");
  const [learning, setLearning] = useState(false);
  const [learnError, setLearnError] = useState<string | null>(null);

  const handleTeachSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim()) return;
    setLearning(true);
    setLearnError(null);
    try {
      await onLearnCommand(commandInput.trim(), instructionInput.trim() || undefined);
      setCommandInput("");
      setInstructionInput("");
    } catch (err) {
      setLearnError(err instanceof Error ? err.message : "Failed to learn skill.");
    } finally {
      setLearning(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          className="absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-2rem)] max-w-lg max-h-[72dvh] bg-black/85 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <div className="flex items-center gap-2 text-sm font-medium text-violet-200">
              <Brain size={16} />
              <span>Mayra Self-Learning Brain</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onMinimize}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Minimize Brain"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                data-action="close"
                onClick={onClose}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Close Brain"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="p-4 overflow-y-auto scrollbar-hide space-y-4">
            {/* Self-Learning Mode Toggle */}
            <div className="p-3 rounded-xl bg-violet-500/10 border border-violet-400/25 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Sparkles size={17} className="text-violet-300 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-violet-100">
                    Continuous Self-Learning Mode
                  </p>
                  <p className="text-[11px] text-violet-200/70">
                    Mayra saves new workflows into her SQLite brain when taught or when solving a new command, so she can replay them next time.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleAutoLearn}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  autoLearnEnabled
                    ? "bg-violet-500/30 border-violet-400 text-violet-100"
                    : "bg-white/5 border-white/15 text-white/60"
                }`}
              >
                {autoLearnEnabled ? "ON" : "OFF"}
              </button>
            </div>

            {/* Teach New Command Form */}
            <form
              onSubmit={handleTeachSubmit}
              className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2"
            >
              <p className="text-[11px] uppercase tracking-wider text-white/50 font-medium">
                Teach Mayra a New Command / Skill
              </p>
              <input
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder="Trigger command (e.g. আমার সকাল রুটিন চালাও)"
                className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-white/35 outline-none"
              />
              <input
                type="text"
                value={instructionInput}
                onChange={(e) => setInstructionInput(e.target.value)}
                placeholder="What should Mayra do? (e.g. আজকের বাংলা নিউজ দেখাও আর YouTube-এ লofi গান সার্চ করো)"
                className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-white/35 outline-none"
              />
              {learnError && <p className="text-[11px] text-red-300">{learnError}</p>}
              <button
                type="submit"
                disabled={learning || !commandInput.trim()}
                className="w-full py-1.5 rounded-lg bg-violet-500/30 hover:bg-violet-500/45 border border-violet-400/40 text-xs font-medium text-violet-100 flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {learning ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Plus size={13} />
                )}
                <span>{learning ? "Learning & Updating Brain..." : "Learn & Save Skill"}</span>
              </button>
            </form>

            {/* Learned Skills List */}
            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-wider text-white/45 font-medium">
                Learned Skills ({skills.length})
              </p>
              {skills.length === 0 ? (
                <p className="text-xs text-white/50 py-3 text-center bg-white/[0.03] rounded-xl border border-white/10">
                  No learned skills yet. Teach Mayra above or ask her in voice/chat to learn a new command!
                </p>
              ) : (
                <div className="space-y-2">
                  {skills.map((skill) => (
                    <div
                      key={skill.id}
                      className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{skill.name}</p>
                          <p className="text-[11px] text-white/60">{skill.description}</p>
                        </div>
                        <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200">
                          Used {skill.usageCount}×
                        </span>
                      </div>
                      <p className="text-[10px] text-violet-200/80">
                        Triggers: {skill.triggerPhrases.join(", ")}
                      </p>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[10px] text-white/45">
                          {skill.steps.length} step(s):{" "}
                          {skill.steps.map((s) => s.tool).join(" → ") || "response"}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onRunSkill(skill)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/40 text-[11px] text-emerald-100 flex items-center gap-1"
                            title="Run Skill"
                          >
                            <Play size={11} />
                            <span>Run</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSkill(skill.id)}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-red-500/25 text-white/60 hover:text-red-200"
                            title="Delete Skill"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Learning History */}
            {episodes.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] uppercase tracking-wider text-white/45 font-medium flex items-center gap-1">
                  <History size={11} />
                  <span>Recent Brain Updates</span>
                </p>
                <div className="space-y-1.5">
                  {episodes.slice(0, 6).map((ep) => (
                    <div
                      key={ep.id}
                      className="p-2 rounded-lg bg-black/40 border border-white/10 text-[11px]"
                    >
                      <p className="text-white/85 truncate">&ldquo;{ep.userCommand}&rdquo;</p>
                      <p className="text-cyan-200/75 text-[10px]">{ep.resolutionSummary}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
