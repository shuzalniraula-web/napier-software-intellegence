import { useEffect, useState } from "react";
import { ChevronDown, LoaderCircle, ShieldCheck, Wrench, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Pre-write intelligence, auto-loaded for the selected file(s) — no button
 * to invoke: selecting a file in the graph immediately shows what it would
 * break, what the company recorded about it, and the guardrails for editing.
 * Fit scoring takes the current and proposed contents of the selected file
 * and runs the bounded verify → repair loop against the same packet.
 */

type Packet = {
  packetId: string;
  repository: string;
  targets: string[];
  blast: {
    structuralLevel: string;
    dependentCount: number;
    dependents: Array<{ path: string; repository?: string; via?: string }>;
    dependencies: Array<{ path: string; repository?: string; via?: string }>;
  };
  memory: {
    headline: string;
    hits: Array<{ path: string | null; kind: string; title: string; headline: string }>;
  };
  invariants: string[];
  guardrails: { allowedPaths: string[]; maxAttempts: number };
};

type Fit = {
  fitId: string;
  overall: number;
  partial: boolean;
  status: string;
  attempt: number;
  maxAttempts: number;
  scoreBefore: number | null;
  scoreAfter: number | null;
  verdict: string | null;
  scores: {
    dependencyFit: number | null;
    memoryAlignment: number;
    invariantCompliance: number;
    blastRadiusContainment: number;
  };
  breaks: Array<{ path: string; importing: string; exports: string[] }>;
  unexpectedPaths: string[];
  repairInstructions: string[];
};

const statusClass: Record<string, string> = {
  fit: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  resolved: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  marginal: "bg-amber-500/15 text-amber-200 border-amber-500/30",
  repairing: "bg-amber-500/15 text-amber-200 border-amber-500/30",
  unfit: "bg-rose-500/15 text-rose-200 border-rose-500/30",
  escalated: "bg-rose-500/15 text-rose-200 border-rose-500/30",
};

export function PreWritePanel({
  repository,
  targets,
  workspaceId,
  defaultOpen = false,
}: {
  repository?: string;
  targets: string[];
  workspaceId?: string;
  /** Collapsed to a one-line strip until expanded (calm inspector default). */
  defaultOpen?: boolean;
}) {
  const [packet, setPacket] = useState<Packet | null>(null);
  const [expanded, setExpanded] = useState(defaultOpen);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [before, setBefore] = useState("");
  const [after, setAfter] = useState("");
  const [fit, setFit] = useState<Fit | null>(null);
  const [fitBusy, setFitBusy] = useState(false);
  const [fitError, setFitError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [promoteRef, setPromoteRef] = useState("");
  const [promoteBusy, setPromoteBusy] = useState(false);
  const [promotedMsg, setPromotedMsg] = useState<string | null>(null);

  const targetsKey = targets.join("\n");
  const endpoint = workspaceId
    ? `/api/team/workspaces/${encodeURIComponent(workspaceId)}/change-intelligence`
    : "/api/self/change-intelligence";

  useEffect(() => {
    if (!targetsKey) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setFit(null);
    setNotice(null);
    const params = new URLSearchParams();
    if (repository) params.set("repository", repository);
    for (const t of targetsKey.split("\n")) params.append("path", t);
    fetch(`${endpoint}?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { packet?: Packet; error?: string } | null;
        if (!res.ok || !body?.packet) throw new Error(body?.error ?? `Packet request failed (HTTP ${res.status}).`);
        if (!controller.signal.aborted) setPacket(body.packet);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : "Pre-write packet unavailable.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // endpoint/workspaceId are stable per surface; targets drive refetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetsKey, repository]);

  if (!targets.length) return null;
  const single = targets.length === 1;

  const scoreFit = async (repair: boolean) => {
    if (!packet || !single) return;
    setFitBusy(true);
    setFitError(null);
    setNotice(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: repair ? "repair" : "verify",
          repository: packet.repository,
          packet,
          fitId: fit?.fitId,
          changes: [
            {
              path: targets[0],
              ...(before ? { before } : {}),
              ...(after ? { after } : {}),
            },
          ],
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { fit?: Fit; packet?: Packet; error?: string }
        | null;
      if (res.status === 409 && body?.packet) {
        setPacket(body.packet);
        setFit(null);
        setNotice("The graph moved since that packet was issued — a fresh packet is loaded above. Score the diff again against it.");
        return;
      }
      if (!res.ok || !body?.fit) throw new Error(body?.error ?? `Fit scoring failed (HTTP ${res.status}).`);
      setFit(body.fit);
    } catch (cause) {
      setFitError(cause instanceof Error ? cause.message : "Fit scoring failed.");
    } finally {
      setFitBusy(false);
    }
  };

  const promoteFit = async () => {
    if (!packet || !fit) return;
    const landing = promoteRef.trim();
    if (!landing) return;
    const isPr = /^\d+$/.test(landing);
    setPromoteBusy(true);
    setPromotedMsg(null);
    setFitError(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "promote",
          repository: packet.repository,
          fitId: fit.fitId,
          ...(isPr ? { prNumber: Number(landing) } : { ref: landing }),
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? `Promotion failed (HTTP ${res.status}).`);
      setPromotedMsg(`Promoted — CI on ${landing} will resolve this prediction.`);
    } catch (cause) {
      setFitError(cause instanceof Error ? cause.message : "Promotion failed.");
    } finally {
      setPromoteBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-surface p-4" aria-label="Before you write">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="hover:text-foreground flex w-full flex-wrap items-center gap-2 text-left transition-colors"
      >
        <ShieldCheck className="size-4 text-primary" />
        <span className="text-muted-foreground text-[11px] font-semibold tracking-[0.08em] uppercase">
          Before you write
        </span>
        {packet && (
          <>
            <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              {packet.packetId}
            </span>
            <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
              blast {packet.blast.structuralLevel} · {packet.blast.dependentCount} dependent
              {packet.blast.dependentCount === 1 ? "" : "s"}
            </span>
          </>
        )}
        <span className="text-muted-foreground ml-auto inline-flex items-center gap-1 text-[11px]">
          {expanded ? "Hide" : "Open"}
          <ChevronDown
            className={cn("size-3.5 transition-transform duration-200", expanded && "rotate-180")}
          />
        </span>
      </button>

      <div className={cn(!expanded && "hidden")} aria-hidden={!expanded}>

      {loading && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin" /> Checking what touching{" "}
          {targets.length === 1 ? targets[0] : `${targets.length} files`} would break…
        </p>
      )}
      {error && (
        <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-300">
          <XCircle className="mt-0.5 size-3.5 shrink-0" /> {error}
        </p>
      )}
      {notice && <p className="text-xs leading-relaxed text-amber-200">{notice}</p>}

      {packet && !loading && (
        <>
          {packet.blast.dependents.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold">Depends on this ({packet.blast.dependentCount})</p>
              <ul className="mt-1 space-y-0.5 text-[11px] leading-relaxed text-muted-foreground">
                {packet.blast.dependents.slice(0, 5).map((d, i) => (
                  <li key={i} className="break-all">
                    <span className="text-foreground">{d.path}</span>
                    {d.repository ? ` · ${d.repository}` : ""}
                    {d.via ? ` · ${d.via}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {packet.memory.headline}
            {packet.memory.hits.length > 0 && (
              <>
                {" "}
                {packet.memory.hits.slice(0, 3).map((h) => `${h.kind}: ${h.title}`).join(" · ")}
              </>
            )}
          </p>
          {packet.invariants.length > 0 && (
            <ul className="space-y-0.5 text-[11px] leading-relaxed text-muted-foreground">
              {packet.invariants.slice(0, 3).map((inv, i) => (
                <li key={i}>· {inv}</li>
              ))}
            </ul>
          )}
          <p className="text-[10px] text-muted-foreground">
            Guardrail: {packet.guardrails.allowedPaths.length} allowed path(s) · packet{" "}
            {packet.packetId.slice(0, 20)}…
          </p>
        </>
      )}

      {packet && single && (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-[11px] font-semibold">Score a proposed change to {targets[0]}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <textarea
              value={before}
              onChange={(e) => setBefore(e.target.value)}
              rows={4}
              placeholder="Current file contents (optional)"
              className="w-full rounded-lg border border-border bg-background p-2 font-mono text-[11px] leading-relaxed"
              aria-label="Current file contents"
            />
            <textarea
              value={after}
              onChange={(e) => setAfter(e.target.value)}
              rows={4}
              placeholder="Proposed contents"
              className="w-full rounded-lg border border-border bg-background p-2 font-mono text-[11px] leading-relaxed"
              aria-label="Proposed file contents"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={fitBusy || (!before && !after)}
              onClick={() => void scoreFit(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <Wrench className="size-3.5" /> Score fit
            </button>
            {fit && fit.status !== "fit" && fit.status !== "resolved" && fit.status !== "escalated" && (
              <button
                type="button"
                disabled={fitBusy || !after}
                onClick={() => void scoreFit(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                Score repair attempt {fit.attempt + 1} of {fit.maxAttempts}
              </button>
            )}
            {fitError && <span className="text-xs text-rose-300">{fitError}</span>}
          </div>

          {fit && (
            <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-semibold">{fit.overall}</span>
                <span className="text-[10px] text-muted-foreground">/ 100 fit</span>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                    statusClass[fit.status] ?? statusClass["unfit"],
                  )}
                >
                  {fit.status}
                </span>
                {fit.partial && (
                  <span className="text-[10px] text-amber-300">partial — dependency fit unmeasured</span>
                )}
                {fit.scoreBefore !== null && (
                  <span className="text-[10px] text-muted-foreground">
                    was {fit.scoreBefore} → {fit.scoreAfter ?? fit.overall}
                  </span>
                )}
                <span className="text-[10px] text-muted-foreground">
                  attempt {fit.attempt}/{fit.maxAttempts}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground sm:grid-cols-4">
                <span>Dependencies {fit.scores.dependencyFit ?? "—"}</span>
                <span>Memory {fit.scores.memoryAlignment}</span>
                <span>Invariants {fit.scores.invariantCompliance}</span>
                <span>Containment {fit.scores.blastRadiusContainment}</span>
              </div>
              {fit.breaks.length > 0 && (
                <ul className="space-y-0.5 text-[11px] leading-relaxed text-rose-200">
                  {fit.breaks.slice(0, 5).map((b, i) => (
                    <li key={i} className="break-all">
                      Breaks {b.path}
                      {b.exports.length ? ` (uses ${b.exports.join(", ")})` : ""}
                    </li>
                  ))}
                </ul>
              )}
              {fit.repairInstructions.length > 0 && (
                <ol className="list-decimal space-y-0.5 pl-4 text-[11px] leading-relaxed text-muted-foreground">
                  {fit.repairInstructions.slice(0, 6).map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ol>
              )}
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                <input
                  value={promoteRef}
                  onChange={(e) => setPromoteRef(e.target.value)}
                  placeholder="Landing ref or PR number (e.g. abc1234 or 482)"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px]"
                  aria-label="Landing ref or PR number for promotion"
                />
                <button
                  type="button"
                  disabled={promoteBusy || !promoteRef.trim()}
                  onClick={() => void promoteFit()}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  Promote to prediction
                </button>
                {promotedMsg && <span className="text-[11px] text-emerald-300">{promotedMsg}</span>}
              </div>
              <p className="font-mono text-[10px] text-muted-foreground">{fit.fitId}</p>
            </div>
          )}
        </div>
      )}
      {packet && !single && (
        <p className="text-[11px] text-muted-foreground">
          Fit scoring for multiple files runs through the agent tools (
          <span className="font-mono text-foreground">napier_verify_fit</span>) with the same packet.
        </p>
      )}
      </div>
    </section>
  );
}
