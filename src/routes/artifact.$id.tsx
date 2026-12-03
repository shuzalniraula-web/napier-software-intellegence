import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Activity, Brain, GitBranch, Link2, LoaderCircle, ShieldCheck } from "lucide-react";

/**
 * A Nykst artifact: the small card an agent returns is a link here. One click
 * shows everything behind that answer — impact, consequence, tests, outcomes,
 * cross-repo context and the honest boundaries.
 */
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

function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
}

function ArtifactPage() {
  const { id } = Route.useParams();
  const [data, setData] = useState<{ artifact: Artifact; createdAt: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch(`/api/artifact/${encodeURIComponent(id)}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Artifact not found.");
        return body;
      })
      .then((body) => {
        if (alive) setData(body);
      })
      .catch((cause) => {
        if (alive) setError(cause instanceof Error ? cause.message : "Artifact not found.");
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (error)
    return (
      <main className="mx-auto max-w-2xl px-5 py-20 text-sm text-rose-400">{error}</main>
    );
  if (!data)
    return (
      <main className="text-muted-foreground mx-auto flex max-w-2xl items-center gap-2 px-5 py-20 text-sm">
        <LoaderCircle className="size-4 animate-spin" /> Opening the Nykst artifact…
      </main>
    );

  const { artifact, createdAt } = data;
  const payload = artifact.payload ?? {};
  const title = artifact.title || artifact.tool;
  const verdict = typeof payload.verdict === "string" ? payload.verdict : null;
  const reasons = rows(payload.reasons as unknown);
  const breaks = rows(payload.breaks as unknown);
  const impact = (payload.impact ?? {}) as Record<string, unknown>;
  const verification = (payload.verification ?? {}) as Record<string, unknown>;
  const consequence = (payload.consequence ?? {}) as Record<string, unknown>;
  const crossRepo = (payload.crossRepo ?? {}) as Record<string, unknown>;
  const tests = rows(verification.tests as unknown);
  const entrypoints = rows(impact.entrypoints as unknown);
  const limits = rows(payload.limitations as unknown);

  return (
    <main className="mx-auto max-w-3xl px-5 py-14 sm:px-6">
      <header className="space-y-2">
        <p className="text-primary font-mono text-[10px] tracking-[0.28em] uppercase">
          Nykst artifact · {artifact.tool}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        <p className="text-muted-foreground text-xs">
          {artifact.repository}
          {artifact.path ? ` · ${artifact.path}` : ""} · {new Date(createdAt).toLocaleString()}
        </p>
        {verdict && (
          <p
            className={
              verdict === "block"
                ? "mt-3 inline-block rounded-full bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-400"
                : verdict === "warn"
                  ? "mt-3 inline-block rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300"
                  : "mt-3 inline-block rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-400"
            }
          >
            {verdict}
          </p>
        )}
      </header>

      <div className="mt-8 space-y-6">
        {reasons.length > 0 && (
          <Section icon={ShieldCheck} title="Why" blurb="The evidence behind this verdict.">
            {reasons.map((reason, i) => (
              <p key={i} className="text-xs leading-relaxed">
                {String(Object.values(reason)[0] ?? reason)}
              </p>
            ))}
          </Section>
        )}

        {breaks.length > 0 && (
          <Section icon={GitBranch} title="What breaks" blurb="Files and exact import lines.">
            {breaks.map((item, i) => (
              <p key={i} className="font-mono text-[11px]">
                {String(item.path)}:{String(item.line)} · {String(item.message ?? item.note ?? "")}
              </p>
            ))}
          </Section>
        )}

        <Section icon={Activity} title="Impact" blurb="The real graph, not a guess.">
          <p className="text-xs">
            Level {String(impact.level ?? "—")} · {String(impact.runtimeDependents ?? 0)} runtime
            dependents · {String(impact.typeOnlyDependents ?? 0)} type-only dependents
          </p>
          {entrypoints.length > 0 && (
            <p className="text-muted-foreground text-[11px]">
              Entry points: {entrypoints.map((e) => String(e.path)).join(", ")}
            </p>
          )}
          {tests.length > 0 && (
            <p className="text-muted-foreground text-[11px]">
              Run these before merging: {tests.map((t) => String(t)).join(", ")}
            </p>
          )}
        </Section>

        {consequence.headline ? (
          <Section
            icon={Brain}
            title="Consequence memory"
            blurb="What your company already paid for on this path."
          >
            <p className="text-xs">{String(consequence.headline)}</p>
            {consequence.lesson ? (
              <p className="text-muted-foreground mt-1 text-[11px]">
                {String((consequence.lesson as Record<string, unknown>).lesson ?? "")}
              </p>
            ) : null}
          </Section>
        ) : null}

        {rows(crossRepo.importers as unknown).length > 0 && (
          <Section icon={Link2} title="Other repositories" blurb="The team context behind this call.">
            {rows(crossRepo.importers as unknown).map((item, i) => (
              <p key={i} className="font-mono text-[11px]">
                {String(item.repository)}: {String(item.path)}
              </p>
            ))}
          </Section>
        )}

        <section className="border-border bg-surface/50 space-y-2 rounded-xl border border-dashed p-4">
          <h2 className="text-sm font-semibold">What this can't tell you</h2>
          {limits.length ? (
            limits.map((limit, i) => (
              <p key={i} className="text-muted-foreground text-[11px] leading-relaxed">
                {String(limit)}
              </p>
            ))
          ) : (
            <p className="text-muted-foreground text-[11px]">
              Nykst did not run tests, build or deploy. CI is authoritative.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}

function Section({
  icon: Icon,
  title,
  blurb,
  children,
}: {
  icon: typeof Activity;
  title: string;
  blurb: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border bg-card/50 space-y-2 rounded-xl border p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="size-4" /> {title}
      </h2>
      <p className="text-muted-foreground text-[11px]">{blurb}</p>
      <div className="space-y-2">{children}</div>
    </section>
  );
}