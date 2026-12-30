#!/usr/bin/env node
/**
 * Napier CLI — the agent/script face of the monitoring and MCP APIs.
 *
 *   napier health [--json]
 *   napier monitoring [--repo owner/repo] [--json]
 *   napier incidents [--repo owner/repo] [--limit N] [--json]
 *   napier check <url> [--repo owner/repo] [--json]
 *
 * Auth: NAPIER_TOKEN (or NYKST_TOKEN) env var holding a scoped napier_ token
 * from /mcp — sent as Authorization: Bearer. Never pass a real token as a
 * CLI argument (it lands in shell history and process listings).
 * Base URL: NAPIER_API_URL, defaulting to the production Worker.
 * With --json, stdout carries ONLY the JSON document, so agents can pipe it.
 */
const DEFAULT_BASE = "https://napier-software-intelligence.shuzalniraula.workers.dev";

// Short-lived keep-alive so the process exits promptly (and cleanly on
// Windows, where process.exit() racing undici socket teardown crashes).
try {
  const { Agent, setGlobalDispatcher } = await import("undici");
  setGlobalDispatcher(new Agent({ keepAliveTimeout: 10, keepAliveMaxTimeout: 10, connections: 1 }));
} catch {
  // Node without a resolvable undici entry point: default dispatcher applies.
}

class Done extends Error {}

const args = process.argv.slice(2);
const command = args.find((a) => !a.startsWith("-"));
// [command, firstPositional, …] — flag values also appear here, so commands
// only ever read positional[1] (the <url> of `check`), never later entries.
const positional = args.filter((a) => !a.startsWith("-"));
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const hasFlag = (name) => args.includes(name);
const asJson = hasFlag("--json");
const base = (process.env["NAPIER_API_URL"] || DEFAULT_BASE).replace(/\/$/, "");
const token = process.env["NAPIER_TOKEN"] || process.env["NYKST_TOKEN"] || "";
const repo = flag("--repo") || process.env["NAPIER_REPO"] || "";

function fail(message, data) {
  if (asJson) {
    console.log(JSON.stringify(data ?? { success: false, error: message }, null, 2));
  } else {
    console.error(`napier: ${message}`);
  }
  process.exitCode = 1;
  throw new Done(message);
}

async function request(path, init = {}) {
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        accept: "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch (cause) {
    fail(`Could not reach ${base} (${cause instanceof Error ? cause.message : "network error"}).`);
  }
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    fail(`Non-JSON response from ${path} (HTTP ${response.status}).`, {
      success: false,
      error: `Non-JSON response (HTTP ${response.status})`,
      body: text.slice(0, 400),
    });
  }
  if (!response.ok || data?.success === false)
    fail(data?.error ?? `Request failed (HTTP ${response.status}).`, data);
  return data;
}

function print(data, summarize) {
  if (asJson) console.log(JSON.stringify(data, null, 2));
  else console.log(summarize(data));
}

const USAGE = `napier — Napier monitoring & health from the terminal

Commands:
  napier health [--json]
  napier monitoring [--repo owner/repo] [--json]
  napier incidents [--repo owner/repo] [--limit N] [--json]
  napier check <url> [--repo owner/repo] [--json]

Env: NAPIER_TOKEN (or NYKST_TOKEN)  scoped napier_ token from /mcp
     NAPIER_API_URL                  default ${DEFAULT_BASE}
     NAPIER_REPO                     default --repo value
--json prints only the JSON document on stdout (agent-safe).`;

async function main() {
  switch (command) {
    case "health": {
      const data = await request("/api/health");
      print(
        data,
        (d) =>
          `napier: ${d.ok ? "ok" : "DOWN"} · ${d.time} · mcp ${d.mcp}` +
          (d.integrations
            ? `\nintegrations: githubApp=${d.integrations.githubApp ? "configured" : "NOT configured"} webhookSecret=${d.integrations.githubWebhookSecret ? "set" : "unset"} otelIngestion=${d.integrations.otelIngestion ? "configured" : "NOT configured"} clickhouse=${d.integrations.clickhouse ? "configured" : "supabase path"}`
            : ""),
      );
      return;
    }
    case "monitoring": {
      if (!repo) fail("monitoring needs --repo owner/repo (or NAPIER_REPO).");
      const data = await request(`/api/monitoring/live?repo=${encodeURIComponent(repo)}`);
      print(
        data,
        (d) => {
          const targets = d.liveHealth?.targets ?? [];
          const lines = [
            `${d.repository} · generated ${d.generatedAt}`,
            `github: lastEvent=${d.github?.lastEventAt ?? "none"} lastSync=${d.github?.lastSyncAt ?? "none"} latest=${d.github?.latestCommitSha?.slice(0, 7) ?? "none"}`,
            ...targets.map(
              (t) =>
                `${t.ok ? "ok " : "FAIL"} ${t.url} status=${t.status ?? "conn-error"} ${t.latencyMs}ms checked=${t.checkedAt}${t.openIncidentSince ? ` incidentSince=${t.openIncidentSince}` : ""}`,
            ),
          ];
          return lines.join("\n");
        },
      );
      return;
    }
    case "incidents": {
      const qs = new URLSearchParams();
      if (repo) qs.set("repo", repo);
      if (flag("--limit")) qs.set("limit", flag("--limit"));
      const data = await request(`/api/monitoring/incidents${qs.toString() ? `?${qs}` : ""}`);
      if (!asJson && !(data.openIncidents?.length || data.failingTargets?.length)) {
        console.log(`no open incidents for ${data.repository} (generated ${data.generatedAt})`);
        return;
      }
      print(data, (d) =>
        [
          `${d.repository} · generated ${d.generatedAt}`,
          ...(d.openIncidents ?? []).map(
            (i) => `OPEN since ${i.since} · ${i.url} · ${i.lastError ?? `HTTP ${i.lastStatus}`}`,
          ),
          ...(d.recentErrorEvents ?? []).map((e) => `EVENT ${e.occurredAt} ${e.title}`),
        ].join("\n"),
      );
      return;
    }
    case "check": {
      const url = positional[1];
      if (!url) fail("check needs a URL: napier check <url> --repo owner/repo");
      if (!repo) fail("check needs --repo owner/repo (the repo the URL is registered under).");
      const data = await request("/api/monitoring/check", {
        method: "POST",
        body: JSON.stringify({ repository: repo, url }),
      });
      print(
        data,
        (d) =>
          `${d.probe.ok ? "ok " : "FAIL"} ${d.probe.url} status=${d.probe.status ?? "conn-error"} ${d.probe.latencyMs}ms checked=${d.probe.checkedAt}${d.probe.error ? ` error=${d.probe.error}` : ""}`,
      );
      if (!data.probe?.ok) process.exitCode = 1;
      return;
    }
    case undefined:
    case "--help":
    case "-h":
    case "help":
      console.log(USAGE);
      return;
    default:
      fail(`Unknown command "${command}".\n${USAGE}`);
  }
}

main().catch((cause) => {
  if (cause instanceof Done) return; // fail() already printed and set the exit code
  process.exitCode = 1;
  const message = cause instanceof Error ? cause.message : "Unexpected failure.";
  if (asJson) console.log(JSON.stringify({ success: false, error: message }, null, 2));
  else console.error(`napier: ${message}`);
});
