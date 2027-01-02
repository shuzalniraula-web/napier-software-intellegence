import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubFetch } from "@/lib/integrations/github";
import { cloneTokenForRepository } from "@/lib/github-app-installations.server";

/**
 * 24/7 monitoring pipeline — real data only, no placeholders.
 *
 * Two feeds, both persisted in `production_signals` (existing table, RLS
 * locked to service_role; no DDL required):
 *
 *  1. GitHub events (webhooks): POST /api/webhooks/github already parses
 *     push / pull_request / workflow_run / check_run / issues /
 *     deployment_status and persists them here as source="github".
 *  2. This module, driven by the Cloudflare cron `scheduled` handler
 *     (server/plugins/watchdog.ts, every 5 minutes):
 *     - GitHub API fallback sync for repos without webhooks: latest
 *       commit, open PRs and the repo homepage per team-linked repo,
 *       persisted as source="github-api-sync".
 *     - Live probes: every registered live URL (env NAPIER_LIVE_URLS,
 *       per-repo registrations, repo homepages) is fetched over HTTP;
 *       status, latency, connection error and payload size are measured
 *       and persisted as source="napier-watchdog" event_type="live_probe".
 *
 * Incidents are derived, never invented: a target whose newest probe
 * failed has an open incident (since the first failure of the current
 * streak); the first success after a failing streak is its recovery.
 * Nothing here fabricates a check that did not happen — a target never
 * probed simply has no rows, and the API/UI say exactly that.
 */

const SOURCE_PROBE = "napier-watchdog";
const SOURCE_SYNC = "github-api-sync";
const PROBE_TIMEOUT_MS = 10_000;
// Subrequest budget: the Free plan allows 50 subrequests per invocation.
// Probes persist as ONE batched upsert and the GitHub sync rotates over
// repos across ticks, keeping a tick at roughly 15 probes + 6 repos
// (6×(2 DB reads + 3 GitHub calls) + batched writes) — under the limit.
const MAX_PROBES_PER_TICK = 15;
const MAX_SYNC_REPOS_PER_TICK = 6;
const MAX_BODY_BYTES = 64 * 1024;

type DbClient = {
  from(name: string): {
    // Query builder: intentionally loose — production_signals predates the
    // generated Supabase types, so rows are read as unknown records.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    select(columns: string): any;
    upsert(
      row: unknown,
      opts: unknown,
    ): Promise<{ error: { message: string } | null }>;
    insert(row: unknown): Promise<{ error: { message: string } | null }>;
  };
};

function signals() {
  return (supabaseAdmin as unknown as DbClient).from("production_signals");
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 40);
}

/* ----------------------------- live-URL targets ----------------------------- */

export type LiveTarget = {
  url: string;
  /** Repository the target belongs to; null = deployment-wide (env). */
  repository: string | null;
  source: "env" | "registered" | "homepage";
};

/**
 * A probe target must be a public http(s) URL with no embedded credentials.
 * Loopback/private hosts are rejected for registrations: from the edge they
 * can only ever be errors, and accepting them invites SSRF-style abuse.
 */
export function normalizeLiveUrl(raw: unknown, opts?: { requireHttps?: boolean }): string | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const requireHttps = opts?.requireHttps ?? true;
  if (requireHttps ? url.protocol !== "https:" : url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "::1" ||
    host === "0.0.0.0"
  ) {
    return null;
  }
  // Canonicalize stale near-miss hostnames of our own Worker (old brand
  // subdomain `nykts-…` and the `…-intellegence` typo from the old project
  // name) to the real deployed host, so stored registrations probe the
  // actual service instead of 404ing forever.
  const CANONICAL_HOST = "napier-software-intelligence.shuzalniraula.workers.dev";
  const isOurWorker = host.endsWith(".shuzalniraula.workers.dev");
  const isStaleWorkerAlias =
    host === CANONICAL_HOST ||
    (isOurWorker &&
      (host.includes("intellegence") ||
        host.startsWith("nykst-software-") ||
        host.startsWith("nykts-software-")));
  if (isStaleWorkerAlias) {
    url.hostname = CANONICAL_HOST;
  }
  url.hash = "";
  return url.toString();
}


