/** Read-only sandbox status: destination, latest subscriptions + transactions. No secrets printed. */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://sandbox-api.paddle.com";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
function loadKey() {
  if (process.env.PADDLE_API_KEY) return process.env.PADDLE_API_KEY.trim();
  const f = join(root, ".dev.vars");
  if (!existsSync(f)) return "";
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*PADDLE_API_KEY\s*=\s*(.+?)\s*$/);
    if (m) return m[1].replace(/^["']|["']$/g, "");
  }
  return "";
}
const apiKey = loadKey();
if (!apiKey?.includes("_sdbx")) { console.error("sandbox key missing"); process.exit(1); }
const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
async function get(path) {
  const r = await fetch(BASE + path, { headers });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

const dest = await get("/notification-settings/ntfset_01mb8ghn5j5j7v1e7s0dr2m226");
const d = dest.body?.data;
console.log("destination:", dest.status, d ? `active=${d.active} url=${d.destination} events=${(d.subscribed_events||[]).map(e=>e.name).join(",")}` : JSON.stringify(dest.body).slice(0,200));

const subs = await get("/subscriptions?per_page=5");
for (const s of subs.body?.data ?? []) {
  console.log("subscription:", s.id, "status=" + s.status, "created=" + s.created_at, "current_billing_period=" + JSON.stringify(s.current_billing_period ?? null), "scheduled_change=" + JSON.stringify(s.scheduled_change ?? null));
}

const txns = await get("/transactions?per_page=5");
for (const t of txns.body?.data ?? []) {
  console.log("transaction:", t.id, "status=" + t.status, "origin=" + (t.origin ?? ""), "created=" + t.created_at, "payments=" + JSON.stringify(t.payments ?? []), "billed_at=" + (t.billed_at ?? "-"));
}
