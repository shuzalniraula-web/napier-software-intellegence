/**
 * The sandbox agent host (napier-worker/server) is optional infrastructure:
 * it runs coding agents in git worktrees. It is configured with the
 * NAPIER_SANDBOX_URL / NAPIER_SANDBOX_KEY secrets and can be stopped or
 * redeploying at any moment. These helpers keep the routes honest about that:
 * a dead host answers with a clear reason, never a raw "fetch failed".
 */

export function sandboxConfig(): { url: string; key: string } | null {
  const url = (process.env["NAPIER_SANDBOX_URL"] ?? "").replace(/\/$/, "");
  const key = process.env["NAPIER_SANDBOX_KEY"] ?? "";
  return url && key ? { url, key } : null;
}

/** A fetch failure (host stopped, DNS stale, TLS refused) rather than an app error. */
export function isSandboxNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof TypeError) return true; // undici: "fetch failed"
  return /fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT|handshake|SSL|socket/i.test(
    error.message,
  );
}

/** Clear 502 for a stopped/unreachable agent host, shown verbatim in the UI. */
export function sandboxUnreachable(url?: string) {
  return Response.json(
    {
      error:
        "The agent host isn't responding, so the agent can't start right now. It may be stopped or redeploying — start it again, then retry.",
      code: "sandbox_unreachable",
      ...(url ? { host: url } : {}),
    },
    { status: 502 },
  );
}