export function isStaleWorkerHost(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  try {
    const host = new URL(raw.trim()).hostname.toLowerCase();
    const canonical = "napier-software-intelligence.shuzalniraula.workers.dev";
    if (host === canonical) return false;
    return (
      host.endsWith(".shuzalniraula.workers.dev") &&
      (host.includes("intellegence") ||
        host.startsWith("nykst-software-") ||
        host.startsWith("nykts-software-"))
    );
  } catch {
    return false;
  }
}
export function parseLiveUrlsEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const url = normalizeLiveUrl(part.trim(), { requireHttps: false });
    if (url && !out.includes(url)) out.push(url);
  }
  return out.slice(0, 20);
}

async function loadRegisteredTargets(): Promise<LiveTarget[]> {
  const { data } = await signals()
    .select("repository_full_name, event_type, occurred_at, payload")
    .eq("source", SOURCE_PROBE)
    .order("occurred_at", { ascending: false })
    .limit(200);
  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  const latest = new Map<string, LiveTarget>();
  for (const row of rows) {
    if (row["event_type"] !== "live_target_registered") continue;
    const rawUrl = recordOf(row["payload"])["url"];
    if (isStaleWorkerHost(rawUrl)) continue;
    const url = normalizeLiveUrl(rawUrl);
    if (!url) continue;
    const repository = text(row["repository_full_name"]) || null;
    const key = `${repository ?? ""}|${url}`;
    if (!latest.has(key)) latest.set(key, { url, repository, source: "registered" });
    if (latest.size >= 50) break;
  }
  return [...latest.values()];
}

export async function registerLiveTarget(repository: string, rawUrl: unknown): Promise<string> {
  const url = normalizeLiveUrl(rawUrl);
  if (!url) {
    throw new Error("Live URL must be a public https:// URL without credentials.");
  }
  const now = new Date().toISOString();
  const { error } = await signals().upsert(
    {
      source: SOURCE_PROBE,
      event_type: "live_target_registered",
      delivery_id: `target-${hash(`${repository}|${url}|${now}`)}`,
      repository_full_name: repository,
      occurred_at: now,
      severity: "info",
      title: `Live URL registered · ${repository}`,
      summary: `${url} will be probed every 5 minutes by the Napier watchdog.`,
      fingerprint: hash(url),
      payload: { url, repository, registeredAt: now },
    },
    { onConflict: "source,delivery_id", ignoreDuplicates: true },
  );
  if (error) throw new Error(`Could not register the live URL (${error.message}).`);
  return url;
}

/* --------------------------------- probing --------------------------------- */

export type ProbeResult = {
  url: string;
  repository: string | null;
  ok: boolean;
  status: number | null;
  latencyMs: number;
  error: string | null;
  contentType: string | null;
  bytesRead: number;
  checkedAt: string;
};

export async function probeLiveUrl(
  url: string,
  repository: string | null,
): Promise<ProbeResult> {
  const checkedAt = new Date().toISOString();
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: { "user-agent": "NapierWatchdog/1.0 (+https://napier-software-intelligence.shuzalniraula.workers.dev)" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    let bytesRead = 0;
    try {
      const reader = response.body?.getReader();
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytesRead += value.byteLength;
          if (bytesRead >= MAX_BODY_BYTES) {
            await reader.cancel();
            break;
          }
        }
      }
    } catch {
      // Body unreadable mid-stream: status/latency already measured honestly.
    }
    return {
      url,
      repository,
      ok: response.ok,
      status: response.status,
      latencyMs: Date.now() - started,
      error: response.ok ? null : `HTTP ${response.status}`,
      contentType: response.headers.get("content-type"),
      bytesRead,
      checkedAt,
    };
  } catch (cause) {
    return {
      url,
      repository,
      ok: false,
      status: null,
      latencyMs: Date.now() - started,
      error: cause instanceof Error ? cause.message : "Connection failed.",
      contentType: null,
      bytesRead: 0,
      checkedAt,
    };
  }
}

