import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Play, Search, X, Minus, ExternalLink, Loader2, Youtube } from "lucide-react";
import type { YouTubeVideoItem } from "../types/assistant";

interface YouTubePanelProps {
  isOpen: boolean;
  videos: YouTubeVideoItem[];
  activeVideo: YouTubeVideoItem | null;
  searchQuery: string;
  isLoading: boolean;
  onMinimize: () => void;
  onClose: () => void;
  onSearch: (query: string) => void;
  onSelectVideo: (video: YouTubeVideoItem) => void;
}

export default function YouTubePanel({
  isOpen,
  videos,
  activeVideo,
  searchQuery,
  isLoading,
  onMinimize,
  onClose,
  onSearch,
  onSelectVideo,
}: YouTubePanelProps) {
  const [localQuery, setLocalQuery] = useState(searchQuery);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!localQuery.trim()) return;
    onSearch(localQuery.trim());
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, x: -30 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -30 }}
          className="absolute top-20 left-4 md:left-12 z-30 w-[calc(100vw-2rem)] max-w-md max-h-[68dvh] bg-black/80 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <div className="flex items-center gap-2 text-sm font-medium text-red-300">
              <Youtube size={16} />
              <span>YouTube Player{searchQuery ? ` · ${searchQuery}` : ""}</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onMinimize}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Minimize YouTube"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                data-action="close"
                onClick={onClose}
                className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Close YouTube"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 px-3 py-2 border-b border-white/10 bg-white/[0.03]"
          >
            <input
              type="text"
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
              placeholder="Search songs or videos..."
              className="flex-1 bg-transparent text-xs md:text-sm text-white placeholder:text-white/35 outline-none"
            />
            <button
              type="submit"
              className="p-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/35 text-red-200 transition-colors"
              title="Search YouTube"
            >
              <Search size={14} />
            </button>
          </form>

          {activeVideo && (
            <div className="border-b border-white/10 bg-black">
              <div className="aspect-video w-full">
                <iframe
                  key={activeVideo.videoId}
                  src={`https://www.youtube.com/embed/${encodeURIComponent(activeVideo.videoId)}?autoplay=1&rel=0`}
                  title={activeVideo.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="w-full h-full border-0"
                />
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2 bg-white/[0.03]">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">{activeVideo.title}</p>
                  <p className="text-[11px] text-white/50 truncate">{activeVideo.channel}</p>
                </div>
                <a
                  href={`https://www.youtube.com/watch?v=${encodeURIComponent(activeVideo.videoId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-white/70 hover:text-white transition-colors"
                  title="Open on YouTube"
                >
                  <ExternalLink size={13} />
                </a>
              </div>
            </div>
          )}

          <div className="p-3 overflow-y-auto scrollbar-hide space-y-2">
            {isLoading ? (
              <div className="flex items-center justify-center py-8 text-white/60 text-sm gap-2">
                <Loader2 size={16} className="animate-spin" />
                <span>Searching YouTube...</span>
              </div>
            ) : videos.length === 0 ? (
              <p className="text-center py-6 text-white/50 text-xs">
                Ask Mayra to search a song or type above!
              </p>
            ) : (
              videos.map((video, idx) => {
                const isActive = activeVideo?.videoId === video.videoId;
                return (
                  <button
                    key={video.videoId}
                    type="button"
                    data-action={`youtube-item-${idx + 1}`}
                    onClick={() => onSelectVideo(video)}
                    title={video.title}
                    className={`w-full text-left p-2 rounded-xl border transition-all flex items-center gap-3 group ${
                      isActive
                        ? "bg-red-500/20 border-red-400/50"
                        : "bg-white/5 hover:bg-white/10 border-white/5"
                    }`}
                  >
                    <div className="relative w-20 h-12 rounded-lg overflow-hidden shrink-0 bg-black/60">
                      <img
                        src={video.thumbnail}
                        alt={video.title}
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-80 group-hover:opacity-100">
                        <Play size={14} className="text-white fill-white" />
                      </div>
                      {video.duration && (
                        <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-[10px] text-white/90">
                          {video.duration}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-white/90 font-medium line-clamp-2 leading-snug group-hover:text-red-200">
                        {idx + 1}. {video.title}
                      </p>
                      <p className="mt-1 text-[11px] text-white/45 truncate">{video.channel}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
