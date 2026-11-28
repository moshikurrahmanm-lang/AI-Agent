import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Image as ImageIcon,
  Minus,
  X,
  Sparkles,
  Download,
  Loader2,
  Maximize2,
} from "lucide-react";
import type { GeneratedImageItem } from "../types/assistant";

interface ImagePanelProps {
  isOpen: boolean;
  images: GeneratedImageItem[];
  activeImage: GeneratedImageItem | null;
  isGenerating: boolean;
  onSelectImage: (img: GeneratedImageItem) => void;
  onGenerateImage: (prompt: string, aspectRatio: string) => Promise<void>;
  onMinimize: () => void;
  onClose: () => void;
}

const ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"];

export default function ImagePanel({
  isOpen,
  images,
  activeImage,
  isGenerating,
  onSelectImage,
  onGenerateImage,
  onMinimize,
  onClose,
}: ImagePanelProps) {
  const [promptInput, setPromptInput] = useState("");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim() || isGenerating) return;
    setError(null);
    try {
      await onGenerateImage(promptInput.trim(), aspectRatio);
      setPromptInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate image.");
    }
  };

  const handleDownloadPng = async (img: GeneratedImageItem) => {
    try {
      const imageEl = new window.Image();
      imageEl.crossOrigin = "anonymous";
      await new Promise<void>((resolve, reject) => {
        imageEl.onload = () => resolve();
        imageEl.onerror = () => reject(new Error("Image load failed"));
        imageEl.src = img.dataUrl;
      });

      const canvas = document.createElement("canvas");
      canvas.width = imageEl.naturalWidth || 1024;
      canvas.height = imageEl.naturalHeight || 1024;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(imageEl, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL("image/png");
        const link = document.createElement("a");
        link.href = pngUrl;
        link.download = `mayra-image-${img.id.slice(0, 8)}.png`;
        link.click();
        return;
      }
    } catch {
      // Fallback direct download
    }

    const link = document.createElement("a");
    link.href = img.dataUrl;
    link.download = `mayra-image-${img.id.slice(0, 8)}.svg`;
    link.click();
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.aside
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.97 }}
            className="absolute top-20 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-2rem)] max-w-lg max-h-[75dvh] bg-black/85 border border-white/15 rounded-2xl backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <div className="flex items-center gap-2 text-sm font-medium text-pink-200">
                <ImageIcon size={16} />
                <span>Mayra Image Studio</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onMinimize}
                  className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                  title="Minimize Image Studio"
                >
                  <Minus size={15} />
                </button>
                <button
                  type="button"
                  data-action="close"
                  onClick={onClose}
                  className="p-1 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                  title="Close Image Studio"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto scrollbar-hide space-y-3">
              {/* Generate Form */}
              <form onSubmit={handleSubmit} className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={promptInput}
                    onChange={(e) => setPromptInput(e.target.value)}
                    placeholder="ছবির বর্ণনা লিখুন (e.g. রাতের ঢাকা, পাহাড়ে সূর্যাস্ত...)"
                    className="flex-1 bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-xs text-white placeholder:text-white/35 outline-none"
                  />
                  <select
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value)}
                    className="bg-black/60 border border-white/15 rounded-xl px-2 py-2 text-xs text-white outline-none"
                    title="Aspect Ratio"
                  >
                    {ASPECT_RATIOS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                {error && <p className="text-[11px] text-red-300">{error}</p>}
                <button
                  type="submit"
                  disabled={isGenerating || !promptInput.trim()}
                  className="w-full py-2 rounded-xl bg-gradient-to-r from-pink-500/35 to-violet-500/35 hover:from-pink-500/50 hover:to-violet-500/50 border border-pink-400/40 text-xs font-medium text-white flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>ছবি তৈরি হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={13} />
                      <span>Generate &amp; Open Image</span>
                    </>
                  )}
                </button>
              </form>

              {/* Active Image Preview */}
              {isGenerating && !activeImage && (
                <div className="aspect-square max-h-64 w-full rounded-xl bg-white/5 border border-white/10 flex flex-col items-center justify-center gap-2 text-xs text-white/65">
                  <Loader2 size={22} className="animate-spin text-pink-300" />
                  <span>মায়রা ছবি তৈরি করছে...</span>
                </div>
              )}

              {activeImage && (
                <div className="rounded-xl bg-black/50 border border-white/10 overflow-hidden">
                  <div className="relative bg-black/70 flex items-center justify-center">
                    <img
                      src={activeImage.dataUrl}
                      alt={activeImage.prompt}
                      className="w-full max-h-72 object-contain"
                    />
                    <div className="absolute top-2 right-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFullscreen(true)}
                        className="p-1.5 rounded-lg bg-black/70 hover:bg-black text-white/85 border border-white/15"
                        title="Open Full View"
                      >
                        <Maximize2 size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadPng(activeImage)}
                        className="px-2.5 py-1.5 rounded-lg bg-black/75 hover:bg-black text-white text-[11px] font-medium border border-white/15 flex items-center gap-1"
                        title="Download PNG"
                      >
                        <Download size={12} />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                  <div className="p-2.5 border-t border-white/10 space-y-0.5">
                    <p className="text-xs text-white/90 line-clamp-2">{activeImage.prompt}</p>
                    <p className="text-[10px] text-white/45">Ratio: {activeImage.aspectRatio}</p>
                  </div>
                </div>
              )}

              {/* History Thumbnails */}
              {images.length > 1 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] uppercase tracking-wider text-white/45 font-medium">
                    Generated Gallery ({images.length})
                  </p>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {images.map((img) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => onSelectImage(img)}
                        className={`shrink-0 w-16 h-16 rounded-lg overflow-hidden border transition-all ${
                          activeImage?.id === img.id
                            ? "border-pink-400 ring-1 ring-pink-400/50"
                            : "border-white/15 opacity-75 hover:opacity-100"
                        }`}
                        title={img.prompt}
                      >
                        <img
                          src={img.dataUrl}
                          alt={img.prompt}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Fullscreen Lightbox */}
      <AnimatePresence>
        {fullscreen && activeImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4 gap-3"
            onClick={() => setFullscreen(false)}
          >
            <div
              className="relative max-w-4xl max-h-[82dvh] flex flex-col items-center gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={activeImage.dataUrl}
                alt={activeImage.prompt}
                className="max-h-[75dvh] max-w-full rounded-2xl border border-white/20 object-contain shadow-2xl"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleDownloadPng(activeImage)}
                  className="px-4 py-2 rounded-full bg-pink-500/30 hover:bg-pink-500/45 border border-pink-400/50 text-xs font-medium text-white flex items-center gap-1.5"
                >
                  <Download size={14} />
                  <span>Download PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreen(false)}
                  className="px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-medium text-white"
                >
                  Close
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
