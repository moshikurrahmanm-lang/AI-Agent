import { motion, AnimatePresence } from "motion/react";
import type { VirtualCursorState } from "../types/assistant";

interface VirtualCursorProps {
  cursor: VirtualCursorState;
}

export default function VirtualCursor({ cursor }: VirtualCursorProps) {
  return (
    <AnimatePresence>
      {cursor.visible && (
        <motion.div
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{
            opacity: 1,
            scale: cursor.clicking ? 0.85 : 1,
            x: cursor.x,
            y: cursor.y,
          }}
          exit={{ opacity: 0, scale: 0.8 }}
          transition={{ type: "spring", stiffness: 320, damping: 28 }}
          className="fixed top-0 left-0 z-50 pointer-events-none select-none"
        >
          {/* Click ripple */}
          {cursor.clicking && (
            <motion.div
              initial={{ scale: 0.4, opacity: 0.9 }}
              animate={{ scale: 2.2, opacity: 0 }}
              transition={{ duration: 0.45, ease: "easeOut" }}
              className="absolute -left-4 -top-4 w-8 h-8 rounded-full border-2 border-pink-400 bg-violet-500/30"
            />
          )}

          {/* Pointer SVG */}
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            className="drop-shadow-[0_0_10px_rgba(236,72,153,0.9)]"
          >
            <path
              d="M4 2L19 13.5L11.5 14.5L8.5 21.5L4 2Z"
              fill="#ec4899"
              stroke="#ffffff"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>

          {cursor.label && (
            <div className="mt-1 ml-3 px-2 py-0.5 rounded bg-black/80 border border-pink-400/40 text-[11px] text-pink-200 whitespace-nowrap shadow-lg">
              {cursor.label}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
