import { useMemo, useState } from "react";
import { intelligenceFor, type MemorySystem } from "@/lib/intelligence";
import { kindLabel, type GraphNode } from "@/lib/graph-data";
import { cn } from "@/lib/utils";

function Gauge({ value, tone }: { value: number; tone: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="flex items-center gap-2">
      <div className="bg-surface-2 relative h-1.5 w-24 overflow-hidden rounded-full">
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${pct}%`, background: tone }}
        />
      </div>
      <span className="text-muted-foreground font-mono text-[10px]">{pct}%</span>
    </div>
  );
}

function MemoryCard({ sys }: { sys: MemorySystem }) {
  const [open, setOpen] = useState(sys.index === 1);

  return (
    <article
      className="border-border bg-card/70 animate-rise overflow-hidden rounded-2xl border backdrop-blur"
      style={{ animationDelay: `${sys.index * 60}ms`, boxShadow: "var(--shadow-panel)" }}
    >
      <div className="relative">
        <span
          className="absolute inset-x-0 top-0 h-0.5"
          style={{ background: sys.tone, opacity: 0.9 }}
        />
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-start gap-4 px-5 py-4 text-left"
        >
          <span
            className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl font-mono text-sm font-semibold"
            style={{
              background: `color-mix(in oklab, ${sys.tone} 16%, transparent)`,
              color: sys.tone,
              border: `1px solid color-mix(in oklab, ${sys.tone} 40%, transparent)`,
            }}
          >
            {sys.index}
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] font-semibold tracking-tight">{sys.name}</span>
              <span
                className="rounded-full px-2 py-0.5 text-[9px] font-medium tracking-[0.14em] uppercase"
                style={{
                  background: `color-mix(in oklab, ${sys.tone} 14%, transparent)`,
                  color: sys.tone,
                }}
              >
                {sys.badge}
              </span>
            </span>
            <span className="text-muted-foreground mt-0.5 block font-mono text-[11px] tracking-wide">
              {sys.subtitle}
            </span>
          </span>

          <span className="mt-1 hidden sm:block">
            <Gauge value={sys.gauge} tone={sys.tone} />
          </span>

          <span
            className={cn(
              "text-muted-foreground mt-1 shrink-0 transition-transform",
              open && "rotate-180",
            )}
            aria-hidden
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </button>

        <div className="grid grid-cols-2 gap-px px-5 pb-4 sm:grid-cols-4">
          {sys.metrics.map((m) => (
            <div key={m.label} className="py-1">
              <div className="text-lg font-semibold tracking-tight tabular-nums">{m.value}</div>
              <div className="text-muted-foreground text-[10px] tracking-wide uppercase">
                {m.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      {open && (
        <div className="border-border bg-surface/40 border-t px-5 py-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-[12px] leading-relaxed">
                <span className="text-muted-foreground">What it is — </span>
                {sys.whatItIs}
              </p>
              <p className="mt-2 text-[12px] leading-relaxed">
                <span className="text-muted-foreground">Its work — </span>
                {sys.itsWork}
              </p>
              <div className="mt-3 sm:hidden">
                <span className="text-muted-foreground text-[9px] tracking-[0.2em] uppercase">
                  {sys.gaugeLabel}
                </span>
                <div className="mt-1">
                  <Gauge value={sys.gauge} tone={sys.tone} />
                </div>
              </div>
            </div>

            <div>
              <div className="text-muted-foreground text-[9px] tracking-[0.24em] uppercase">
                {sys.feedLabel}
              </div>
              <ul className="mt-2 space-y-1.5">
                {sys.feed.map((f, i) => (
                  <li
                    key={`${f.title}-${i}`}
                    className="border-border bg-surface flex items-center gap-2.5 rounded-lg border px-2.5 py-2"
                  >
                    <span
                      className="size-1.5 shrink-0 rounded-full"
                      style={{ background: f.tagTone ?? sys.tone }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[11px]">{f.title}</span>
                      <span className="text-muted-foreground block truncate text-[10px]">
                        {f.meta}
                      </span>
                    </span>
                    {f.tag && (
                      <span
                        className="shrink-0 rounded-full px-2 py-0.5 text-[9px] font-medium tracking-wide uppercase"
                        style={{
                          background: `color-mix(in oklab, ${f.tagTone ?? sys.tone} 16%, transparent)`,
                          color: f.tagTone ?? sys.tone,
                        }}
                      >
                        {f.tag}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export function IntelligenceDashboard({ node }: { node: GraphNode }) {
  const readout = useMemo(() => intelligenceFor(node), [node]);

  const summary = [
    { label: "Memories stored", value: readout.summary.totalMemories },
    { label: "Last write", value: readout.summary.freshness },
    { label: "Context coverage", value: readout.summary.coverage },
    { label: "Autonomy", value: readout.summary.autonomy },
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl px-5 py-6">
        <div className="animate-rise">
          <span className="text-primary text-[11px] tracking-[0.28em] uppercase">
            Intelligence layer
          </span>
          <h2 className="mt-1 text-xl font-semibold tracking-tight text-balance">
            The five memory systems behind {node.label}
          </h2>
          <p className="text-muted-foreground mt-1.5 max-w-2xl text-[13px] leading-relaxed">
            Every {kindLabel[node.kind].toLowerCase()} Nykst analyzes is backed by five continuously
            updated memories. Together they let the model reason about your code like a senior
            engineer who has never forgotten a thing.
          </p>
        </div>

        <div
          className="border-border bg-card/60 animate-rise mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border sm:grid-cols-4"
          style={{ animationDelay: "40ms" }}
        >
          {summary.map((s) => (
            <div key={s.label} className="bg-surface/40 px-4 py-3.5">
              <div className="text-primary text-lg font-semibold tracking-tight tabular-nums">
                {s.value}
              </div>
              <div className="text-muted-foreground text-[10px] tracking-wide uppercase">
                {s.label}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 space-y-3">
          {readout.systems.map((sys) => (
            <MemoryCard key={sys.id} sys={sys} />
          ))}
        </div>

        <p className="text-muted-foreground mt-6 text-center text-[11px]">
          Memories are derived read-only from your connected repositories. Nykst never writes to
          your code.
        </p>
      </div>
    </div>
  );
}
