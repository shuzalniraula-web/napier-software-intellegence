/**
 * Napier — create the mid "Pro" tier in Paddle SANDBOX and read account
 * settings (payment methods / tax / balance currency), then try to set the
 * default payment link (checkout URL). Idempotent for the Pro product.
 * Key: PADDLE_API_KEY in env or ./.dev.vars (sandbox key containing _sdbx).
 */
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
if (!apiKey) { console.error("Missing PADDLE_API_KEY"); process.exit(1); }
if (!apiKey.includes("_sdbx")) { console.error("Refusing: expected sandbox key containing _sdbx"); process.exit(1); }

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

const ov = (gbp, eur, aud) => [
  { country_codes: ["GB"], unit_price: { amount: gbp, currency_code: "GBP" } },
  { country_codes: ["IE"], unit_price: { amount: eur, currency_code: "EUR" } },
  { country_codes: ["AU"], unit_price: { amount: aud, currency_code: "AUD" } },
];
const TRIAL = { interval: "day", frequency: 7 };

async function main() {
  // --- find or create Napier Pro ---
  let product = null;
  let after = "";
  for (;;) {
    const qs = new URLSearchParams({ include: "prices" });
    if (after) qs.set("after", after);
    const r = await api(`/products?${qs.toString()}`);
    const rows = r.body?.data ?? [];
    product = rows.find((p) => p.name === "Napier Pro") ?? product;
    if (!r.body?.meta?.pagination?.hasMore || !rows.length) break;
    after = rows[rows.length - 1].id;
  }
  if (!product) {
    const r = await api("/products", {
      method: "POST",
      body: JSON.stringify({
        name: "Napier Pro",
        tax_category: "saas",
        description: "For serious builders. $49/month, outcome-capped pricing, 7-day free trial.",
      }),
    });
    if (!r.ok) throw new Error(`create product failed ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
    product = r.body.data;
    console.log("created product Napier Pro ->", product.id);
  } else {
    console.log("reusing product Napier Pro ->", product.id);
  }

  const have = new Set((product.prices ?? []).map((p) => p.description));
  const priceDefs = [
    {
      description: "Napier Pro monthly USD",
      name: "Monthly",
      unit_price: { amount: "4900", currency_code: "USD" },
      billing_cycle: { interval: "month", frequency: 1 },
      trial_period: TRIAL,
      unit_price_overrides: ov("3999", "4499", "7499"),
    },
    {
      description: "Napier Pro annual USD (10% discount)",
      name: "Yearly",
      unit_price: { amount: "52920", currency_code: "USD" },
      billing_cycle: { interval: "year", frequency: 1 },
      trial_period: TRIAL,
      unit_price_overrides: ov("43189", "48589", "80989"),
    },
  ];
  const ids = {};
  for (const def of priceDefs) {
    const existing = (product.prices ?? []).find((p) => p.description === def.description);
    if (existing) { ids[def.description] = existing.id; console.log("reusing price", def.description, "->", existing.id); continue; }
    const r = await api("/prices", { method: "POST", body: JSON.stringify({ product_id: product.id, ...def }) });
    if (!r.ok) throw new Error(`create price ${def.description} failed ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
    ids[def.description] = r.body.data.id;
    console.log("created price", def.description, "->", r.body.data.id);
  }

  // --- read settings (report only, change nothing) ---
  for (const path of ["/settings/checkout-payment-methods", "/settings/tax", "/settings/balance-currency"]) {
    const r = await api(path);
    console.log(`\nGET ${path} -> ${r.status}`);
    console.log(JSON.stringify(r.body).slice(0, 1200));
  }

  // --- try to set default payment link to our membership page ---
  const url = "https://napier-software-intelligence.shuzalniraula.workers.dev/membership";
  const patch = await api("/settings/checkout-url", { method: "PATCH", body: JSON.stringify({ url }) });
  console.log(`\nPATCH /settings/checkout-url -> ${patch.status}`);
  console.log(JSON.stringify(patch.body).slice(0, 800));

  console.log("\nPRO_RESULT " + JSON.stringify({ productId: product.id, prices: ids }));
}

main().catch((e) => { console.error("failed:", e.message); process.exit(1); });
