import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ExternalLink, LayoutGrid } from "lucide-react";
import { NapierBoard } from "@/components/NapierBoard";
import { NapierPalette } from "@/components/NapierPalette";
import { bouncyOverlay, tactile } from "@/lib/motion";

/**
 * A small floating window available on every page. The board inside it is the
 * same board that runs standalone beside any coding agent. ⌘K opens the
 * command palette, so every action is one keystroke and a few letters away.
 */
export function NapierDock() {
  const [open, setOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
      if (event.key === "Escape") {
        setOpen(false);
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openCompanion = () =>
    window.open(
      "/companion",
      "napier-companion",
      "width=440,height=720,left=120,top=80,menubar=no,toolbar=no,location=no",
    );

  return (
    <div className="fixed right-5 bottom-5 z-[120] flex flex-col items-end gap-3">
      <AnimatePresence>
        {open && (
          <motion.div
            variants={bouncyOverlay}
            initial="hidden"
            animate="visible"
            exit="exit"
            style={{ originX: 1, originY: 1 }}
            className="flex flex-col items-end gap-2"
          >
            <NapierBoard onClose={() => setOpen(false)} columns />
            <motion.button
              type="button"
              onClick={openCompanion}
              {...tactile}
              className="border-border bg-card/95 flex items-center gap-2 rounded-full border px-3 py-1.5 text-[10px] text-muted-foreground backdrop-blur-xl hover:text-foreground"
            >
              <ExternalLink className="size-3" /> Open as a standalone window beside your agent
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
      <motion.button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="Open Napier features"
        title="Everything Napier does, in one click"
        {...tactile}
        className="premium-button flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold text-[#04222b]"
      >
        <LayoutGrid className="size-3.5" />
        Features
      </motion.button>
      <NapierPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
