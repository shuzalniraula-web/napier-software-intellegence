import {
  catalogEntry,
  isTokenConnectorId,
  type TokenConnectorId,
} from "@/lib/connectors/catalog";
import { deleteConnection, getConnection, saveConnection } from "@/lib/connectors/store.server";

/**
 * Real-token connector connections: probe the provider's own API with the
 * user's credential, and only then store it (AES-encrypted via the shared
 * connector store). A failed probe stores nothing and the provider's HTTP
 * status is reported — credential values are never echoed in errors.
 */

type ProbeResult = { label: string };

async function probeFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(8_000) });
}

function requireFields(values: Record<string, string>, fields: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field]?.trim() ?? "";
    if (!value) throw new Error(`Missing ${field}.`);
    out[field] = value;
  }
  return out;
}

const PROBES: Record<
  TokenConnectorId,
  (values: Record<string, string>) => Promise<ProbeResult>
> = {
  async datadog(values) {
    const v = requireFields(values, ["apiKey", "appKey"]);
    const res = await probeFetch("https://api.datadoghq.com/api/v1/validate", {
      headers: { "DD-API-KEY": v["apiKey"]!, "DD-APPLICATION-KEY": v["appKey"]! },
    });
    if (!res.ok) throw new Error(`Datadog rejected the keys (HTTP ${res.status}). Check both keys are from the same site (US/EU).`);
    return { label: "Datadog keys valid" };
  },
  async sentry(values) {
    const v = requireFields(values, ["token"]);
    const res = await probeFetch("https://sentry.io/api/0/organizations/", {
      headers: { Authorization: `Bearer ${v["token"]}` },
    });
    if (!res.ok) throw new Error(`Sentry rejected the token (HTTP ${res.status}).`);
    const orgs = (await res.json().catch(() => [])) as unknown[];
    return { label: Array.isArray(orgs) ? `${orgs.length} organization(s) visible` : "Sentry reachable" };
  },
  async grafana(values) {
    const v = requireFields(values, ["instanceUrl", "token"]);
    const base = v["instanceUrl"]!.replace(/\/$/, "");
    if (!/^https:\/\//.test(base) && !/^http:\/\/localhost/.test(base))
      throw new Error("Grafana instance URL must start with https:// (http://localhost allowed for local dev).");
    const res = await probeFetch(`${base}/api/user`, {
      headers: { Authorization: `Bearer ${v["token"]}` },
    });
    if (!res.ok) throw new Error(`Grafana rejected the token (HTTP ${res.status}).`);
    const user = (await res.json().catch(() => ({}))) as { login?: string; email?: string };
    return { label: user.login ?? user.email ?? "Grafana reachable" };
  },
  async newrelic(values) {
    const v = requireFields(values, ["apiKey"]);
    const res = await probeFetch("https://api.newrelic.com/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", "Api-Key": v["apiKey"]! },
      body: JSON.stringify({ query: "{ actor { user { name email } } }" }),
    });
    if (!res.ok) throw new Error(`New Relic rejected the key (HTTP ${res.status}).`);
    const body = (await res.json().catch(() => null)) as {
      data?: { actor?: { user?: { name?: string; email?: string } } };
      errors?: unknown;
    } | null;
    const user = body?.data?.actor?.user;
    if (!user) throw new Error("New Relic rejected the key (no user returned).");
    return { label: user.name ?? user.email ?? "New Relic reachable" };
  },
  async pagerduty(values) {
    const v = requireFields(values, ["apiToken"]);
    const res = await probeFetch("https://api.pagerduty.com/users/me", {
      headers: { Authorization: `Token token=${v["apiToken"]}`, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`PagerDuty rejected the token (HTTP ${res.status}).`);
    const body = (await res.json().catch(() => ({}))) as { user?: { name?: string; email?: string } };
    return { label: body.user?.name ?? body.user?.email ?? "PagerDuty reachable" };
  },
  async linear(values) {
    const v = requireFields(values, ["apiKey"]);
    const res = await probeFetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: v["apiKey"]! },
      body: JSON.stringify({ query: "{ viewer { id name } }" }),
    });
    if (!res.ok) throw new Error(`Linear rejected the API key (HTTP ${res.status}).`);
    const body = (await res.json().catch(() => null)) as {
      data?: { viewer?: { name?: string } };
    } | null;
    return { label: body?.data?.viewer?.name ?? "Linear reachable" };
  },
  async gitlab(values) {
    const v = requireFields(values, ["token"]);
    const res = await probeFetch("https://gitlab.com/api/v4/user", {
      headers: { Authorization: `Bearer ${v["token"]}` },
    });
    if (!res.ok) throw new Error(`GitLab rejected the token (HTTP ${res.status}).`);
    const user = (await res.json().catch(() => ({}))) as { username?: string };
    return { label: user.username ?? "GitLab reachable" };
  },
  async vercel(values) {
    const v = requireFields(values, ["token"]);
    const res = await probeFetch("https://api.vercel.com/v2/user", {
      headers: { Authorization: `Bearer ${v["token"]}` },
    });
    if (!res.ok) throw new Error(`Vercel rejected the token (HTTP ${res.status}).`);
    const user = (await res.json().catch(() => ({}))) as { user?: { name?: string; username?: string } };
    return { label: user.user?.name ?? user.user?.username ?? "Vercel reachable" };
  },
  async cloudflare(values) {
    const v = requireFields(values, ["token"]);
    const res = await probeFetch("https://api.cloudflare.com/client/v4/user/tokens/verify", {
      headers: { Authorization: `Bearer ${v["token"]}` },
    });
    const body = (await res.json().catch(() => null)) as { success?: boolean } | null;
    if (!res.ok || !body?.success) throw new Error(`Cloudflare rejected the token (HTTP ${res.status}).`);
    return { label: "Cloudflare token active" };
  },
  async stripe(values) {
    const v = requireFields(values, ["secretKey"]);
    const basic = Buffer.from(`${v["secretKey"]}:`).toString("base64");
    const res = await probeFetch("https://api.stripe.com/v1/customers?limit=1", {
      headers: { Authorization: `Basic ${basic}` },
    });
    if (!res.ok) throw new Error(`Stripe rejected the key (HTTP ${res.status}).`);
    const mode = v["secretKey"]!.startsWith("sk_live") || v["secretKey"]!.startsWith("rk_live")
      ? "live key"
      : "test key";
    return { label: `Stripe reachable (${mode})` };
  },
};

