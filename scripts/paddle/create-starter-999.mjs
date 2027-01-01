/** Create Starter $9.99/mo + $107.89/yr prices on the existing Napier Max product. Idempotent by description. */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://sandbox-api.paddle.com";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PRODUCT_ID = "pro_01mb65zyg1x8bt587rbwhrak1s"; // Napier Max (Starter)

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
if (!apiKey?.includes("_sdbx")) { console.error("Sandbox API key missing"); process.exit(1); }
const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}
const ov = (gbp, eur, aud) => [
  { country_codes: ["GB"], unit_price: { amount: gbp, currency_code: "GBP" } },
  { country_codes: ["IE"], unit_price: { amount: eur, currency_code: "EUR" } },
  { country_codes: ["AU"], unit_price: { amount: aud, currency_code: "AUD" } },
];
const TRIAL = { interval: "day", frequency: 7 };

const r = await api(`/products/${PRODUCT_ID}?include=prices`);
const existing = new Map((r.body?.data?.prices ?? []).map((p) => [p.description, p.id]));
const defs = [
  {
    description: "Napier Max monthly USD 9.99",
    name: "Monthly",
    unit_price: { amount: "999", currency_code: "USD" },
    billing_cycle: { interval: "month", frequency: 1 },
    trial_period: TRIAL,
    unit_price_overrides: ov("799", "899", "1499"),
  },
  {
    description: "Napier Max annual USD 9.99 (10% discount)",
    name: "Yearly",
    unit_price: { amount: "10789", currency_code: "USD" },
    billing_cycle: { interval: "year", frequency: 1 },
    trial_period: TRIAL,
    unit_price_overrides: ov("8629", "9709", "16189"),
  },
];
for (const def of defs) {
  if (existing.has(def.description)) { console.log("reusing", def.description, existing.get(def.description)); continue; }
  const res = await api("/prices", { method: "POST", body: JSON.stringify({ product_id: PRODUCT_ID, ...def }) });
  if (!res.ok) { console.error("failed", res.status, JSON.stringify(res.body).slice(0, 400)); process.exit(1); }
  console.log("created", def.description, "->", res.body.data.id);
}
