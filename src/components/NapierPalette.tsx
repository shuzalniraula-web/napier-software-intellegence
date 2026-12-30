import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  Building2,
  Code2,
  Command,
  FileSearch,
  GitBranch,
  Search,
  ShieldCheck,
  Users,
  Activity,
  Brain,
  Play,
} from "lucide-react";
import { FEATURES, TEAM_FEATURES, type Feature } from "@/components/NapierBoard";
import { bouncyOverlay, shouldDismissDrag, SPRING_TACTILE, tactile } from "@/lib/motion";

/**
 * The command palette: one keystroke, everything Napier can do.
 *
 * This is where the "insane feeling" lives — a product that answers in the
 * time it takes to type. Every action is reachable without a mouse, the file
 * lookup is typed as you go, and the empty state teaches rather than shrugs.
 */

const ICONS: Record<string, typeof GitBranch> = {
  GitBranch,
  ShieldCheck,
  Users,
  Play,
  Code2,
  Brain,
  Activity,
  Building2,
  Command,
};

type Item = {
  id: string;
  label: string;
  hint?: string;
  icon: typeof GitBranch;
  group: string;
  run: () => void;
};

function openCompanion() {
  window.open(
    "/companion",
    "napier-companion",
    "width=440,height=720,left=120,top=80,menubar=no,toolbar=no,location=no",
  );
}

export function NapierPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      // Focus after the overlay paints, so the caret lands in the field.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const go = (to: string) => {
    onClose();
    void navigate({ to: to as never });
  };

  const items = useMemo<Item[]>(() => {
    const actions: Item[] = [
      ...FEATURES.map((feature: Feature) => ({
        id: `feature-${feature.id}`,
        label: feature.title,
        hint: feature.detail,
        icon:
          ICONS[feature.id === "map" ? "GitBranch" : (feature.icon?.name ?? "Command")] ?? Command,
        group: "Napier",
        run: () => go(feature.to),
      })),
      ...TEAM_FEATURES.map((feature) => ({
        id: `team-${feature.id}`,
        label: feature.title,
        hint: feature.detail,
        icon: ICONS[feature.icon?.name ?? "Building2"] ?? Building2,
        group: "Team",
        run: () => go(feature.to),
      })),
      {
        id: "evidence",
        label: "Look up any file",
        hint: "Risk, contracts, structure and operations — facts, not a story",
        icon: FileSearch,
        group: "Napier",
        run: () => go("/companion"),
      },
      {
        id: "companion",
        label: "Open the companion window",
        hint: "Napier beside your terminal agent",
        icon: Command,
        group: "Napier",
        run: () => {
          onClose();
          openCompanion();
        },
      },
    ];
    return actions;
  }, [navigate]);

  // Typing something that looks like a path offers the file lookup directly.
  const looksLikePath = /[./\\]/.test(query.trim()) && query.trim().length > 2;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q
      ? items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) || (item.hint ?? "").toLowerCase().includes(q),
        )
      : items;
    return looksLikePath
      ? [
          {
            id: "evidence-direct",
            label: `Evidence for ${query.trim()}`,
            hint: "Read the real analysis for exactly this file",
            icon: FileSearch,
            group: "Look up",
            run: () => {
              onClose();
              void navigate({ to: "/companion" as never });
              // The companion board reads the path from the query string once,
              // so the person lands on the answer instead of an empty field.
              window.setTimeout(() => {
                window.dispatchEvent(
                  new CustomEvent("napier:evidence", { detail: { path: query.trim() } }),
                );
              }, 400);
            },
          } as Item,
          ...matches,
        ]
      : matches;
  }, [items, query, looksLikePath, navigate, onClose]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const groups: Array<{ name: string; items: Array<Item & { index: number }> }> = [];
  filtered.forEach((item, index) => {
    const last = groups[groups.length - 1];
    if (last && last.name === item.group) last.items.push({ ...item, index });
    else groups.push({ name: item.group, items: [{ ...item, index }] });
  });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={SPRING_TACTILE}
          className="fixed inset-0 z-[200] flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm"
          onClick={onClose}
          role="presentation"
        >
          <motion.div
            variants={bouncyOverlay}
            initial="hidden"
            animate="visible"
            exit="exit"
            style={{ originY: 0 }}
            drag="y"
            dragElastic={0.2}
            dragConstraints={{ top: 0, bottom: 0 }}
            onDragEnd={(_, info) => {
              if (shouldDismissDrag(_, info)) onClose();
            }}
            className="premium-panel w-full max-w-lg cursor-grab overflow-hidden rounded-2xl border border-white/10 shadow-2xl active:cursor-grabbing"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Napier command palette"
          >
            <div className="flex items-center gap-3 border-b border-white/10 bg-white/3 px-4 py-3">
              <Search className="size-4 shrink-0 text-cyan-300/90" strokeWidth={1.5} />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActive((current) => Math.min(current + 1, filtered.length - 1));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive((current) => Math.max(current - 1, 0));
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    filtered[active]?.run();
                  }
                }}
                placeholder="Search anything, or type a file path…"
                aria-label="Search Napier"
                className="w-full bg-transparent text-sm text-[#e6ece9] outline-none placeholder:text-[#8b978f]"
              />
              <kbd className="shrink-0 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-[#8b978f]">
                esc
              </kbd>
            </div>

            <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <div className="px-3 py-8 text-center">
                  <p className="text-sm text-[#e6ece9]">Nothing matches "{query}"</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#8b978f]">
                    Type a file path like <span className="font-mono">src/lib/billing.ts</span> to
                    read the real evidence behind it.
                  </p>
                </div>
              ) : (
                groups.map((group) => (
                  <div key={group.name} className="mb-2">
                    <p className="px-3 py-1 text-[10px] font-semibold tracking-[0.18em] text-white/40 uppercase">
                      {group.name}
                    </p>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = item.index === active;
                      return (
                        <motion.button
                          key={item.id}
                          type="button"
                          data-index={item.index}
                          onMouseEnter={() => setActive(item.index)}
                          onClick={item.run}
                          {...tactile}
                          className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left ${
                            isActive
                              ? "border-cyan-300/50 bg-cyan-300/10"
                              : "border-white/10 bg-white/3 hover:bg-white/6"
                          }`}
                        >
                          <Icon className="size-4 shrink-0 text-cyan-300/90" strokeWidth={1.5} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium text-[#e6ece9]">
                              {item.label}
                            </span>
                            {item.hint && (
                              <span className="block truncate text-[11px] text-[#8b978f]">
                                {item.hint}
                              </span>
                            )}
                          </span>
                          {isActive && <ArrowRight className="size-3.5 shrink-0 text-cyan-300" />}
                        </motion.button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center gap-4 border-t border-white/10 px-4 py-2 text-[10px] text-[#8b978f]">
              <span>↑↓ move</span>
              <span>↵ open</span>
              <span>esc close</span>
              <span className="ml-auto">Napier</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
