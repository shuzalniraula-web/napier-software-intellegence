/**
 * WorkspaceRail — the single-repo workspace navigation.
 *
 * Six views: Overview · Issues · Co Work · Buildspace · Build Space ·
 * Scorecard. One plain icon + label per row, one sliding highlight —
 * no icon tiles, no captions, no decoration competing with the labels.
 * Physical, not decorative: one spring vocabulary (src/lib/motion.ts).
 */

import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { SPRING_TACTILE } from "@/lib/motion";
import {
  BuildspaceIcon,
  CoworkIcon,
  IssuesIcon,
  OverviewIcon,
  ScorecardIcon,
  TerminalIcon,
  type WorkspaceIcon,
} from "./WorkspaceIcons";

export type RailView =
  | "overview"
  | "issues"
  | "cowork"
  | "buildspace"
  | "terminal"
  | "scorecard";

const ITEMS: Array<{ id: RailView; label: string; icon: WorkspaceIcon }> = [
  { id: "overview", label: "Graph", icon: OverviewIcon },
  { id: "issues", label: "Issues", icon: IssuesIcon },
  { id: "cowork", label: "Co Work", icon: CoworkIcon },
  { id: "buildspace", label: "Buildspace", icon: BuildspaceIcon },
  { id: "terminal", label: "Build Space", icon: TerminalIcon },
  { id: "scorecard", label: "Scorecard", icon: ScorecardIcon },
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
      className="hidden w-[184px] shrink-0 flex-col border-r border-white/[0.06] bg-white/[0.02] px-2.5 py-4 backdrop-blur md:flex"
    >
      <p className="text-muted-foreground/70 px-2 pb-3 font-mono text-[9px] tracking-[0.22em] uppercase">
        Workspace
      </p>
      <div className="flex flex-col gap-0.5">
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
                "relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none transition-colors",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {active && (
                <motion.span
                  layoutId="workspace-rail-active"
                  transition={SPRING_TACTILE}
                  className="bg-primary/10 absolute inset-0 rounded-lg"
                />
              )}
              <Icon
                size={16}
                strokeWidth={1.75}
                className={cn("shrink-0 transition-colors", active && "text-primary")}
              />
              <span className="relative text-[13px] font-medium tracking-[-0.01em]">
                {item.label}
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
      className="md:hidden flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] p-1 backdrop-blur"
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
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors",
              active
                ? "bg-primary/15 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon size={15} strokeWidth={1.75} className={cn(active && "text-primary")} />
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
