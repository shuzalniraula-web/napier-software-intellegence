/** Read-only LIVE settings audit: payment methods, tax, balance currency, checkout domains. */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const LIVE = "https://api.paddle.com";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
function loadVar(name) {
  if (process.env[name]) return process.env[name].trim();
  const f = join(root, ".dev.vars");
  if (!existsSync(f)) return "";
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`));
    if (m) return m[1].replace(/^["']|["']$/g, "");
  }
  return "";
}
const key = loadVar("PADDLE_LIVE_API_KEY");
if (!key || key.includes("_sdbx")) { console.error("Live API key missing/invalid in ./.dev.vars"); process.exit(1); }
const headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
async function get(path) {
  const r = await fetch(`${LIVE}${path}`, { headers });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

const pm = await get("/settings/checkout-payment-methods");
const methods = pm.body?.data?.payment_methods ?? {};
const enabled = Object.entries(methods).filter(([, v]) => v?.enabled).map(([k]) => k);
console.log("payment-methods", pm.status, "enabled:", enabled.join(", ") || "(none)");

const tax = await get("/settings/tax");
console.log("tax", tax.status, JSON.stringify(tax.body?.data ?? tax.body).slice(0, 300));

const bal = await get("/settings/balance-currency");
console.log("balance-currency", bal.status, JSON.stringify(bal.body?.data ?? bal.body).slice(0, 300));

const domains = await get("/checkout-domains");
const rows = domains.body?.data ?? [];
console.log("checkout-domains", domains.status, "count:", rows.length);
for (const d of rows) console.log(" domain:", d.domain ?? d.url ?? JSON.stringify(d).slice(0, 120), "status:", d.status ?? "-");
if (domains.status !== 200) console.log(JSON.stringify(domains.body).slice(0, 300));
