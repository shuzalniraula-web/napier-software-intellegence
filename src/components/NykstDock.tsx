import { useEffect, useState } from "react";
import { Command, ExternalLink } from "lucide-react";
import { NykstBoard } from "@/components/NykstBoard";
import { NykstPalette } from "@/components/NykstPalette";

/**
 * A small floating window available on every page. The board inside it is the
 * same board that runs standalone beside any coding agent. ⌘K opens the
 * command palette, so every action is one keystroke and a few letters away.
 */
export function NykstDock() {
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
      "nykst-companion",
      "width=440,height=720,left=120,top=80,menubar=no,toolbar=no,location=no",
    );

  return (
    <div className="fixed right-5 bottom-5 z-[120] flex flex-col items-end gap-3">
      {open && (
        <div className="animate-rise flex flex-col items-end gap-2">
          <NykstBoard onClose={() => setOpen(false)} columns />
          <button
            type="button"
            onClick={openCompanion}
            className="border-border bg-card/95 flex items-center gap-2 rounded-full border px-3 py-1.5 text-[10px] text-muted-foreground backdrop-blur-xl hover:text-foreground"
          >
            <ExternalLink className="size-3" /> Open as a standalone window beside your agent
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        aria-label="Search Nykst"
        title="Search everything (⌘K)"
        className="bg-primary text-primary-foreground flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-[0_0_28px_-6px_var(--primary)] backdrop-blur-xl transition-transform hover:-translate-y-0.5"
      >
        <span className="bg-primary size-2 rounded-full shadow-[0_0_10px_var(--primary)]" />
        Nykst
        <Command className="text-muted-foreground size-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="Open Nykst feature board"
        title="Everything Nykst does, in one click"
        className="text-muted-foreground hover:text-foreground text-[10px] underline underline-offset-4"
      >
        Browse all features
      </button>
      <NykstPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
