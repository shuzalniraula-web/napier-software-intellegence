import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Code2,
  Database,
  FileCode2,
  GitCommit,
  GitPullRequest,
  Link2,
  Repeat,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The Impact page's exact shape, applied to one open issue.
 *
 * Same order, same cards, same wording where the evidence is the same:
 *   where it lives → root cause → when and how → dependencies and logic
 *   → the code → so it never happens again → deterministic checklist
 *
 * The one addition is "Where it lives", because an issue in data, source,
 * infrastructure or tests is fixed in a different place. That classification
 * comes from the path itself, not from a guess.
 */

export type Edge = { path: string; role: string; line: number };
export type IssueView = {
  repository: string;
  number: string;
  title: string;
  body: string;
  state: string;
  url: string;
  paths: string[];
  areas: Array<{ area: string; files: string[] }>;
  dependents: Edge[];
  micro: Edge[];
  tests: string[];
  services: string[];
  entrypoints: string[];
  cycles: string[][];
  commits: Array<{ sha: string; message: string; date: string; url: string; files: string[] }>;
  pulls: Array<{ number: string; title: string; state: string; url: string; merged: boolean }>;
  impactLevel: string;
  dependentsCount: number;
  verdict: string;
  rootCause: {
    title: string;
    lesson: string;
    kind: string;
    confidence: number;
    breakRate: number;
  } | null;
  failures: Array<{ at: string; summary: string; severity: string; eventType: string; source: string }>;
  recurrence: number;
  firstAt: string | null;
  lastAt: string | null;
  checklist: string[];
};

function shortWhen(value?: string | null) {
  if (!value) return "date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toLocaleDateString();
}

