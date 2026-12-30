import { useEffect, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Brain,
  FileText,
  GitBranch,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { redactSecrets } from "@/lib/scorecard-explorer";
import { parseIssueArtifactId, type IssueArtifactRef } from "@/lib/issue-artifact";

export const Route = createFileRoute("/artifact/$id")({
  component: ArtifactPage,
});

type Artifact = {
  artifactId: string;
  tool: string;
  repository: string;
  path: string;
  title: string;
  payload: Record<string, unknown>;
};

type IssueDetail = {
  issue: {
    number: string; title: string; body: string; state: string; url: string; author: string;
    labels: string[]; createdAt: string; updatedAt: string; repositoryFullName: string;
    isPullRequest: boolean; comments: number;
  };
  provenance?: { sourceKind?: string; externalId?: string; repositoryFullName?: string; tenantId?: string };
  linkedCommits: Array<{ sha: string; message: string; date: string; url: string; files: string[] }>;
  linkedPulls: Array<{ number: string; title: string; state: string; merged: boolean; url: string; files: string[] }>;
  touchedPaths: string[];
  dependencies: { direct: Array<{ path: string; role: string; line: number }>; directCount: number; micro: Array<{ path: string; role: string; line: number }>; tests: string[]; services: string[]; entrypoints: string[] };
  impact: { level: string; runtimeDependents: number; verdict: string };
  organizationImpact: { repositories: Array<{ repository: string; importers: Array<{ path: string; role: string; line: number }>; sharedServices: string[] }>; totalImporters: number };
  areas: Array<{ area: string; files: string[] }>;
  codeLink: string;
  causal?: {
    verified: boolean;
    why: string;
    where: { repositoryFullName: string; primaryPath: string | null; paths: string[]; areas: Array<{ area: string; files: string[] }>; services: string[]; entrypoints: string[] };
    whatHappened: { title: string; issueNumber: string; state: string; createdAt: string; updatedAt: string; linkedCommitShas: string[]; linkedPullNumbers: string[]; ciRunIds: string[] };
    blastRadius: { directDependents: Array<{ path: string; role: string; line: number }>; directCount: number; transitiveHint: number; crossRepo: Array<{ repository: string; importers: Array<{ path: string; role: string; line: number }>; sharedServices: string[] }>; confidence: string };
    guardrail: { rule: string; source: string };
  };
};

function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
}
function reasonText(reason: Record<string, unknown>) {
  if (typeof reason === "string") return reason;
  for (const key of ["note", "text", "message", "reason"]) if (typeof reason[key] === "string") return String(reason[key]);
  return Object.values(reason).find((value) => typeof value === "string") ?? JSON.stringify(reason);
}
function label(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return String(object["path"] ?? object["name"] ?? object["label"] ?? JSON.stringify(object));
  }
  return String(value ?? "—");
}

function ArtifactPage() {
  const { id } = Route.useParams();
  const issueRef = parseIssueArtifactId(id);
  if (issueRef) return <IssueArtifactPage id={id} refInfo={issueRef} />;
  return <GenericArtifactPage id={id} />;
}

