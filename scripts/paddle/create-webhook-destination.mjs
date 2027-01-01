/**
 * Create (idempotently) the Paddle SANDBOX notification destination for
 * Napier fulfillment webhooks, and store its signing secret in ./.dev.vars
 * as PADDLE_WEBHOOK_SECRET (never printed). The destination is permanent
 * infrastructure — this script never deletes it.
 *
 * Usage: node scripts/paddle/create-webhook-destination.mjs
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://sandbox-api.paddle.com";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DESTINATION_URL =
  "https://napier-software-intelligence.shuzalniraula.workers.dev/api/paddle/webhook";
const DESCRIPTION = "Napier fulfillment webhook (sandbox)";
const EVENTS = [
  "subscription.created",
  "subscription.updated",
  "subscription.canceled",
  "customer.created",
  "customer.updated",
  "transaction.completed",
];

const devVarsPath = join(root, ".dev.vars");
function loadKey() {
  if (process.env.PADDLE_API_KEY) return process.env.PADDLE_API_KEY.trim();
  if (!existsSync(devVarsPath)) return "";
  for (const line of readFileSync(devVarsPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*PADDLE_API_KEY\s*=\s*(.+?)\s*$/);
    if (m) return m[1].replace(/^["']|["']$/g, "");
  }
  return "";
}

const apiKey = loadKey();
if (!apiKey) { console.error("Missing PADDLE_API_KEY"); process.exit(1); }
if (!apiKey.includes("_sdbx")) { console.error("Refusing: expected sandbox key containing _sdbx"); process.exit(1); }

const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" };

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

function storeSecret(secret) {
  let content = existsSync(devVarsPath) ? readFileSync(devVarsPath, "utf8") : "";
  const line = `PADDLE_WEBHOOK_SECRET=${secret}`;
  if (/^\s*PADDLE_WEBHOOK_SECRET\s*=.*$/m.test(content)) {
    content = content.replace(/^\s*PADDLE_WEBHOOK_SECRET\s*=.*$/m, line);
  } else {
    content = content.replace(/\s*$/, "\n") + line + "\n";
  }
  writeFileSync(devVarsPath, content);
}

async function main() {
  // Reuse an existing destination for our URL if one is already there.
  let existing = null;
  let after = "";
  for (;;) {
    const qs = new URLSearchParams();
    if (after) qs.set("after", after);
    const r = await api(`/notification-settings?${qs.toString()}`);
    const rows = r.body?.data ?? [];
    existing = rows.find((d) => d.destination === DESTINATION_URL) ?? existing;
    if (!r.body?.meta?.pagination?.hasMore || !rows.length) break;
    after = rows[rows.length - 1].id;
  }

  let dest = existing;
  if (!dest) {
    const r = await api("/notification-settings", {
      method: "POST",
      body: JSON.stringify({
        description: DESCRIPTION,
        type: "url",
        destination: DESTINATION_URL,
        traffic_source: "all",
        subscribed_events: EVENTS,
      }),
    });
    if (!r.ok) {
      console.error(`create destination failed ${r.status}: ${JSON.stringify(r.body).slice(0, 500)}`);
      process.exit(1);
    }
    dest = r.body.data;
    console.log("created destination ->", dest.id);
  } else {
    console.log("reusing destination ->", dest.id);
  }

  const secret = dest.endpoint_secret_key;
  if (!secret) { console.error("response had no endpoint_secret_key"); process.exit(1); }
  storeSecret(secret);
  console.log(`destination ${dest.id} active=${dest.active} url=${dest.destination}`);
  console.log(`signing secret stored in .dev.vars (len ${secret.length}, not printed)`);
}

main().catch((e) => { console.error("failed:", e.message); process.exit(1); });