/**
 * Batched probe persist: ONE upsert for the whole tick. Per-row inserts
 * burned the Worker's subrequest budget (50/invocation on Free) before
 * results landed — verified in production logs. delivery_id carries the
 * minute bucket, so a repeated tick in the same minute is a no-op.
 */
export async function persistProbes(results: ProbeResult[]): Promise<void> {
  if (!results.length) return;
  const rows = results.map((result) => ({
    source: SOURCE_PROBE,
    event_type: "live_probe",
    delivery_id: `probe-${hash(result.url)}-${result.checkedAt.slice(0, 16)}`,
    repository_full_name: result.repository,
    occurred_at: result.checkedAt,
    severity: result.ok ? "info" : "error",
    title: `${result.ok ? "Live check passed" : "Live check failed"} · ${result.url}`,
    summary: result.ok
      ? `${result.url} answered HTTP ${result.status} in ${result.latencyMs}ms at ${result.checkedAt}.`
      : `${result.url} failed at ${result.checkedAt}: ${result.error ?? "unknown error"} after ${result.latencyMs}ms.`,
    fingerprint: hash(result.url),
    payload: result,
  }));
  const { error } = await signals().upsert(rows, {
    onConflict: "source,delivery_id",
    ignoreDuplicates: true,
  });
  if (error) console.error("[watchdog] probe persist failed", error.message);
}

/**
 * Every probe target that applies to one repository: explicitly registered
 * URLs, the repo's homepage learned from sync rows, and deployment-wide env
 * targets (repository null).
 */
