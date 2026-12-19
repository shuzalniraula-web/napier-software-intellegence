import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { derivedStatusLabel, type ConsequenceMemoryRecord } from "@/lib/consequence-records";

/**
 * One incident, one page — dead simple. Status and summary up top, then
 * plain sections separated by hairlines. Every value is real evidence;
 * fields that cannot yet be derived show their explicit status instead
 * of invented text.
 */

const STATUS_TONE: Record<string, string> = {
  solved: "text-emerald-500",
  open: "text-rose-400",
  regressed: "text-amber-400",
  mitigated: "text-sky-400",
};

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="py-4 first:pt-0 last:pb-0">
      <p className="text-muted-foreground text-xs">{label}</p>
      <div className="mt-1.5 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

function Missing({ label }: { label: string }) {
  return <p className="text-muted-foreground">{label}.</p>;
}

export function ConsequenceRecordDetailPage({
  workspaceId,
  recordId,
}: {
  workspaceId: string;
  recordId: string;
}) {
  const [record, setRecord] = useState<ConsequenceMemoryRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/consequence-records?id=${encodeURIComponent(recordId)}`,
      { signal: AbortSignal.timeout(30_000) },
    )
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as {
          records?: ConsequenceMemoryRecord[];
          note?: string;
          error?: string;
        } | null;
        if (!response.ok) throw new Error(data?.error ?? "Could not load this incident.");
        return data;
      })
      .then((data) => {
        if (!active) return;
        const found = data?.records?.[0] ?? null;
        if (!found) setError(data?.note ?? "Incident not found.");
        else setRecord(found);
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "Could not load this incident.");
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [workspaceId, recordId]);

  if (loading)
    return (
      <div className="text-muted-foreground mx-auto flex max-w-2xl items-center gap-2 py-10 text-xs">
        <LoaderCircle className="size-4 animate-spin" /> Opening this incident…
      </div>
    );

  if (error || !record)
    return (
      <div className="mx-auto max-w-2xl space-y-3 py-8">
        <button
          type="button"
          onClick={() => window.history.back()}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
        >
          <ArrowLeft className="size-3.5" /> All incidents
        </button>
        <p role="alert" className="text-sm text-rose-300">
          {error || "Incident not found."}
        </p>
      </div>
    );

  const title = record.previous_error?.summary ?? `${record.repository} error`;
  const depLine = (item: ConsequenceMemoryRecord["dependencies"]["upstream"][number]) => (
    <span key={item.id} className="block">
      <span className="text-muted-foreground">{item.type}</span> · {item.label}
      {item.repo_id ? <span className="text-muted-foreground"> · {item.repo_id}</span> : null}
    </span>
  );

  return (
    <div className="mx-auto max-w-2xl py-2">
      <button
        type="button"
        onClick={() => window.history.back()}
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
      >
        <ArrowLeft className="size-3.5" /> All incidents
      </button>

      <p className={cn("mt-5 text-xs font-semibold tracking-normal uppercase", STATUS_TONE[record.resolution_status])}>
        {record.resolution_status}
        {record.resolution_status === "solved" ? " · resolved" : ""}
      </p>
      <h1 className="mt-1.5 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-muted-foreground mt-2 text-xs">
        {record.repository} · {record.severity} · impact {record.impact_count}
        {record.resolution_status === "solved" && record.resolved_at
          ? ` · solved ${record.resolved_at.slice(0, 10)}`
          : ""}
        {record.recurrence_count > 1 ? ` · fired ×${record.recurrence_count}` : ""}
      </p>
      <p className="text-muted-foreground text-[11px]">
        First seen {record.first_seen_at.slice(0, 10)} · last {record.last_seen_at.slice(0, 10)}
        {record.impact_engine ? ` · impact by ${record.impact_engine}` : ""}
      </p>

      <div className="divide-border/60 mt-2 divide-y">
        <Section label="Previous error">
          {record.previous_error ? (
            <>
              <p>{record.previous_error.summary}</p>
              <p className="text-muted-foreground mt-1 font-mono text-[11px]">
                {record.previous_error.event_type}
                {record.previous_error.conclusion ? ` · ${record.previous_error.conclusion}` : ""}
                {record.previous_error.commit_sha ? ` · ${record.previous_error.commit_sha}` : ""}
                {record.previous_error.branch ? ` · ${record.previous_error.branch}` : ""} ·{" "}
                {record.previous_error.at.slice(0, 19).replace("T", " ")}
              </p>
              {record.previous_error.run_url && (
                <a
                  href={record.previous_error.run_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary mt-1 inline-flex items-center gap-1 text-xs hover:underline"
                >
                  View the GitHub run <ArrowUpRight className="size-3" />
                </a>
              )}
            </>
          ) : (
            <Missing label="Unavailable" />
          )}
        </Section>

        <Section label="Why it came">
          {record.why_it_came ?? <Missing label={derivedStatusLabel(record.why_it_came_status)} />}
        </Section>

        <Section label="Root cause">
          {record.root_cause ? (
            <>
              <p>{record.root_cause.summary}</p>
              <p className="text-muted-foreground mt-1 font-mono text-[11px]">
                {record.root_cause.path ?? "path unavailable"}
                {record.root_cause.line ? `:${record.root_cause.line}` : ""}
                {record.root_cause.condition ? ` · ${record.root_cause.condition}` : ""}
              </p>
            </>
          ) : (
            <Missing label={derivedStatusLabel(record.root_cause_status)} />
          )}
        </Section>

        <Section label="Dependencies">
          <p>
            <span className="text-muted-foreground">Upstream — </span>
            {record.dependencies.upstream.length ? record.dependencies.upstream.map(depLine) : "none proven"}
          </p>
          <p className="mt-2">
            <span className="text-muted-foreground">Downstream — </span>
            {record.dependencies.downstream.length
              ? record.dependencies.downstream.map(depLine)
              : "none proven"}
          </p>
        </Section>

        <Section label={`Affected items (${record.affected_items.length})`}>
          {record.affected_items.length ? (
            <ul className="space-y-1">
              {record.affected_items.slice(0, 30).map((item) => (
                <li key={item.id}>
                  <span className="text-muted-foreground">{item.type}</span> · {item.label}
                  {item.repo_id ? <span className="text-muted-foreground"> · {item.repo_id}</span> : null}
                </li>
              ))}
              {record.affected_items.length > 30 && (
                <li className="text-muted-foreground">…and {record.affected_items.length - 30} more</li>
              )}
            </ul>
          ) : (
            <Missing label="Unavailable" />
          )}
        </Section>

        <Section label="How it was solved">
          {record.how_it_was_solved ? (
            <>
              <p>{record.how_it_was_solved.summary}</p>
              {record.how_it_was_solved.changed_files.length > 0 && (
                <p className="text-muted-foreground mt-1 font-mono text-[11px]">
                  {record.how_it_was_solved.changed_files.slice(0, 15).join(", ")}
                </p>
              )}
              <p className="mt-1 text-xs">
                {record.fix_commit_sha && (
                  <a
                    href={`https://github.com/${record.repository}/commit/${record.fix_commit_sha}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary hover:underline"
                  >
                    Fix commit {record.fix_commit_sha.slice(0, 7)}
                  </a>
                )}
                {record.how_it_was_solved.fix_pr_url && (
                  <>
                    {" · "}
                    <a
                      href={record.how_it_was_solved.fix_pr_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary hover:underline"
                    >
                      PR #{record.how_it_was_solved.fix_pr_number}
                    </a>
                  </>
                )}
              </p>
            </>
          ) : record.is_solved ? (
            <Missing label={derivedStatusLabel(record.how_it_was_solved_status)} />
          ) : (
            <p className="text-muted-foreground">
              Not solved yet. This fills in from the real fixing commit when a later run passes.
            </p>
          )}
        </Section>

        <Section label="Logic behind the fix">
          {record.logic_behind_fix ?? <Missing label={derivedStatusLabel(record.logic_behind_fix_status)} />}
        </Section>

        {record.evidence_refs.filter((url) => url.startsWith("http")).length > 0 && (
          <Section label="Evidence">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {record.evidence_refs
                .filter((url) => url.startsWith("http"))
                .slice(0, 10)
                .map((url) => (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary inline-flex items-center gap-1 text-xs hover:underline"
                  >
                    <span className="max-w-56 truncate">{url.replace("https://github.com/", "")}</span>
                    <ArrowUpRight className="size-3" />
                  </a>
                ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
