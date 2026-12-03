import type { CalibratedArea } from "@/lib/calibrated-risk";

/**
 * The value that used to live in the floating dock, shown inside the graph.
 * One honest line from real outcomes, one line about what the data is, and one
 * way to open the full board — no floating layer covering the map.
 */
export function NykstValueStrip({
  nodeLabel,
  calibration,
}: {
  nodeLabel: string;
  calibration: CalibratedArea | null;
}) {
  const observed = calibration && calibration.resolved > 0;
  const accuracy =
    calibration?.accuracy === null || calibration?.accuracy === undefined
      ? "—"
      : `${Math.round(calibration.accuracy * 100)}%`;

  return (
    <section className="border-primary/25 bg-primary/5 mt-2.5 rounded-xl border px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="glow-ring bg-primary size-1.5 shrink-0 rounded-full" />
          <p className="text-primary truncate font-mono text-[10px] tracking-[0.2em] uppercase">
            Nykst value · {nodeLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            window.open(
              "/companion",
              "nykst-companion",
              "width=440,height=720,left=120,top=80,menubar=no,toolbar=no,location=no",
            )
          }
          className="border-primary/30 text-primary rounded-md border px-2 py-1 text-[10px] font-semibold hover:bg-primary/10"
        >
          Open full board ↗
        </button>
      </div>
      <p className="mt-1.5 text-[12px] leading-relaxed">
        {observed
          ? `Changes here broke ${calibration.breaks} of ${calibration.resolved} reviewed changes. The guard was right ${accuracy} of the time.`
          : "No real outcome here yet. Nykst stays neutral until CI reports what actually happened."}
      </p>
      <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
        From real code analysis and observed outcomes — never a story or a guess.
      </p>
    </section>
  );
}