function classify(path: string) {
  const p = path.toLowerCase();
  if (/(^|\/)(migrations?|data|db|database|schema)(\/|$)/.test(p) || /\.(sql|prisma)$/.test(p))
    return { label: "DATA", icon: Database, why: "A change here affects stored state and the meaning of existing records, not just running code." };
  if (/(^|\/)(tests?|__tests__|spec)(\/|$)/.test(p) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(p))
    return { label: "TEST", icon: CheckCircle2, why: "This is a coverage path: a gap here lets a real break reach customers undetected." };
  if (/(^|\/)(infra|deploy|terraform|docker|k8s|workflows|\.github)(\/|$)/.test(p) || /\.(ya?ml|toml)$/.test(p))
    return { label: "INFRA", icon: Server, why: "This is deployment or configuration: a change here changes how the system runs, not what it computes." };
  if (/^src\//.test(p) || /\.[cm]?[jt]sx?$/.test(p))
    return { label: "SRC", icon: Code2, why: "This is runtime source: a change here is imported by other files and can break them at compile or run time." };
  return { label: "CONFIG", icon: FileCode2, why: "This is a configuration or support file: it can still change behaviour even though it is not runtime source." };
}

function PathLink({ repository, path, line }: { repository: string; path: string; line?: number }) {
  const url = `https://github.com/${repository}/blob/HEAD/${path.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="min-w-0 truncate font-mono text-[11px] hover:text-primary hover:underline"
      title={`Open ${path}${line ? `:${line}` : ""} on GitHub`}
    >
      {path}
    </a>
  );
}

function Card({ icon: Icon, title, children }: { icon: typeof ShieldCheck; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card/50 p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="size-4" /> {title}
      </h2>
      <div className="text-muted-foreground mt-3 space-y-2 text-xs leading-relaxed">{children}</div>
    </section>
  );
}

export function ImpactStyleIssue({
  view,
  hideHeader = false,
}: {
  view: IssueView;
  /** The embedding page already shows title + risk; skip the repeated header card. */
  hideHeader?: boolean;
}) {
  const primary = view.paths[0] ?? view.areas[0]?.files[0] ?? "";
  const places = [...new Set(view.paths.length ? view.paths : view.areas.flatMap((a) => a.files))];
  const levels = places.map((path) => classify(path));
  const level = levels[0]?.label ?? "UNKNOWN";
  const levelIcon = levels[0]?.icon ?? FileCode2;
  const LevelIcon = levelIcon;

  const nothingDepends =
    view.dependents.length === 0 && view.micro.length === 0;
  const quietStats =
    view.recurrence === 0 && view.dependentsCount === 0 && view.tests.length === 0;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      {!hideHeader && (
      <header className="border-border bg-background/40 rounded-2xl border p-5">
        <p className="text-muted-foreground font-mono text-[10px]">
          Issue · {view.repository} #{view.number}
        </p>
        <h1 className="mt-1 text-lg font-semibold leading-snug">{view.title}</h1>
        <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
          {primary && <PathLink repository={view.repository} path={primary} />}
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase",
              view.impactLevel === "Critical"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                : view.impactLevel === "High"
                  ? "border-orange-500/40 bg-orange-500/10 text-orange-400"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-400",
            )}
          >
            {view.impactLevel || "unknown"} risk
          </span>
          <span className="flex items-center gap-1.5">
            <Repeat className="size-3.5" /> {view.recurrence} recorded failure(s)
          </span>
          <span className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5" /> first {shortWhen(view.firstAt)} · last {shortWhen(view.lastAt)}
          </span>
          <span className="flex items-center gap-1.5">
            <ShieldAlert className="size-3.5" /> {view.dependentsCount} file(s) use this
          </span>
        </div>
      </header>
      )}

      {/* WHERE IT LIVES — the one addition to the Impact template */}
      {places.length === 0 ? (
        <p className="text-muted-foreground px-1 text-[11px]">
          No file was mapped to this issue yet.
        </p>
      ) : (
      <Card icon={LevelIcon} title="Where it is">
        <p className="flex items-center gap-2">
          <span className="text-foreground rounded-full border border-border px-2 py-0.5 text-[10px] font-bold">
            {level}
          </span>
          <span>{levels[0]?.why ?? "No path was mapped to this issue."}</span>
        </p>
        {places.length > 0 ? (
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {places.slice(0, 12).map((path) => (
              <li key={path} className="flex items-center gap-1.5">
                <LevelIcon className="text-muted-foreground size-3 shrink-0" />
                <PathLink repository={view.repository} path={path} />
              </li>
            ))}
          </ul>
        ) : (
          <p>No file or data path was recorded for this issue.</p>
        )}
        {levels.length > 1 && (
          <p className="text-[10px]">
            It also spans {[...new Set(levels.map((l) => l.label))].slice(1).join(", ")} — fix every
            place, not just the first one.
          </p>
        )}
      </Card>
      )}

      {view.rootCause ? (
      <Card icon={ShieldCheck} title="Why it broke">
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">{view.rootCause.title}</p>
          <p>{view.rootCause.lesson}</p>
          <p className="text-[10px]">
            Learned kind: {view.rootCause.kind} · confidence {Math.round(view.rootCause.confidence * 100)}% ·
            break rate {Math.round(view.rootCause.breakRate * 100)}%
          </p>
        </div>
      </Card>
      ) : (
        <p className="text-muted-foreground px-1 text-[11px]">
          No recorded cause yet — it will appear here after the first real outcome is recorded.
        </p>
      )}

      {view.failures.length ? (
      <Card icon={Clock} title="When it happened">
        <ol className="space-y-2">
          {view.failures.slice(0, 12).map((failure, index) => (
            <li key={`${failure.at}-${index}`} className="border-border/60 bg-background/40 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2">
              <span className="text-muted-foreground font-mono text-[10px]">{shortWhen(failure.at)}</span>
              <span className={cn("rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase", failure.severity === "critical" ? "border-rose-500/40 text-rose-400" : "border-amber-500/40 text-amber-400")}>
                {failure.severity}
              </span>
              <span className="text-[11px]">{failure.summary}</span>
              <span className="text-muted-foreground ml-auto font-mono text-[9px]">via {failure.eventType}{failure.source ? ` · ${failure.source}` : ""}</span>
            </li>
          ))}
        </ol>
      </Card>
      ) : (
        <p className="text-muted-foreground px-1 text-[11px]">
          No past failures recorded for this path.
        </p>
      )}

      <Card icon={ShieldAlert} title="What depends on it">
        {nothingDepends ? (
          <p>Nothing else uses this code, and this code doesn't use other files.</p>
        ) : (
          <>
        <p className="text-[11px]">
          {view.dependentsCount} file(s) use this code; this code uses {view.micro.length} other
          file(s). That's the path a break follows.
        </p>
        <div className="mt-3 grid gap-5 lg:grid-cols-2">
          <div>
            <p className="text-[10px] font-semibold tracking-wide uppercase">
              Files that use this · {view.dependents.length}
            </p>
            {view.dependents.length ? (
              <ul className="mt-2 divide-y divide-border/50">
                {view.dependents.slice(0, 20).map((edge, i) => (
                  <li key={`${edge.path}-${i}`} className="flex items-center justify-between gap-2 py-1.5">
                    <PathLink repository={view.repository} path={edge.path} line={edge.line} />
                    <span className="text-muted-foreground shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px]">
                      {edge.role}{edge.line ? ` · line ${edge.line}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[11px]">No other file uses this code.</p>
            )}
          </div>
          <div>
            <p className="text-[10px] font-semibold tracking-wide uppercase">
              Files this code uses · {view.micro.length}
            </p>
            {view.micro.length ? (
              <ul className="mt-2 divide-y divide-border/50">
                {view.micro.slice(0, 20).map((edge, i) => (
                  <li key={`${edge.path}-${i}`} className="flex items-center justify-between gap-2 py-1.5">
                    <PathLink repository={view.repository} path={edge.path} />
                    <span className="text-muted-foreground shrink-0 rounded-full border border-border px-2 py-0.5 text-[9px]">{edge.role}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[11px]">This code doesn't use other files.</p>
            )}
          </div>
        </div>
          </>
        )}
        {view.cycles.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
            <p className="text-[10px] font-semibold text-amber-400">Circular uses — harder to change</p>
            {view.cycles.map((cycle, i) => (
              <p key={i} className="text-muted-foreground mt-1 font-mono text-[10px]">{cycle.join(" → ")}</p>
            ))}
          </div>
        )}
        {(view.services.length > 0 || view.entrypoints.length > 0) && (
          <div className="mt-4 grid gap-3 text-[11px] sm:grid-cols-2">
            {view.services.length > 0 && (
              <p><span className="text-foreground font-semibold">Also touches: </span>{view.services.join(", ")}</p>
            )}
            {view.entrypoints.length > 0 && (
              <p><span className="text-foreground font-semibold">Pages and APIs affected: </span><span className="font-mono">{view.entrypoints.join(", ")}</span></p>
            )}
          </div>
        )}
        <p className="mt-3 border-t border-border pt-3 text-[11px]">
          <span className="text-foreground font-semibold">In short: </span>
          {view.verdict || "The chain above is how a problem here reaches the rest of the code."}
        </p>
      </Card>

      {view.commits.length === 0 && view.pulls.length === 0 ? (
        <p className="text-muted-foreground px-1 text-[11px]">
          No commits or pull requests touched this path yet.
        </p>
      ) : (
      <Card icon={FileCode2} title="The code">
        <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <p className="text-[10px] font-semibold tracking-wide uppercase">Commits · {view.commits.length}</p>
              <ul className="mt-2 space-y-1.5">
                {view.commits.slice(0, 10).map((commit) => (
                  <li key={commit.sha} className="text-[11px]">
                    <a href={commit.url} target="_blank" rel="noreferrer" className="font-mono text-primary hover:underline">{commit.sha.slice(0, 8)}</a>{" "}
                    {commit.message}<span className="text-muted-foreground ml-2 text-[10px]">{shortWhen(commit.date)}</span>
                    {commit.files.filter((f) => places.includes(f)).map((f) => (
                      <button key={f} type="button" className="text-muted-foreground hover:text-primary mt-0.5 block text-left font-mono text-[10px]">↳ {f}</button>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-[10px] font-semibold tracking-wide uppercase">Pull requests · {view.pulls.length}</p>
              <ul className="mt-2 space-y-1.5">
                {view.pulls.map((pull) => (
                  <li key={pull.number} className="text-[11px]">
                    <a href={pull.url} target="_blank" rel="noreferrer" className="hover:text-primary">
                      <GitPullRequest className="mr-1 inline size-3" />#{pull.number} {pull.title}
                    </a>
                    <span className="text-muted-foreground ml-2 text-[10px]">{pull.state}{pull.merged ? " · merged" : ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
      </Card>
      )}

      <Card icon={Wrench} title="Stop it happening again">
        {quietStats ? (
          <p>Never broke before · nothing else uses this code · no tests stored for this path.</p>
        ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="border-border/60 bg-background/40 rounded-lg border p-3">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase"><Repeat className="size-3.5" /> Broke before</p>
            <p className="mt-1.5 text-2xl font-bold">{view.recurrence}<span className="text-muted-foreground ml-1 text-xs font-normal">time(s)</span></p>
            <p className="text-muted-foreground mt-1 text-[10px]">First {shortWhen(view.firstAt)} · last {shortWhen(view.lastAt)}</p>
          </div>
          <div className="border-border/60 bg-background/40 rounded-lg border p-3">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase"><ShieldAlert className="size-3.5" /> What could break</p>
            <p className="mt-1.5 text-2xl font-bold">{view.dependentsCount}</p>
            <p className="text-muted-foreground mt-1 text-[10px]">file(s) that use this could break if you change it — check with the guard first, using your exact before/after.</p>
          </div>
          <div className="border-border/60 bg-background/40 rounded-lg border p-3">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase"><CheckCircle2 className="size-3.5" /> Tests covering this path</p>
            <p className="mt-1.5 text-2xl font-bold">{view.tests.length}</p>
            <p className="text-muted-foreground mt-1 font-mono text-[10px]">{view.tests.slice(0, 4).join(", ") || "none stored"}</p>
          </div>
        </div>
        )}
        <div className="mt-4">
          <p className="text-[10px] font-semibold tracking-wide uppercase">Before you change it</p>
          <ol className="mt-2 space-y-1.5">
            {view.checklist.map((item, index) => (
              <li key={index} className="flex gap-2 text-[11px] leading-relaxed">
                <span className="text-primary font-mono">{index + 1}.</span> {item}
              </li>
            ))}
          </ol>
        </div>
      </Card>

      {view.url && (
        <a href={view.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-xs hover:bg-background">
          Open issue on GitHub <ArrowRight className="size-3.5" />
        </a>
      )}
    </div>
  );
}
