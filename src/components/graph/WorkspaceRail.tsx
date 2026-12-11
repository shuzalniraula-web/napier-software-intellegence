/**
 * WorkspaceRail — the single-repo workspace navigation.
 *
 * Five views:
 *   Overview   — the living graph + a right-side issue panel toggle.
 *   Issues     — tracked signals for the inspected node.
 *   Co Work    — shared agents working from the same evidence.
 *   Buildspace — virtual coding (the pre-change workbench).
 *   Scorecard  — single-repo health and calibration snapshot.
 *
 * Physical, not decorative: one spring vocabulary (src/lib/motion.ts), a
 * sliding active marker, and no star/sparkle glyphs — this is infrastructure,
 * not a magic trick.
 */

import { motion } from "motion/react";
import { Code2, CircleAlert, Gauge, Network, UsersRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { SPRING_TACTILE } from "@/lib/motion";

export type RailView = "overview" | "issues" | "cowork" | "buildspace" | "scorecard";

const ITEMS: Array<{ id: RailView; label: string; caption: string; icon: typeof Network }> = [
  { id: "overview", label: "Overview", caption: "The living system map", icon: Network },
  { id: "issues", label: "Issues", caption: "Open issues and tracked signals", icon: CircleAlert },
  { id: "cowork", label: "Co Work", caption: "Agents on shared evidence", icon: UsersRound },
  { id: "buildspace", label: "Buildspace", caption: "Plan the change before code", icon: Code2 },
  { id: "scorecard", label: "Scorecard", caption: "Repository health and verdicts", icon: Gauge },
];

export function WorkspaceRail({
  view,
  onChange,
}: {
  view: RailView;
  onChange: (view: RailView) => void;
}) {
  return (
    <nav
      aria-label="Workspace views"
      className="border-border bg-card/40 hidden w-[200px] shrink-0 flex-col border-r py-3 backdrop-blur md:flex"
    >
      <p className="text-muted-foreground px-4 pb-3 text-[10px] font-medium tracking-[0.16em] uppercase">
        Workspace
      </p>
      <div className="flex flex-col gap-1 px-2">
        {ITEMS.map((item) => {
          const active = view === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(item.id)}
              data-motion-tactile=""
              className={cn(
                "group relative flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {active && (
                <motion.span
                  layoutId="workspace-rail-active"
                  transition={SPRING_TACTILE}
                  className="border-primary/20 bg-primary/10 absolute inset-0 rounded-xl border"
                />
              )}
              <motion.span
                whileHover={{ scale: 1.04 }}
                whileTap={{ scale: 0.92 }}
                transition={SPRING_TACTILE}
                className={cn(
                  "relative mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border",
                  active
                    ? "border-primary/30 bg-primary/15 text-primary"
                    : "border-border bg-surface/60 text-muted-foreground group-hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" />
              </motion.span>
              <span className="relative min-w-0">
                <span className="block text-[13px] font-semibold tracking-tight">{item.label}</span>
                <span className="text-muted-foreground mt-0.5 block text-[10px] leading-snug">
                  {item.caption}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** The compact mobile version of the same five views. */
export function WorkspaceRailMobile({
  view,
  onChange,
}: {
  view: RailView;
  onChange: (view: RailView) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Workspace views"
      className="border-border bg-surface/90 md:hidden flex items-center gap-1 rounded-xl border p-1"
    >
      {ITEMS.map((item) => {
        const active = view === item.id;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-colors",
              active ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
