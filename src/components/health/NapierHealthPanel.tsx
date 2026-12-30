import { useEffect, useState } from "react";
import { Check, LoaderCircle, Minus, ShieldCheck } from "lucide-react";

/**
 * The loop, the safety trend and the guard's track record — where the work
 * happens, not on separate pages. Reads the same public APIs the /loop and
 * /safer pages read, so there is one measurement, everywhere it appears.
 */

type LoopStage = { label: string; count: number; running: boolean; next: string };
type Loop = { stages: LoopStage[]; closed: boolean; verdict: string } | null;
type Safety = {
  latestWeekRate: number | null;
  improvement: number | null;
  totalResolved: number;
  totalBreaks: number;
  lessonsNow: number;
  honest: string;
  impossibleToRepeat: Array<{ lesson: string; breaks: number; resolved: number; path: string | null }>;
} | null;

type State = "loading" | "empty" | "ready" | "connect";

export function NapierHealthPanel({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<State>("loading");
  const [loop, setLoop] = useState<Loop>(null);
  const [safety, setSafety] = useState<Safety>(null);

  useEffect(() => {
    let active = true;
    // These numbers belong to one company. Stored analyses are readable
    // without a GitHub connection (the endpoint falls back to the latest
    // stored ingestion), so the most recently analysed repository is used
    // until the visitor connects their own.
    (async () => {
      const latest = await fetch("/api/integrations/github/latest")
        .then((response) =>
          response.ok
            ? (response.json() as Promise<{ ingestion?: { repository_full_name?: string } | null }>)
            : null,
        )
        .catch(() => null);
      const repository = latest?.ingestion?.repository_full_name;
      if (!active) return;
      if (!repository) {
        setState("connect");
        return;
      }
      const query = `?repository=${encodeURIComponent(repository)}`;
      const [loopData, safetyData] = await Promise.all([
        fetch(`/api/loop${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`/api/safer${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (!active) return;
      if (!loopData && !safetyData) {
        setState("empty");
        return;
      }
      setLoop(loopData ?? null);
      setSafety(safetyData ?? null);
      setState("ready");
    })();
    return () => {
      active = false;
    };
  }, []);

  if (state === "loading")
    return (
      <p className="text-muted-foreground flex items-center gap-2 px-1 py-3 text-[11px]">
        <LoaderCircle className="size-3.5 animate-spin" /> Reading how it is going…
      </p>
    );

  if (state === "connect")
    return (
      <div className="border-border rounded-xl border p-3">
        <p className="text-[11px] font-semibold">How your company is doing</p>
        <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
          Connect a repository and this fills itself in: whether the loop is closing, whether the
          break rate is falling, and the failures your company can no longer repeat. Nobody
          maintains it.
        </p>
        <a
          href="/api/integrations/github/start"
          className="bg-primary text-primary-foreground mt-2 inline-block rounded-lg px-3 py-1.5 text-[10px] font-semibold"
        >
          Connect GitHub →
        </a>
      </div>
    );

  if (state === "empty" || (!loop && !safety))
    return (
      <p className="text-muted-foreground px-1 py-2 text-[11px] leading-relaxed">
        Nothing measured yet. Connect a repository, gate a change, and let CI tell Napier what
        happened — this fills itself in.
      </p>
    );

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      {loop && (
        <section className="border-border rounded-xl border p-3">
          <div className="flex items-center gap-2">
            <span className="bg-primary size-1.5 rounded-full" />
            <p className="text-[11px] font-semibold">The loop</p>
            <span
              className={
                loop.closed
                  ? "ml-auto rounded-full bg-emerald-500/15 px-2 py-0.5 text-[9px] font-semibold text-emerald-400"
                  : "text-muted-foreground ml-auto text-[9px]"
              }
            >
              {loop.closed ? "closing" : "partly running"}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {loop.stages.map((stage, index) => (
              <div key={stage.label} className="flex items-start gap-2">
                <span className={stage.running ? "text-primary mt-0.5" : "text-muted-foreground/40 mt-0.5"}>
                  {stage.running ? (
                    <Check className="size-3" />
                  ) : index === loop.stages.findIndex((item) => !item.running) ? (
                    <Minus className="size-3" />
                  ) : (
                    <Minus className="size-3 opacity-40" />
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-[10px] font-medium">
                    {index + 1}. {stage.label}
                    <span className="text-muted-foreground ml-1 font-mono">{stage.count}</span>
                  </p>
                  {!stage.running && (
                    <p className="text-muted-foreground text-[9px] leading-snug">{stage.next}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {safety && (
        <section className="border-border rounded-xl border p-3">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[11px] font-semibold">Getting safer</p>
            <p className="text-muted-foreground text-[9px]">
              {safety.totalResolved} verified · {safety.totalBreaks} broke
            </p>
          </div>
          <p className="mt-1 font-mono text-lg font-semibold">
            {safety.latestWeekRate === null ? "—" : `${safety.latestWeekRate}%`}
            <span className="text-muted-foreground ml-2 font-sans text-[10px] font-normal">
              {safety.improvement === null
                ? "trend needs 2 weeks"
                : `${safety.improvement > 0 ? "−" : "+"}${Math.abs(safety.improvement)} pts`}
            </span>
          </p>
          <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">{safety.honest}</p>
        </section>
      )}

      {safety && safety.impossibleToRepeat.length > 0 && (
        <section className="border-border rounded-xl border p-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-primary size-3" />
            <p className="text-[11px] font-semibold">Can no longer repeat</p>
          </div>
          <ul className="mt-2 space-y-1.5">
            {safety.impossibleToRepeat.slice(0, 3).map((lesson, index) => (
              <li key={index} className="text-[10px] leading-relaxed">
                {lesson.lesson}
                <span className="text-muted-foreground mt-0.5 block font-mono text-[9px]">
                  {lesson.breaks} of {lesson.resolved} broke{lesson.path ? ` · ${lesson.path}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}