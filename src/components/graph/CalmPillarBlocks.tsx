import { motion } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * Calm pillar blocks — the reference explorer pattern:
 * a plain question (already in the pillar header), then quiet stat rows
 * and ONE bordered list of real files where every row is clickable.
 * No cards-in-cards, no shadows, one hairline at a time.
 */

export type CalmStat = { label: string; value: string };

export function CalmStats({ stats }: { stats: CalmStat[] }) {
  return (
    <div className="border-border/60 bg-card/40 mt-4 rounded-2xl border px-5 py-1.5">
      {stats.map((s) => (
        <div
          key={s.label}
          className="border-border/60 flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0"
        >
          <span className="text-[13px] text-muted-foreground">{s.label}</span>
          <span className="text-sm font-medium tabular-nums">{s.value}</span>
        </div>
      ))}
    </div>
  );
}

export function CalmFileList({
  title,
  emptyText,
  rows,
  max = 12,
  onOpen,
}: {
  title: string;
  emptyText: string;
  rows: Array<{ path: string; meta?: string }>;
  max?: number;
  onOpen: (path: string) => void;
}) {
  return (
    <section className="mt-6">
      <p className="text-muted-foreground text-[13px] font-medium">{title}</p>
      {rows.length ? (
        <div className="border-border/60 bg-card/40 mt-2 divide-y divide-border/50 overflow-hidden rounded-2xl border">
          {rows.slice(0, max).map((row, i) => (
            <motion.button
              key={`${row.path}-${i}`}
              type="button"
              whileTap={{ scale: 0.99 }}
              transition={{ type: "spring", stiffness: 500, damping: 30 }}
              onClick={() => onOpen(row.path)}
              className="hover:bg-surface-2/60 block w-full truncate px-5 py-2.5 text-left font-mono text-[12px] transition-colors"
              title={row.path}
            >
              <span className="text-primary">{row.path}</span>
              {row.meta ? <span className="text-muted-foreground"> · {row.meta}</span> : null}
            </motion.button>
          ))}
          {rows.length > max && (
            <p className="text-muted-foreground px-5 py-2.5 text-[11px]">
              +{rows.length - max} more — browse the full list in the system tree
            </p>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground mt-2 text-[13px]">{emptyText}</p>
      )}
    </section>
  );
}

export function calmRowClass(active: boolean) {
  return cn(active ? "text-primary" : "hover:text-primary");
}
