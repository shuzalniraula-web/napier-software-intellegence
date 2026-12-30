import { ShieldCheck } from "lucide-react";

/**
 * CalmInlineSummary — the single-repo /graph issue click-detail, simplified.
 *
 * It shows only the three answers a user came for (what happened / why /
 * connections) plus one guardrail and the GitHub link. The deep graph cards
 * stay in the parent behind a "Technical details" disclosure. Every sentence
 * is either real issue/evidence text or an explicit Unverified state — this
 * component never invents a cause.
 */
export type CalmInlineSummaryProps = {
  title: string;
  evidence?: string;
  body?: string;
  url?: string;
  files?: string[];
  directCount?: number;
  runtimeDependents?: number;
  crossCount?: number;
  why?: string;
  guardrail?: string;
};

const TRACE_RE = /commit|pull request|#\d+|\bci\b|trace|[0-9a-f]{7,}/i;

export function CalmInlineSummary(props: CalmInlineSummaryProps) {
  const why =
    props.why ??
    (props.evidence && TRACE_RE.test(props.evidence) ? props.evidence : null);
  const what = (props.body && props.body.trim()) || props.evidence || props.title;
  const files = (props.files ?? [])
    .map((f) => f.replace(/^\.\//, ""))
    .filter(Boolean)
    .slice(0, 4);
  const connected = props.directCount ?? props.runtimeDependents ?? 0;

  return (
    <div className="space-y-4">
      <section>
        <p className="text-muted-foreground mb-1.5 text-[11px] font-medium">What happened</p>
        <div className="rounded-2xl border border-border/80 bg-surface/60 px-5 py-4">
          <p className="whitespace-pre-wrap text-[14px] leading-[1.65]">{what}</p>
        </div>
      </section>

      <section>
        <p className="text-muted-foreground mb-1.5 text-[11px] font-medium">Why it broke</p>
        <div className="rounded-2xl border border-border/80 bg-surface/60 px-5 py-4">
          <p className="text-[14px] leading-[1.65]">
            {why ?? "Unverified — no linked commit or CI trace yet."}
          </p>
        </div>
      </section>

      <section>
        <p className="text-muted-foreground mb-1.5 text-[11px] font-medium">Connections</p>
        <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80 bg-surface/60">
          <div className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <span className="text-muted-foreground shrink-0 text-[12px]">Files</span>
            <span className="flex flex-wrap gap-1.5 sm:justify-end">
              {files.length ? (
                files.map((f, i) => (
                  <code
                    key={`${f}-${i}`}
                    className="rounded-md border border-border/70 bg-background/50 px-2 py-0.5 font-mono text-[10px]"
                  >
                    {f}
                  </code>
                ))
              ) : (
                <span className="text-muted-foreground/60 text-[11px]">—</span>
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <span className="text-muted-foreground text-[12px]">Dependents</span>
            <span className="text-[12px] font-medium">
              {connected} direct
              {props.crossCount ? ` · ${props.crossCount} cross-repo` : ""}
            </span>
          </div>
        </div>
      </section>

      <div className="flex items-start gap-3 rounded-2xl border border-primary/20 bg-primary/[0.06] px-5 py-4">
        <ShieldCheck className="text-primary mt-0.5 size-4 shrink-0" />
        <p className="text-[12.5px] leading-[1.7]">
          {props.guardrail ??
            "Run a pre-write blast-radius check before changing this code, and review its dependents."}
        </p>
      </div>

      {props.url ? (
        <a
          href={props.url}
          target="_blank"
          rel="noreferrer"
          className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[12.5px] font-semibold transition-opacity hover:opacity-90"
        >
          View on GitHub ↗
        </a>
      ) : null}
    </div>
  );
}