function IssueArtifactPage({ id, refInfo }: { id: string; refInfo: IssueArtifactRef }) {
  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch(`/api/team/workspaces/${encodeURIComponent(refInfo.workspaceId)}/issues?repo=${encodeURIComponent(refInfo.repo)}&number=${encodeURIComponent(refInfo.number)}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error((body as { error?: string } | null)?.error ?? "Artifact not found.");
        return body as IssueDetail;
      })
      .then((body) => { if (alive) setDetail(body); })
      .catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : "Artifact not found."); });
    return () => { alive = false; };
  }, [id, refInfo.workspaceId, refInfo.repo, refInfo.number]);

  if (error) return <main className="mx-auto max-w-xl px-6 py-24 text-sm text-rose-400">{error}</main>;
  if (!detail) return <main className="text-muted-foreground mx-auto flex max-w-xl items-center gap-2 px-6 py-24 text-sm"><LoaderCircle className="size-4 animate-spin" /> Opening…</main>;

  const causal = detail.causal;
  const verified = Boolean(causal?.verified);
  const backTo = `/team/${encodeURIComponent(refInfo.workspaceId)}?tab=issues`;
  const primaryPath = causal?.where.primaryPath ?? detail.touchedPaths[0] ?? null;
  const files = (causal?.where.paths ?? detail.touchedPaths).slice(0, 12);
  const domains = (causal?.where.areas ?? detail.areas).map((a) => a.area);
  const services = causal?.where.services ?? detail.dependencies.services;
  const entrypoints = causal?.where.entrypoints ?? detail.dependencies.entrypoints;
  const directCount = detail.dependencies.directCount;
  const crossCount = detail.organizationImpact.totalImporters;
  const commits = detail.linkedCommits;
  const pulls = detail.linkedPulls;
  const bodyExcerpt = detail.issue.body?.trim().split(/\n\s*\n/)[0]?.slice(0, 320) ?? "";
  const whatHappened = bodyExcerpt || detail.impact.verdict;

  const dot =
    detail.impact.level === "Critical" ? "bg-rose-400"
    : detail.impact.level === "High" ? "bg-amber-400"
    : detail.impact.level === "Moderate" ? "bg-sky-400"
    : "bg-muted-foreground/50";

  return (
    <main className="mx-auto max-w-2xl px-6 pb-24 pt-12 sm:pt-16">
      <Link to={backTo} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm transition-colors">
        <ArrowLeft className="size-4" /> Issues
      </Link>

      <header className="mb-12 mt-8">
        <h1 className="text-[34px] font-bold leading-[1.12] tracking-tight sm:text-[42px]">{detail.issue.title}</h1>
        <div className="text-muted-foreground mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
          {primaryPath && <code className="font-mono text-[12px]">{primaryPath}</code>}
          <span aria-hidden className="opacity-40">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span className={`size-1.5 rounded-full ${dot}`} />
            {detail.impact.level} impact
          </span>
          <span aria-hidden className="opacity-40">·</span>
          <span>#{detail.issue.number}</span>
        </div>
      </header>

      <div className="space-y-10">
        <Calm label="What happened">
          <p className="whitespace-pre-wrap text-[17px] leading-[1.65]">{whatHappened}</p>
        </Calm>

        <Calm label="Why it broke">
          <p className="text-[17px] leading-[1.65]">{causal?.why ?? (verified ? "Linked trace evidence attached." : "Unverified — no linked commit or CI trace yet.")}</p>
        </Calm>

        <Calm label="Root cause">
          {verified ? (
            <ul className="space-y-2">
              {commits.slice(0, 3).map((c) => (
                <li key={c.sha} className="font-mono text-[13px] leading-relaxed">
                  <a href={c.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{c.sha}</a>
                  <span className="text-muted-foreground"> — {c.message}</span>
                </li>
              ))}
              {pulls.slice(0, 3).map((p) => (
                <li key={p.number} className="font-mono text-[13px] leading-relaxed">
                  <a href={p.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">PR #{p.number}</a>
                  <span className="text-muted-foreground"> — {p.title}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-[15px] leading-[1.7]">
              No commit, pull request, or CI run is linked to this issue yet. Napier won’t invent a cause — link the trace and this section fills in.
            </p>
          )}
        </Calm>

        <section>
          <p className="text-muted-foreground mb-3 text-[13px] font-medium">Connections</p>
          <div className="divide-y divide-border/70 overflow-hidden rounded-3xl border border-border/80 bg-surface/60">
            <ConnectionRow label="Files" items={files} max={3} mono />
            <ConnectionRow label="Services" items={services} max={5} mono />
            <ConnectionRow label="Domains" items={domains} max={4} />
            <div className="flex items-center justify-between gap-6 px-6 py-4">
              <span className="text-muted-foreground text-[14px]">Dependents</span>
              <span className="text-[14px] font-medium">
                {directCount} direct{crossCount > 0 ? ` · ${crossCount} cross-repo` : ""}
              </span>
            </div>
          </div>
        </section>

        <div className="flex items-start gap-3.5 rounded-3xl border border-primary/20 bg-primary/[0.06] px-6 py-5">
          <ShieldCheck className="text-primary mt-0.5 size-5 shrink-0" />
          <p className="text-[14px] leading-[1.7]">{causal?.guardrail.rule ?? "Run a pre-write blast-radius check before changing this code, and review its dependents."}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <a
            href={detail.issue.url}
            target="_blank"
            rel="noreferrer"
            className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-semibold transition-opacity hover:opacity-90"
          >
            View on GitHub ↗
          </a>
          <Link to={backTo} className="text-muted-foreground hover:text-foreground rounded-full px-4 py-2.5 text-[13px] font-medium transition-colors">
            Back to all issues
          </Link>
        </div>

        <details className="group rounded-2xl border border-border/70 px-5 py-4">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer list-none text-[13px] font-medium transition-colors">
            Technical details &amp; provenance
          </summary>
          <div className="mt-4 space-y-4 border-t border-border/70 pt-4">
            <ProvenanceRow k="Tenant / workspace" v={refInfo.workspaceId} />
            <ProvenanceRow k="Repository" v={refInfo.repo} />
            <ProvenanceRow k="Source" v={detail.provenance?.sourceKind ?? (detail.issue.isPullRequest ? "github_pull_request" : "github_issue")} />
            <ProvenanceRow k="External ID" v={detail.provenance?.externalId ?? refInfo.number} />
            <ProvenanceRow k="Artifact" v={id} mono />
            {entrypoints.length > 0 && <ProvenanceRow k="Entrypoints" v={entrypoints.join(", ")} mono />}
            {detail.dependencies.tests.length > 0 && <ProvenanceRow k="Tests" v={detail.dependencies.tests.join(", ")} mono />}
            {detail.dependencies.micro.length > 0 && (
              <ProvenanceRow k="Micro-deps" v={detail.dependencies.micro.slice(0, 12).map((m) => m.path).join(", ")} mono />
            )}
            {commits.length > 0 && (
              <div className="space-y-1">
                <p className="text-muted-foreground text-[11px] font-semibold uppercase tracking-wide">All linked commits</p>
                {commits.map((c) => (
                  <p key={c.sha} className="font-mono text-[11px]"><a className="text-primary hover:underline" href={c.url} target="_blank" rel="noreferrer">{c.sha}</a> {c.message}</p>
                ))}
              </div>
            )}
            <p className="text-muted-foreground pt-1 text-[11px] leading-relaxed">
              Deterministic graph + GitHub evidence. No LLM-generated explanation. Missing traces are marked Unverified.
            </p>
          </div>
        </details>
      </div>
    </main>
  );
}

function Calm({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <p className="text-muted-foreground mb-2.5 text-[13px] font-medium">{label}</p>
      <div className="rounded-3xl border border-border/80 bg-surface/60 px-7 py-6">{children}</div>
    </section>
  );
}

function ConnectionRow({ label, items, max, mono }: { label: string; items: string[]; max: number; mono?: boolean }) {
  const shown = items.slice(0, max);
  const extra = items.length - shown.length;
  return (
    <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <span className="text-muted-foreground shrink-0 text-[14px]">{label}</span>
      <div className="flex flex-wrap gap-1.5 sm:justify-end">
        {shown.length ? shown.map((item, i) => (
          <span key={`${item}-${i}`} className={`rounded-lg border border-border/70 bg-background/50 px-2.5 py-1 text-[11px] ${mono ? "font-mono" : ""}`}>{item}</span>
        )) : <span className="text-muted-foreground/60 text-[12px]">—</span>}
        {extra > 0 && <span className="text-muted-foreground rounded-lg px-1.5 py-1 text-[11px]">+{extra} more</span>}
      </div>
    </div>
  );
}

function ProvenanceRow({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[150px_1fr] sm:gap-4">
      <dt className="text-muted-foreground text-[11px] font-semibold uppercase tracking-wide">{k}</dt>
      <dd className={`break-all text-[12px] ${mono ? "font-mono" : ""}`}>{v}</dd>
    </div>
  );
}


function GenericArtifactPage({ id }: { id: string }) {
  const [data, setData] = useState<{ artifact: Artifact; createdAt: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch(`/api/artifact/${encodeURIComponent(id)}`)
      .then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "Artifact not found."); return body; })
      .then((body) => { if (alive) setData(body); })
      .catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : "Artifact not found."); });
    return () => { alive = false; };
  }, [id]);

  if (error) return <main className="mx-auto max-w-2xl px-5 py-20 text-sm text-rose-400">{error}</main>;
  if (!data) return <main className="text-muted-foreground mx-auto flex max-w-2xl items-center gap-2 px-5 py-20 text-sm"><LoaderCircle className="size-4 animate-spin" /> Opening the Napier board…</main>;

  const { artifact, createdAt } = data;
  const payload = artifact.payload ?? {};
  const title = artifact.title || artifact.tool;
  const verdict = typeof payload["verdict"] === "string" ? payload["verdict"] : null;
  const reasons = rows(payload["reasons"]);
  const breaks = rows(payload["breaks"]);
  const impact = (payload["impact"] ?? {}) as Record<string, unknown>;
  const consequence = (payload["consequence"] ?? {}) as Record<string, unknown>;
  const verification = (payload["verification"] ?? {}) as Record<string, unknown>;
  const tests = rows(verification["tests"]);
  const entrypoints = rows(impact["entrypoints"]);
  const hasImpact = Boolean(impact["level"]) || Number(impact["runtimeDependents"] ?? 0) > 0 || entrypoints.length > 0 || tests.length > 0;
  const joined = payload["joined"] && typeof payload["joined"] === "object" ? (payload["joined"] as Record<string, unknown>) : null;
  const joinedPrediction = (joined?.["prediction"] ?? {}) as Record<string, unknown>;
  const joinedOutcome = (joined?.["outcome"] ?? {}) as Record<string, unknown>;
  const relatedEntries = rows(payload["relatedEntries"]);
  const evidenceRows: Array<{ label: string; value: string }> = [];
  const pushRow = (label: string, value: unknown) => { if (value === null || value === undefined || value === "") return; evidenceRows.push({ label, value: Array.isArray(value) ? value.map(String).join(", ") : String(value) }); };
  pushRow("Event", payload["event"]); pushRow("Repository", artifact.repository); pushRow("Path", artifact.path || payload["path"]); pushRow("Paths", payload["paths"]); pushRow("Verdict", payload["verdict"]); pushRow("Severity", payload["severity"]); pushRow("Score", payload["score"]); pushRow("Ref / SHA", payload["ref"]); pushRow("PR", typeof payload["prNumber"] === "number" ? `#${payload["prNumber"]}` : undefined); pushRow("Branch", payload["branch"]); pushRow("Duration", typeof payload["durationMs"] === "number" ? `${Math.round(payload["durationMs"] as number)}ms` : undefined); pushRow("Graph slice hash", payload["graphSliceHash"]); pushRow("Source", payload["source"]); pushRow("Session", artifact.artifactId);

  return (
    <main className="mx-auto max-w-6xl px-5 py-12 sm:px-6">
      <header className="space-y-2">
        <p className="text-primary font-mono text-[10px] tracking-normal">Napier artifact · {artifact.tool}</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        <p className="text-muted-foreground text-xs">{artifact.repository}{artifact.path ? ` · ${artifact.path}` : ""} · {new Date(createdAt).toLocaleString()}</p>
        {verdict && <span className={verdict === "block" ? "mt-3 inline-block rounded-full bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-400" : verdict === "warn" ? "mt-3 inline-block rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300" : "mt-3 inline-block rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-400"}>{verdict}</span>}
        {typeof payload["explorerUrl"] === "string" && <p className="mt-3"><a href={payload["explorerUrl"]} className="text-primary text-xs font-medium underline underline-offset-4">Open in Scorecard Explorer →</a></p>}
      </header>
      <div className="mt-10 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-6">
          {reasons.length > 0 && <Section icon={ShieldCheck} title="Why" blurb="The evidence behind this verdict.">{reasons.map((reason, i) => <p key={i} className="text-xs leading-relaxed">{reasonText(reason)}</p>)}</Section>}
          {breaks.length > 0 && <Section icon={GitBranch} title="What breaks" blurb="Files and exact import lines.">{breaks.map((item, i) => <p key={i} className="font-mono text-[11px]">{String(item["path"])}:{String(item["line"])} · {String(item["message"] ?? item["note"] ?? "")}</p>)}</Section>}
          {hasImpact && <Section icon={Activity} title="Impact" blurb="The real graph, not a guess."><p className="text-xs">Level {String(impact["level"] ?? "—")} · {String(impact["runtimeDependents"] ?? 0)} runtime dependents · {String(impact["typeOnlyDependents"] ?? impact["type_only_dependents"] ?? 0)} type-only dependents</p>{entrypoints.length > 0 && <p className="text-muted-foreground text-[11px]">Entry points: {entrypoints.map(label).join(", ")}</p>}{tests.length > 0 && <p className="text-muted-foreground text-[11px]">Run these before merging: {tests.map((t) => String(t)).join(", ")}</p>}</Section>}
          {consequence["headline"] ? <Section icon={Brain} title="Consequence memory" blurb="What your company already paid for on this path."><p className="text-xs">{String(consequence["headline"])}</p>{consequence["lesson"] ? <p className="text-muted-foreground mt-1 text-[11px]">{String((consequence["lesson"] as Record<string, unknown>)["lesson"] ?? "")}</p> : null}</Section> : null}
          {evidenceRows.length > 0 && <Section icon={FileText} title="Raw evidence (redacted)" blurb="Exactly what was recorded for this artifact — fields not captured stay absent, never invented."><dl className="grid gap-x-4 gap-y-1.5 text-[11px] sm:grid-cols-[130px_1fr]">{evidenceRows.map((row) => <div key={row.label} className="contents"><dt className="text-muted-foreground font-medium">{row.label}</dt><dd className="break-all">{row.value}</dd></div>)}</dl>{typeof payload["logExcerpt"] === "string" && payload["logExcerpt"] && <pre className="bg-background/60 mt-2 max-h-56 overflow-auto rounded-lg border p-3 font-mono text-[10px] leading-relaxed">{payload["logExcerpt"]}</pre>}{typeof payload["summary"] === "string" && payload["summary"] && <p className="text-muted-foreground text-[11px] leading-relaxed">{payload["summary"]}</p>}</Section>}
          {joined && <Section icon={GitBranch} title="Verdict → CI outcome" blurb="The actual joined pair behind this record."><div className="grid gap-3 text-[11px] sm:grid-cols-2"><div className="bg-background/50 rounded-lg border p-3"><p className="text-muted-foreground font-semibold tracking-wide uppercase">Prediction</p><p className="mt-1.5">Verdict: <span className="text-foreground font-medium">{String(joinedPrediction["verdict"] ?? "—")}</span></p><p>Path: {String(joinedPrediction["path"] ?? "—")}</p></div><div className="bg-background/50 rounded-lg border p-3"><p className="text-muted-foreground font-semibold tracking-wide uppercase">Outcome</p><p className="mt-1.5">Broke: <span className="text-foreground font-medium">{String(joined["broke"] ?? "—")}</span></p><p>Summary: {String((joinedOutcome["summary"] as string | undefined) ?? "—")}</p></div></div></Section>}
          {relatedEntries.length > 0 && <Section icon={ArrowRight} title="Related records" blurb="Other ledger entries for the same path.">{relatedEntries.slice(0, 10).map((entry, i) => <p key={i} className="text-[11px]">{String(entry["at"] ?? "")} · {String(entry["verdict"] ?? "—")} · broke {String(entry["broke"] ?? "—")}</p>)}</Section>}
        </div>
        <div className="space-y-6"><Section icon={ShieldCheck} title="How to use this" blurb="This page is the portable proof."><p className="text-xs leading-relaxed">This artifact is a stable link to the exact record Napier returned. Share it in PRs, incidents, or agent handoffs.</p></Section></div>
      </div>
    </main>
  );
}

function Section({ icon: Icon, title, blurb, children }: { icon: typeof ShieldCheck; title: string; blurb: string; children: React.ReactNode }) {
  return (
    <section className="bg-surface rounded-2xl border p-5">
      <div className="mb-3 flex items-start gap-3">
        <div className="bg-primary/10 text-primary mt-0.5 rounded-lg p-2"><Icon className="size-4" /></div>
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-muted-foreground text-[11px]">{blurb}</p>
        </div>
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}
