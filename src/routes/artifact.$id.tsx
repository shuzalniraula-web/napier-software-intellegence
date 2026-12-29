import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ArrowRight,
  Brain,
  GitBranch,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { NykstBoard } from "@/components/NykstBoard";

/**
 * A Napier artifact: the small card an agent returns is a link here. One click
 * shows the whole Napier board — everything Napier does on the left, the whole
 * team system on the right, and the exact evidence behind this answer.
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

function reasonText(reason: Record<string, unknown>) {
  if (typeof reason === "string") return reason;
  for (const key of ["note", "text", "message", "reason"])
    if (typeof reason[key] === "string") return String(reason[key]);
  return Object.values(reason).find((value) => typeof value === "string") ?? JSON.stringify(reason);
}

function label(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return String(
      object["path"] ?? object["name"] ?? object["label"] ?? JSON.stringify(object),
    );
  }
  return String(value ?? "—");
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
    return <main className="mx-auto max-w-2xl px-5 py-20 text-sm text-rose-400">{error}</main>;
  if (!data)
    return (
      <main className="text-muted-foreground mx-auto flex max-w-2xl items-center gap-2 px-5 py-20 text-sm">
        <LoaderCircle className="size-4 animate-spin" /> Opening the Napier board…
      </main>
    );

  const { artifact, createdAt } = data;
  const payload = artifact.payload ?? {};
  const title = artifact.title || artifact.tool;
  const verdict = typeof payload["verdict"] === "string" ? payload["verdict"] : null;
  const reasons = rows(payload["reasons"]);
  const breaks = rows(payload["breaks"]);
  const impact = (payload["impact"] ?? {}) as Record<string, unknown>;
  const consequence = (payload["consequence"] ?? {}) as Record<string, unknown>;
  const crossRepo = (payload["crossRepo"] ?? {}) as Record<string, unknown>;
  const verification = (payload["verification"] ?? {}) as Record<string, unknown>;
  const tests = rows(verification["tests"]);
  const entrypoints = rows(impact["entrypoints"]);
  const limits = rows(payload["limitations"]);

  return (
    <main className="mx-auto max-w-6xl px-5 py-12 sm:px-6">
      <header className="space-y-2">
        <p className="text-primary font-mono text-[10px] tracking-normal">
          Napier artifact · {artifact.tool}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        <p className="text-muted-foreground text-xs">
          {artifact.repository}
          {artifact.path ? ` · ${artifact.path}` : ""} · {new Date(createdAt).toLocaleString()}
        </p>
        {verdict && (
          <span
            className={
              verdict === "block"
                ? "mt-3 inline-block rounded-full bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-400"
                : verdict === "warn"
                  ? "mt-3 inline-block rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300"
                  : "mt-3 inline-block rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-400"
            }
          >
            {verdict}
          </span>
        )}
        {typeof payload["explorerUrl"] === "string" && (
          <p className="mt-3">
            <a
              href={payload["explorerUrl"]}
              className="text-primary text-xs font-medium underline underline-offset-4"
            >
              Open in Scorecard Explorer →
            </a>
          </p>
        )}
      </header>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-6">
          {reasons.length > 0 && (
            <Section icon={ShieldCheck} title="Why" blurb="The evidence behind this verdict.">
              {reasons.map((reason, i) => (
                <p key={i} className="text-xs leading-relaxed">
                  {reasonText(reason)}
                </p>
              ))}
            </Section>
          )}

          {breaks.length > 0 && (
            <Section icon={GitBranch} title="What breaks" blurb="Files and exact import lines.">
              {breaks.map((item, i) => (
                <p key={i} className="font-mono text-[11px]">
                  {String(item["path"])}:{String(item["line"])} ·{" "}
                  {String(item["message"] ?? item["note"] ?? "")}
                </p>
              ))}
            </Section>
          )}

          <Section icon={Activity} title="Impact" blurb="The real graph, not a guess.">
            <p className="text-xs">
              Level {String(impact["level"] ?? "—")} · {String(impact["runtimeDependents"] ?? 0)} runtime
              dependents ·{" "}
              {String(impact["typeOnlyDependents"] ?? impact["type_only_dependents"] ?? 0)} type-only
              dependents
            </p>
            {entrypoints.length > 0 && (
              <p className="text-muted-foreground text-[11px]">
                Entry points: {entrypoints.map(label).join(", ")}
              </p>
            )}
            {tests.length > 0 && (
              <p className="text-muted-foreground text-[11px]">
                Run these before merging: {tests.map((t) => String(t)).join(", ")}
              </p>
            )}
          </Section>

          {consequence["headline"] ? (
            <Section
              icon={Brain}
              title="Consequence memory"
              blurb="What your company already paid for on this path."
            >
              <p className="text-xs">{String(consequence["headline"])}</p>
              {consequence["lesson"] ? (
                <p className="text-muted-foreground mt-1 text-[11px]">
                  {String((consequence["lesson"] as Record<string, unknown>)["lesson"] ?? "")}
                </p>
              ) : null}
            </Section>
          ) : null}

          <section className="border-border bg-card/50 space-y-3 rounded-xl border p-5">
            <p className="text-primary font-mono text-[10px] tracking-normal">
              The floating Napier
            </p>
            <h2 className="text-sm font-semibold">Everything, evidence and team — in one board</h2>
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              This artifact was created inside your coding agent. The board below is the same one you
              get there — all three views, live.
            </p>
            <NykstBoard
              variant="agent"
              standalone
              columns
              initialPath={artifact.path}
              initialRepository={artifact.repository}
            />
          </section>
        </div>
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