/** Probe first, store second. Throws a user-facing Error on any failure. */
export async function connectTokenConnector(
  userId: string,
  provider: string,
  values: Record<string, unknown>,
): Promise<{ provider: TokenConnectorId; label: string }> {
  if (!isTokenConnectorId(provider)) throw new Error("Unknown connector.");
  const entry = catalogEntry(provider);
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(values ?? {})) clean[k] = typeof v === "string" ? v : "";
  const probe = await PROBES[provider](clean);
  try {
    await saveConnection(userId, {
      kind: provider,
      externalId: provider,
      label: probe.label,
      meta: {
        connectedVia: "api-token",
        ...(provider === "grafana" ? { instanceUrl: clean["instanceUrl"] } : {}),
      },
      secrets: clean,
    });
  } catch (cause) {
    throw new Error(
      `Verified with ${entry?.name ?? provider}, but saving failed (${cause instanceof Error ? cause.message : "unknown"}). ` +
        "If this mentions a check constraint, apply supabase/migrations/20261229130000_connector_catalog.sql first.",
    );
  }
  return { provider, label: probe.label };
}

export async function disconnectTokenConnector(userId: string, provider: string) {
  if (!isTokenConnectorId(provider)) throw new Error("Unknown connector.");
  await deleteConnection(userId, provider);
}

/** Connection presence for every token connector (labels only, no secrets). */
export async function loadTokenConnectorStatus(userId: string) {
  const out: Record<string, { label: string } | null> = {};
  for (const id of Object.keys(PROBES) as TokenConnectorId[]) {
    const conn = await getConnection(userId, id).catch(() => null);
    out[id] = conn ? { label: conn.label } : null;
  }
  return out;
}
