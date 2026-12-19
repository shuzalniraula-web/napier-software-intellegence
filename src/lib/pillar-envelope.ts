/**
 * Typed envelope for every Team Workspace pillar endpoint.
 *
 * status:    'ok'       — data derived from real, complete evidence
 *            'partial'  — real data, but coverage is incomplete (some repos
 *                         unanalyzed / history missing); provenance says how much
 *            'empty'    — no real evidence yet (nothing invented)
 *            'error'    — backend failure; error code + retryable flag, no fake data
 * provenance: where the data came from, when it synced, how many repos it
 *             covers, and whether it is estimated (always false here).
 */

export type PillarStatus = "ok" | "partial" | "empty" | "error";

export type PillarProvenance = {
  source: string;
  syncedAt: string;
  repoCount: number;
  coverage: number; // 0..1 fraction of workspace repos with real evidence
  isEstimated: boolean;
};

export type PillarError = {
  code: string;
  message: string;
  retryable: boolean;
};

export type PillarEnvelope<T> = {
  status: PillarStatus;
  data: T | null;
  provenance: PillarProvenance;
  error?: PillarError;
};

export function pillarEnvelope<T>(
  status: Exclude<PillarStatus, "error">,
  data: T,
  provenance: PillarProvenance,
): PillarEnvelope<T> {
  return { status, data, provenance };
}

export function pillarErrorEnvelope(
  code: string,
  message: string,
  retryable: boolean,
  provenance: PillarProvenance,
): PillarEnvelope<null> {
  return {
    status: "error",
    data: null,
    provenance,
    error: { code, message, retryable },
  };
}
