import { ArrowLeft } from "lucide-react";

/**
 * SingleIssuePaper — the single-repo /graph issue click-detail.
 *
 * Visual target: the calm, light "issue document" design (title → file ·
 * severity → What broke / Why it broke / Root cause → grouped Dependencies
 * card → Failure pattern → code). It is a self-contained light surface so it
 * stays readable inside the dark graph panel.
 *
 * Honesty rule: every sentence is real issue/evidence/graph data or an
 * explicit Unverified / not-recorded state. Sample narrative from design
 * mockups is NEVER copied in.
 */

type AnyRecord = Record<string, any>;

const TRACE_RE = /commit|pull request|#\d+|\bci\b|trace|[0-9a-f]{7,}/i;

function basename(p: string): string {
  const clean = String(p).replace(/\\/g, "/").replace(/^\.\//, "");
  const parts = clean.split("/");
  return parts[parts.length - 1] || clean;
}

function Chip({ children, mono = true }: { children: React.ReactNode; mono?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-[11px] text-neutral-700 ${
        mono ? "font-mono" : ""
      }`}
    >
      {children}
    </span>
  );
}

function Row({
  label,
  count,
  children,
}: {
  label: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <span className="shrink-0 text-[14px] text-neutral-500">
        {label}
        {typeof count === "number" ? ` · ${count}` : ""}
      </span>
      <div className="flex flex-wrap gap-1.5 sm:justify-end">{children}</div>
    </div>
  );
}

function Narrative({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <p className="mb-2 text-[13px] font-medium text-neutral-500">{label}</p>
      <div className="rounded-2xl border border-neutral-200 bg-white px-6 py-5">
        <div className="text-[15px] leading-[1.65] text-neutral-900">{children}</div>
      </div>
    </section>
  );
}

export function SingleIssuePaper({
  view,
  detail,
  onBack,
}: {
  view: AnyRecord;
  detail?: AnyRecord | null;
  onBack: () => void;
}) {
  const issue = detail?.issue ?? null;
  const title: string = issue?.title ?? view?.title ?? "Issue";
  const number: string = issue?.number ?? view?.number ?? "";
  const url: string = issue?.url ?? view?.url ?? "";
  const severity: string = detail?.impact?.level ?? view?.severity ?? "Moderate";

  const touched: string[] =
    Array.isArray(detail?.touchedPaths) && detail.touchedPaths.length
      ? detail.touchedPaths
      : Array.isArray(view?.files)
        ? view.files
        : [];
  const files = touched.map((p) => String(p).replace(/^\.\//, ""));

  const directCount: number = detail?.dependencies?.directCount ?? detail?.impact?.runtimeDependents ?? 0;
  const crossCount: number = detail?.organizationImpact?.totalImporters ?? 0;

  const commits: AnyRecord[] = Array.isArray(detail?.linkedCommits) ? detail.linkedCommits : [];
  const pulls: AnyRecord[] = Array.isArray(detail?.linkedPulls) ? detail.linkedPulls : [];
  const verified: boolean = Boolean(detail?.causal?.verified) || commits.length > 0 || pulls.length > 0;

  const body: string = (issue?.body ?? "").trim();
  const evidence: string = typeof view?.evidence === "string" ? view.evidence : "";
  const whatBroke =
    body.split(/\n\s*\n/)[0]?.slice(0, 280) ||
    detail?.impact?.verdict ||
    evidence ||
    title;
  const why: string =
    detail?.causal?.why ??
    (evidence && TRACE_RE.test(evidence) ? evidence : "Unverified — no linked commit or CI trace yet.");

  const severityTone =
    severity === "Critical"
      ? "text-rose-400"
      : severity === "High"
        ? "text-amber-300"
        : "text-muted-foreground";

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <button
        type="button"
        onClick={onBack}
        className="mb-6 inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:opacity-80"
      >
        <ArrowLeft className="size-4" /> Back
      </button>

      <header className="mb-6">
        <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Issue</p>
        <h1 className="mt-2 text-[24px] font-semibold leading-tight tracking-tight text-foreground sm:text-[30px]">
          {title}
        </h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
          {number ? <span className="font-mono">#{number}</span> : null}
          <span className={severityTone}>{severity}</span>
          {files[0] ? <span className="truncate font-mono">{files[0]}</span> : <span>Repository</span>}
        </p>
      </header>

      <div className="space-y-4">
        <section className="rounded-2xl border border-border bg-surface/60 px-5 py-4">
          <p className="text-[12px] font-medium text-muted-foreground">What happened</p>
          <p className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-foreground">{whatBroke}</p>
        </section>

        <section className="rounded-2xl border border-border bg-surface/60 px-5 py-4">
          <p className="text-[12px] font-medium text-muted-foreground">Why</p>
          <p className="mt-2 text-[14px] leading-relaxed text-foreground">{why}</p>
          {verified && (commits.length > 0 || pulls.length > 0) && (
            <div className="mt-3 space-y-1.5 border-t border-border/60 pt-3">
              {commits.slice(0, 2).map((c) => (
                <p key={c.sha} className="font-mono text-[12px] text-muted-foreground">
                  {c.url ? <a href={c.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{String(c.sha).slice(0, 7)}</a> : String(c.sha).slice(0, 7)}
                  <span className="text-muted-foreground/80"> — {c.message}</span>
                </p>
              ))}
              {pulls.slice(0, 2).map((p) => (
                <p key={p.number} className="font-mono text-[12px] text-muted-foreground">
                  {p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">PR #{p.number}</a> : `PR #${p.number}`}
                  <span className="text-muted-foreground/80"> — {p.title}</span>
                </p>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-surface/60 px-5 py-4">
          <p className="text-[12px] font-medium text-muted-foreground">Affected</p>
          <div className="mt-2 space-y-2 text-[13px] text-foreground">
            <p><span className="text-muted-foreground">Files:</span> {files.length ? files.slice(0, 5).map((f) => basename(f)).join(", ") : "No traced files yet"}</p>
            <p><span className="text-muted-foreground">Dependents:</span> {directCount} direct{crossCount ? `, ${crossCount} cross-repo` : ""}</p>
          </div>
        </section>

        <div className="flex flex-wrap gap-3 pt-1">
          {url ? (
            <a href={url} target="_blank" rel="noreferrer" className="border-border bg-surface hover:border-primary/40 hover:text-primary inline-flex items-center rounded-full border px-4 py-2 text-[13px] font-medium text-foreground transition-colors">
              Open on GitHub
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
