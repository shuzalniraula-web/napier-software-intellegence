/**
 * Completion probe for the Paddle fulfillment layer.
 *
 * Finds a REAL sandbox subscription (from an actual test checkout), replays
 * a correctly-signed subscription.created event through the deployed
 * webhook (idempotent upsert — a legitimate backfill, creates no fake
 * entities), then mints a customer-portal session for that customer.
 *
 *   200 from the webhook  => customers/subscriptions tables exist + mirror works
 *   500 from the webhook  => tables likely missing (run the SQL migration)
 *
 * Secrets are read from ./.dev.vars and never printed.
 * Run: node scripts/paddle/probe-mirror.mjs
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://sandbox-api.paddle.com";
const WEBHOOK_URL =
  "https://napier-software-intelligence.shuzalniraula.workers.dev/api/paddle/webhook";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function loadEnv() {
  const env = {};
  const f = join(root, ".dev.vars");
  if (existsSync(f)) {
    for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return { ...env, ...process.env };
}

const env = loadEnv();
const apiKey = env.PADDLE_API_KEY ?? "";
const secret = env.PADDLE_WEBHOOK_SECRET ?? "";
if (!apiKey.includes("_sdbx")) { console.error("Sandbox PADDLE_API_KEY missing"); process.exit(1); }
if (!secret) { console.error("PADDLE_WEBHOOK_SECRET missing in .dev.vars"); process.exit(1); }

const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" };
async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

async function main() {
  // 1) Find a real subscription + customer in sandbox.
  let subscription = null;
  const subs = await api("/subscriptions?per_page=10");
  subscription = subs.body?.data?.[0] ?? null;
  if (!subscription) {
    console.log("No sandbox subscriptions found yet — do a test checkout on /membership first.");
    process.exit(0);
  }
  const customerId = subscription.customer_id;
  console.log(`found real subscription ${subscription.id} status=${subscription.status} customer=${customerId}`);

  // 2) Replay a correctly-signed subscription.created event (idempotent backfill).
  const event = {
    event_id: `evt_${randomUUID().replace(/-/g, "")}`,
    event_type: "subscription.created",
    occurred_at: new Date().toISOString(),
    notification_id: "ntfset_01mb8ghn5j5j7v1e7s0dr2m226",
    data: subscription,
  };
  const rawBody = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac("sha256", secret).update(`${ts}:${rawBody}`).digest("hex");
  const wh = await fetch(WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Paddle-Signature": `ts=${ts};h1=${h1}` },
    body: rawBody,
  });
  console.log(`webhook replay -> ${wh.status} ${(await wh.text()).slice(0, 200)}`);
  console.log(
    wh.status === 200
      ? "MIRROR OK: tables exist and the signed event was upserted."
      : "MIRROR NOT READY: likely the customers/subscriptions tables are missing (run the SQL migration), then re-run this probe.",
  );

  // 3) Mint a customer portal session for the same real customer (host only printed).
  const portal = await api(`/customers/${customerId}/portal-sessions`, {
    method: "POST",
    body: JSON.stringify({ subscription_ids: [subscription.id] }),
  });
  const url = portal.body?.data?.urls?.general?.overview;
  console.log(
    portal.ok && url
      ? `portal mint OK -> host ${new URL(url).host} (full URL is a signed session link, not printed)`
      : `portal mint failed ${portal.status}: ${JSON.stringify(portal.body).slice(0, 300)}`,
  );
}

main().catch((e) => { console.error("probe failed:", e.message); process.exit(1); });
