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
  Network,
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

  if (error) return <main className="mx-auto max-w-2xl px-5 py-20 text-sm text-rose-400">{error}</main>;
  if (!detail) return <main className="text-muted-foreground mx-auto flex max-w-2xl items-center gap-2 px-5 py-20 text-sm"><LoaderCircle className="size-4 animate-spin" /> Opening issue artifact…</main>;

  const causal = detail.causal;
  const verified = Boolean(causal?.verified);
  const backTo = `/team/${encodeURIComponent(refInfo.workspaceId)}?tab=issues`;
  return (
    <main className="mx-auto max-w-6xl px-5 py-12 sm:px-6">
      <header className="space-y-2">
        <Link to={backTo} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"><ArrowLeft className="size-3.5" /> Back to Issues</Link>
        <p className="text-primary font-mono text-[10px] tracking-normal">Napier issue artifact · {detail.provenance?.sourceKind ?? (detail.issue.isPullRequest ? "github_pull_request" : "github_issue")}</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{detail.issue.title}</h1>
        <p className="text-muted-foreground text-xs">{detail.issue.repositoryFullName} #{detail.issue.number} · {detail.issue.state} · {detail.issue.author} · {detail.issue.updatedAt ? new Date(detail.issue.updatedAt).toLocaleString() : ""}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          <span className={verified ? "rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-400" : "rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300"}>{verified ? "Verified trace" : "Unverified"}</span>
          <a href={detail.issue.url} target="_blank" rel="noreferrer" className="text-primary text-xs font-medium underline underline-offset-4">Open on GitHub ↗</a>
        </div>
      </header>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-6">
          <Section icon={FileText} title="1. Where it sits in the project" blurb="Repo, paths, architectural area — from the stored graph.">
            <p className="text-xs"><span className="text-muted-foreground">Repo:</span> {causal?.where.repositoryFullName ?? detail.issue.repositoryFullName}</p>
            <p className="text-xs"><span className="text-muted-foreground">Primary path:</span> <span className="font-mono">{causal?.where.primaryPath ?? detail.touchedPaths[0] ?? "—"}</span></p>
            {(causal?.where.paths ?? detail.touchedPaths).slice(0, 12).map((p) => <p key={p} className="font-mono text-[11px]">{p}</p>)}
            {(causal?.where.areas ?? detail.areas).length > 0 && <p className="text-muted-foreground text-[11px]">Areas: {(causal?.where.areas ?? detail.areas).map((a) => a.area).join(", ")}</p>}
            {(causal?.where.services ?? detail.dependencies.services).length > 0 && <p className="text-muted-foreground text-[11px]">Services: {(causal?.where.services ?? detail.dependencies.services).join(", ")}</p>}
          </Section>

          <Section icon={Activity} title="2. What happened" blurb="Real issue/PR identity and timestamps.">
            <dl className="grid gap-x-4 gap-y-1.5 text-[11px] sm:grid-cols-[140px_1fr]">
              {[
                ["Issue/PR", `#${detail.issue.number}`],
                ["State", detail.issue.state],
                ["Author", detail.issue.author],
                ["Created", detail.issue.createdAt ? new Date(detail.issue.createdAt).toLocaleString() : "—"],
                ["Updated", detail.issue.updatedAt ? new Date(detail.issue.updatedAt).toLocaleString() : "—"],
                ["Linked commits", (causal?.whatHappened.linkedCommitShas ?? detail.linkedCommits.map((c) => c.sha)).join(", ") || "—"],
                ["Linked PRs", (causal?.whatHappened.linkedPullNumbers ?? detail.linkedPulls.map((p) => `#${p.number}`)).join(", ") || "—"],
                ["CI runs", (causal?.whatHappened.ciRunIds ?? []).join(", ") || "—"],
              ].map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground font-medium">{k}</dt><dd className="break-all">{v}</dd></div>)}
            </dl>
            {detail.issue.body && <p className="text-muted-foreground mt-2 text-[11px] leading-relaxed whitespace-pre-wrap">{detail.issue.body.slice(0, 1200)}</p>}
          </Section>

          <Section icon={ShieldCheck} title="3. Why it broke" blurb="Causal chain backed by evidence; no fabricated proof.">
            <p className="text-xs leading-relaxed">{causal?.why ?? (verified ? "Linked trace evidence attached." : "Unverified — no linked commit/CI trace yet.")}</p>
            {!verified && <p className="text-muted-foreground mt-1 text-[11px]">No linked commit, diff, or CI trace was found. Napier will not invent a cause.</p>}
            {detail.linkedCommits.slice(0, 5).map((c) => <p key={c.sha} className="font-mono text-[11px]">{c.sha} · {c.message}</p>)}
            {detail.linkedPulls.slice(0, 5).map((p) => <p key={p.number} className="font-mono text-[11px]">PR #{p.number} · {p.title} ({p.state})</p>)}
          </Section>

          <Section icon={Network} title="4. What depends on it (blast radius)" blurb="Direct/transitive dependents and cross-repo edges from the graph.">
            <p className="text-xs">Level {detail.impact.level} · {detail.impact.runtimeDependents} runtime dependent(s) · confidence {causal?.blastRadius.confidence ?? (verified ? "Probable" : "Unresolved")}</p>
            <p className="text-muted-foreground text-[11px]">{detail.impact.verdict}</p>
            {detail.dependencies.direct.slice(0, 12).map((d) => <p key={`${d.path}:${d.line}`} className="font-mono text-[11px]">{d.path}:{d.line} <span className="text-muted-foreground">({d.role})</span></p>)}
            {detail.organizationImpact.repositories.length > 0 && (
              <div className="mt-2 space-y-1">
                <p className="text-[11px] font-medium">Cross-repo importers</p>
                {detail.organizationImpact.repositories.map((r) => <p key={r.repository} className="text-[11px]"><span className="font-mono">{r.repository}</span> · {r.importers.length} importer(s) {r.sharedServices.length ? `· ${r.sharedServices.join(", ")}` : ""}</p>)}
              </div>
            )}
          </Section>

          <Section icon={GitBranch} title="5. Visual connection map" blurb="Focused structural map (upstream touched code → downstream dependents).">
            <div className="rounded-lg border bg-background/50 p-3 font-mono text-[11px] leading-relaxed">
              <p className="text-muted-foreground">Upstream / touched</p>
              {(detail.touchedPaths.slice(0, 6).length ? detail.touchedPaths.slice(0, 6) : ["(no traced path)"]).map((p) => <p key={p}>  {p}</p>)}
              <p className="text-primary my-1">↓ impacts</p>
              {(detail.dependencies.direct.slice(0, 8).length ? detail.dependencies.direct.slice(0, 8) : [{ path: "(no dependents found)", role: "", line: 0 }]).map((d, i) => <p key={i}>  {d.path}{d.line ? `:${d.line}` : ""} {d.role ? `(${d.role})` : ""}</p>)}
              {detail.organizationImpact.totalImporters > 0 && <p className="text-amber-300 mt-1">+ {detail.organizationImpact.totalImporters} cross-repo importer(s)</p>}
            </div>
          </Section>

          <Section icon={Brain} title="6. How to stop it happening again" blurb="Deterministic guardrail derived from the graph evidence.">
            <p className="text-xs leading-relaxed">{causal?.guardrail.rule ?? "Run pre-write blast radius before changing the affected code and review its dependents."}</p>
            <p className="text-muted-foreground mt-1 text-[11px]">Source: {causal?.guardrail.source ?? "deterministic-graph"} · no LLM-generated explanation.</p>
          </Section>
        </div>

        <div className="space-y-6">
          <Section icon={FileText} title="Provenance" blurb="Identity and scoping for this record.">
            <dl className="grid gap-x-4 gap-y-1.5 text-[11px] sm:grid-cols-[130px_1fr]">
              {[
                ["Tenant/workspace", refInfo.workspaceId],
                ["Repository", refInfo.repo],
                ["Source kind", detail.provenance?.sourceKind ?? (detail.issue.isPullRequest ? "github_pull_request" : "github_issue")],
                ["External ID", detail.provenance?.externalId ?? refInfo.number],
                ["Artifact", id],
              ].map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground font-medium">{k}</dt><dd className="break-all">{v}</dd></div>)}
            </dl>
          </Section>
          <Section icon={GitBranch} title="Tests / entrypoints" blurb="Recorded graph context.">
            <p className="text-[11px]"><span className="text-muted-foreground">Tests:</span> {detail.dependencies.tests.length ? detail.dependencies.tests.join(", ") : "—"}</p>
            <p className="text-[11px] mt-1"><span className="text-muted-foreground">Entrypoints:</span> {detail.dependencies.entrypoints.length ? detail.dependencies.entrypoints.join(", ") : "—"}</p>
            <p className="text-[11px] mt-1"><span className="text-muted-foreground">Micro-deps:</span> {detail.dependencies.micro.slice(0,8).map((m)=>m.path).join(", ") || "—"}</p>
          </Section>
        </div>
      </div>
    </main>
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