export async function registeredTargetsForRepository(
  repository: string,
): Promise<LiveTarget[]> {
  const [registered, homepages] = await Promise.all([
    loadRegisteredTargets(),
    loadHomepageTargets(),
  ]);
  const envTargets: LiveTarget[] = parseLiveUrlsEnv(process.env["NAPIER_LIVE_URLS"]).map(
    (url) => ({ url, repository: null, source: "env" as const }),
  );
  const seen = new Set<string>();
  const out: LiveTarget[] = [];
  for (const target of [...registered, ...homepages, ...envTargets]) {
    if (target.repository !== null && target.repository !== repository) continue;
    const key = `${target.repository ?? ""}|${target.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(target);
  }
  return out;
}

/**
 * Immediate probe of a REGISTERED target only — the same allowlist the cron
 * watchdog uses, so an authenticated caller cannot turn Napier into an
 * arbitrary URL prober (SSRF). The result is persisted exactly like a
 * watchdog probe, so liveHealth and incidents stay truthful.
 */
export async function runRegisteredProbe(
  repository: string,
  rawUrl: unknown,
): Promise<ProbeResult> {
  const url = normalizeLiveUrl(rawUrl);
  if (!url) throw new Error("Pass a public https:// URL without credentials.");
  const targets = await registeredTargetsForRepository(repository);
  if (!targets.some((target) => target.url === url))
    throw new Error(
      `${url} is not a registered live target for ${repository}. Register it first (POST /api/monitoring/live with { repository, url }) — probes never run on arbitrary URLs.`,
    );
  const result = await probeLiveUrl(url, repository);
  await persistProbes([result]);
  return result;
}

/** Latest known repo homepages (from previous sync rows) as probe targets. */
async function loadHomepageTargets(): Promise<LiveTarget[]> {
  const { data } = await signals()
    .select("repository_full_name, occurred_at, payload")
    .eq("source", SOURCE_SYNC)
    .order("occurred_at", { ascending: false })
    .limit(100);
  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  const seen = new Set<string>();
  const out: LiveTarget[] = [];
  for (const row of rows) {
    const repository = text(row["repository_full_name"]);
    const homepage = normalizeLiveUrl(recordOf(row["payload"])["homepage"]);
    if (!repository || !homepage || seen.has(repository)) continue;
    seen.add(repository);
    out.push({ url: homepage, repository, source: "homepage" });
  }
  return out;
}

/* --------------------------- GitHub API fallback sync --------------------------- */

type SyncOutcome = { repos: number };

async function syncGithubRepos(): Promise<SyncOutcome> {
  let repos = 0;
  const rows: Array<Record<string, unknown>> = [];
  try {
    const { data, error } = await supabaseAdmin
      .from("team_workspace_repositories")
      .select("repository_full_name")
      .limit(100);
    if (error || !data) return { repos: 0 };
    const allNames = [
      ...new Set(
        (data as Array<Record<string, unknown>>)
          .map((row) => text(row["repository_full_name"]))
          .filter(Boolean),
      ),
    ].sort();
    // Rotate a window of repos per tick so every repo is synced regularly
    // without blowing the subrequest budget in any single invocation.
    const names =
      allNames.length > MAX_SYNC_REPOS_PER_TICK
        ? Array.from(
            { length: MAX_SYNC_REPOS_PER_TICK },
            (_, i) => allNames[(Math.floor(Date.now() / 300_000) * MAX_SYNC_REPOS_PER_TICK + i) % allNames.length]!,
          )
        : allNames;

    const bucket = new Date().toISOString().slice(0, 16);
    for (const repositoryFullName of names) {
      const token = await cloneTokenForRepository(repositoryFullName, null).catch(() => null);
      if (!token) continue;
      const [owner, name] = repositoryFullName.split("/");
      if (!owner || !name) continue;
      try {
        const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
        const [commitsRaw, pullsRaw, metaRaw] = await Promise.all([
          githubFetch<unknown[]>(token, `${base}/commits?per_page=1`),
          githubFetch<unknown[]>(token, `${base}/pulls?state=open&per_page=5`),
          githubFetch<unknown>(token, base),
        ]);
        const latest = recordOf(Array.isArray(commitsRaw) ? commitsRaw[0] : undefined);
        const meta = recordOf(metaRaw);
        const homepage = normalizeLiveUrl(meta["homepage"]);
        const openPulls = (Array.isArray(pullsRaw) ? pullsRaw : []).map((item) => {
          const pull = recordOf(item);
          return {
            number: Number(pull["number"] ?? 0) || 0,
            title: text(pull["title"]).slice(0, 200),
            headSha: text(recordOf(pull["head"])["sha"]),
          };
        });
        const checkedAt = new Date().toISOString();
        rows.push({
          source: SOURCE_SYNC,
          event_type: "sync_snapshot",
          delivery_id: `sync-${hash(repositoryFullName)}-${bucket}`,
          repository_full_name: repositoryFullName,
          occurred_at: checkedAt,
          severity: "info",
          title: `GitHub sync · ${repositoryFullName}`,
          summary: `Latest commit ${text(latest["sha"]).slice(0, 7) || "unknown"}; ${openPulls.length} open PR(s) at ${checkedAt}.`,
          fingerprint: hash(repositoryFullName),
          payload: {
            checkedAt,
            latestCommitSha: text(latest["sha"]),
            latestCommitMessage: text(recordOf(latest["commit"])["message"]).split("\n")[0] ?? "",
            latestCommitDate: text(recordOf(recordOf(latest["commit"])["author"])["date"]),
            openPulls,
            homepage: homepage ?? null,
            defaultBranch: text(meta["default_branch"]),
          },
        });
        repos += 1;
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        // 404 = repo not covered by the bound App installation. Expected
        // for shared repos outside the install — info, not an error storm.
        if (/not found/i.test(message)) {
          console.info(`[watchdog] sync skipped (not in App install): ${repositoryFullName}`);
        } else {
          console.error("[watchdog] github sync failed for", repositoryFullName, message);
        }
      }
    }
    if (rows.length) {
      const { error: persistError } = await signals().upsert(rows, {
        onConflict: "source,delivery_id",
        ignoreDuplicates: true,
      });
      if (persistError) {
        console.error("[watchdog] sync persist failed", persistError.message);
        repos = 0;
      }
    }
  } catch (cause) {
    console.error("[watchdog] github sync section failed", cause instanceof Error ? cause.message : cause);
  }
  return { repos };
}

/* --------------------------------- the tick --------------------------------- */

export type TickResult = {
  checkedAt: string;
  syncedRepos: number;
  probed: number;
  targets: number;
};

/**
 * One watchdog tick, probes first (so live-health results always land
 * even if the GitHub sync section runs long), then the rotating GitHub
 * API fallback sync. Fail-soft per item — one dead repo or endpoint
 * never stops the tick. Homepages are read from the previous tick's
 * sync rows, so discovery lags sync by one tick at most.
 */
export async function runMonitoringTick(opts?: { liveUrlsRaw?: string }): Promise<TickResult> {
  const checkedAt = new Date().toISOString();

  const envTargets: LiveTarget[] = parseLiveUrlsEnv(opts?.liveUrlsRaw).map((url) => ({
    url,
    repository: null,
    source: "env" as const,
  }));
  const registered = await loadRegisteredTargets().catch(() => [] as LiveTarget[]);
  const homepages = await loadHomepageTargets().catch(() => [] as LiveTarget[]);

  const byUrl = new Map<string, LiveTarget>();
  for (const target of [...registered, ...homepages, ...envTargets]) {
    if (!byUrl.has(target.url)) byUrl.set(target.url, target);
  }
  const targets = [...byUrl.values()].slice(0, MAX_PROBES_PER_TICK);

  const results: ProbeResult[] = [];
  for (const target of targets) {
    const result = await probeLiveUrl(target.url, target.repository).catch(() => null);
    if (result) results.push(result);
  }
  await persistProbes(results).catch((cause) =>
    console.error("[watchdog] probe persist failed", cause instanceof Error ? cause.message : cause),
  );

  const { repos: syncedRepos } = await syncGithubRepos().catch(() => ({ repos: 0 }));

  return { checkedAt, syncedRepos, probed: results.length, targets: targets.length };
}

/* --------------------------- unified live snapshot --------------------------- */

export type MonitoringSnapshot = {
  repository: string;
  generatedAt: string;
  github: {
    lastEventAt: string | null;
    lastSyncAt: string | null;
    latestCommitSha: string | null;
    latestCommitMessage: string | null;
    latestCommitDate: string | null;
    events: Array<{
      eventType: string;
      occurredAt: string;
      severity: string;
      title: string;
      summary: string;
      ref: string | null;
    }>;
  };
  liveHealth: {
    lastCheckedAt: string | null;
    targets: Array<{
      url: string;
      repository: string | null;
      ok: boolean;
      status: number | null;
      latencyMs: number;
      error: string | null;
      checkedAt: string;
      openIncidentSince: string | null;
      lastRecoveryAt: string | null;
    }>;
    openIncidents: Array<{ url: string; since: string; lastError: string | null; lastStatus: number | null }>;
  };
};

type SignalRow = {
  source?: unknown;
  event_type?: unknown;
  occurred_at?: unknown;
  severity?: unknown;
  title?: unknown;
  summary?: unknown;
  fingerprint?: unknown;
  payload?: unknown;
};

async function loadSignalRows(repository: string): Promise<SignalRow[]> {
  const rows: SignalRow[] = [];
  const columns =
    "source, event_type, occurred_at, severity, title, summary, fingerprint, payload";

  // GitHub events + sync rows for this repo (newest first).
  try {
    const { data } = await signals()
      .select(columns)
      .eq("repository_full_name", repository)
      .order("occurred_at", { ascending: false })
      .limit(60);
    if (Array.isArray(data)) rows.push(...(data as SignalRow[]));
  } catch (cause) {
    console.error("[monitoring] github rows read failed", cause instanceof Error ? cause.message : cause);
  }

  // Probe rows for this repo plus deployment-wide (env) probes.
  try {
    const { data } = await signals()
      .select(columns)
      .eq("source", SOURCE_PROBE)
      .order("occurred_at", { ascending: false })
      .limit(200);
    if (Array.isArray(data)) {
      for (const row of data as SignalRow[]) {
        const payload = recordOf(row.payload);
        const repoOfRow = text(payload["repository"]) || null;
        if (repoOfRow === null || repoOfRow === repository) rows.push(row);
      }
    }
  } catch (cause) {
    console.error("[monitoring] probe rows read failed", cause instanceof Error ? cause.message : cause);
  }
  return rows;
}

export async function loadMonitoringSnapshot(repository: string): Promise<MonitoringSnapshot> {
  const rows = await loadSignalRows(repository);
  const generatedAt = new Date().toISOString();

  const byTimeDesc = (a: SignalRow, b: SignalRow) =>
    text(b.occurred_at).localeCompare(text(a.occurred_at));
  const sorted = [...rows].sort(byTimeDesc);

  const githubRows = sorted.filter(
    (r) => r.source === "github" || r.source === SOURCE_SYNC,
  );
  const lastEventAt =
    sorted.find((r) => r.source === "github")?.occurred_at?.toString() ?? null;
  const syncRow = sorted.find((r) => r.source === SOURCE_SYNC);
  const syncPayload = recordOf(syncRow?.payload);

  const probeRows = sorted.filter(
    (r) => r.source === SOURCE_PROBE && r.event_type === "live_probe",
  );
  const perUrl = new Map<string, SignalRow[]>();
  for (const row of probeRows) {
    const rawUrl = text(recordOf(row.payload)["url"]);
    if (!rawUrl || isStaleWorkerHost(rawUrl)) continue;
    const url = normalizeLiveUrl(rawUrl, { requireHttps: false }) ?? rawUrl;
    perUrl.set(url, [...(perUrl.get(url) ?? []), row]);
  }

  const targets: MonitoringSnapshot["liveHealth"]["targets"] = [];
  const openIncidents: MonitoringSnapshot["liveHealth"]["openIncidents"] = [];
  for (const [url, list] of perUrl) {
    const newest = recordOf(list[0]?.payload);
    const ok = newest["ok"] === true;
    // Current failing streak (newest first): incident opened at its oldest row.
    let openIncidentSince: string | null = null;
    if (!ok) {
      let streakStart = text(list[0]?.occurred_at) || null;
      for (const row of list) {
        if (recordOf(row.payload)["ok"] === true) break;
        streakStart = text(row.occurred_at) || streakStart;
      }
      openIncidentSince = streakStart;
      if (openIncidentSince) {
        openIncidents.push({
          url,
          since: openIncidentSince,
          lastError: typeof newest["error"] === "string" ? newest["error"] : null,
          lastStatus: typeof newest["status"] === "number" ? newest["status"] : null,
        });
      }
    }
    // Recovery: newest is ok and the next-oldest probe failed.
    let lastRecoveryAt: string | null = null;
    if (ok && list.length > 1 && recordOf(list[1]?.payload)["ok"] !== true) {
      lastRecoveryAt = text(list[0]?.occurred_at) || null;
    }
    targets.push({
      url,
      repository: typeof newest["repository"] === "string" ? newest["repository"] : null,
      ok,
      status: typeof newest["status"] === "number" ? newest["status"] : null,
      latencyMs: typeof newest["latencyMs"] === "number" ? newest["latencyMs"] : 0,
      error: typeof newest["error"] === "string" ? newest["error"] : null,
      checkedAt: text(newest["checkedAt"]) || text(list[0]?.occurred_at),
      openIncidentSince,
      lastRecoveryAt,
    });
  }
  targets.sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));

  return {
    repository,
    generatedAt,
    github: {
      lastEventAt,
      lastSyncAt: typeof syncRow?.occurred_at === "string" ? syncRow.occurred_at : null,
      latestCommitSha: text(syncPayload["latestCommitSha"]) || null,
      latestCommitMessage: text(syncPayload["latestCommitMessage"]) || null,
      latestCommitDate: text(syncPayload["latestCommitDate"]) || null,
      events: githubRows.slice(0, 20).map((r) => ({
        eventType: text(r.event_type),
        occurredAt: text(r.occurred_at),
        severity: text(r.severity),
        title: text(r.title),
        summary: text(r.summary),
        ref: text(recordOf(r.payload)["ref"]) || text(recordOf(r.payload)["latestCommitSha"]) || null,
      })),
    },
    liveHealth: {
      lastCheckedAt: targets[0]?.checkedAt ?? null,
      targets,
      openIncidents,
    },
  };
}
