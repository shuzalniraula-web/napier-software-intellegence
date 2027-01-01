/**
 * Napier — create the LIVE Paddle catalog (mirrors our sandbox amounts).
 *
 *   Starter   $9.99/mo   "999"     $107.89/yr  "10789"
 *   Pro       $49.00/mo  "4900"    $529.20/yr  "52920"
 *   Advanced  $250.00/mo "25000"   $2700/yr    "270000"
 * 7-day free trial on every recurring price. Country overrides (GBP/EUR/AUD)
 * are purchasing-power starting points — adjust in paddle-live-catalog.json
 * output / Paddle dashboard afterwards.
 *
 * Requires PADDLE_LIVE_API_KEY in ./.dev.vars (live key, must NOT contain
 * _sdbx; needs product.write + price.write). Idempotent by product name +
 * price description. Prints every created product/price ID (no secrets).
 *
 * Run: node scripts/paddle/create-live-catalog.mjs
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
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

const liveKey = loadVar("PADDLE_LIVE_API_KEY");
if (!liveKey) {
  console.error(
    "Missing PADDLE_LIVE_API_KEY. In vendors.paddle.com (Production) > Settings > Authentication, create a live API key (product.write + price.write) and paste it into ./.dev.vars as PADDLE_LIVE_API_KEY=... — never paste it in chat.",
  );
  process.exit(1);
}
if (liveKey.includes("_sdbx")) {
  console.error("Refusing: PADDLE_LIVE_API_KEY looks like a SANDBOX key (_sdbx). Use a live key from vendors.paddle.com.");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${liveKey}`, "Content-Type": "application/json", Accept: "application/json" };
async function call(path, options = {}) {
  const res = await fetch(`${LIVE}${path}`, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}
async function listAll(path) {
  const all = [];
  let after = "";
  for (;;) {
    const qs = new URLSearchParams();
    if (after) qs.set("after", after);
    const q = qs.toString();
    const r = await call(`${path}${q ? "?" + q : ""}`);
    const rows = r.body?.data ?? [];
    all.push(...rows);
    if (!r.body?.meta?.pagination?.hasMore || !rows.length) break;
    after = rows[rows.length - 1].id;
  }
  return all;
}

const ov = (gbp, eur, aud) => [
  { country_codes: ["GB"], unit_price: { amount: gbp, currency_code: "GBP" } },
  { country_codes: ["IE"], unit_price: { amount: eur, currency_code: "EUR" } },
  { country_codes: ["AU"], unit_price: { amount: aud, currency_code: "AUD" } },
];
const TRIAL = { interval: "day", frequency: 7 };

const CATALOG = [
  {
    name: "Starter",
    description: "Meet Napier. $9.99/month with a 7-day free trial.",
    prices: [
      {
        description: "Starter monthly USD",
        name: "Monthly",
        unit_price: { amount: "999", currency_code: "USD" },
        billing_cycle: { interval: "month", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("799", "899", "1499"),
      },
      {
        description: "Starter annual USD",
        name: "Yearly",
        unit_price: { amount: "10789", currency_code: "USD" },
        billing_cycle: { interval: "year", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("8629", "9709", "16189"),
      },
    ],
  },
  {
    name: "Pro",
    description: "For serious builders. $49/month with a 7-day free trial.",
    prices: [
      {
        description: "Pro monthly USD",
        name: "Monthly",
        unit_price: { amount: "4900", currency_code: "USD" },
        billing_cycle: { interval: "month", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("3999", "4499", "7499"),
      },
      {
        description: "Pro annual USD",
        name: "Yearly",
        unit_price: { amount: "52920", currency_code: "USD" },
        billing_cycle: { interval: "year", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("43189", "48589", "80989"),
      },
    ],
  },
  {
    name: "Advanced",
    description: "For the whole company. $250/month with a 7-day free trial.",
    prices: [
      {
        description: "Advanced monthly USD",
        name: "Monthly",
        unit_price: { amount: "25000", currency_code: "USD" },
        billing_cycle: { interval: "month", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("19900", "22900", "37900"),
      },
      {
        description: "Advanced annual USD",
        name: "Yearly",
        unit_price: { amount: "270000", currency_code: "USD" },
        billing_cycle: { interval: "year", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("214920", "247320", "409320"),
      },
    ],
  },
];

async function main() {
  const existing = await listAll("/products?include=prices");
  const byName = new Map(existing.map((p) => [p.name, p]));
  const mapping = {};

  for (const def of CATALOG) {
    let product = byName.get(def.name);
    if (!product) {
      const r = await call("/products", {
        method: "POST",
        body: JSON.stringify({ name: def.name, tax_category: "saas", description: def.description }),
      });
      if (!r.ok) throw new Error(`product ${def.name} failed ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
      product = r.body.data;
      console.log(`created product ${def.name} -> ${product.id}`);
    } else {
      console.log(`reusing product ${def.name} -> ${product.id}`);
    }
    mapping[def.name] = { productId: product.id, prices: {} };
    for (const priceDef of def.prices) {
      const found = (product.prices ?? []).find((p) => p.description === priceDef.description);
      if (found) {
        mapping[def.name].prices[priceDef.description] = found.id;
        console.log(`  reusing price "${priceDef.description}" -> ${found.id}`);
        continue;
      }
      const r = await call("/prices", {
        method: "POST",
        body: JSON.stringify({ product_id: product.id, ...priceDef }),
      });
      if (!r.ok) throw new Error(`price ${priceDef.description} failed ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
      mapping[def.name].prices[priceDef.description] = r.body.data.id;
      console.log(`  created price "${priceDef.description}" -> ${r.body.data.id}`);
    }
  }

  const out = join(root, "scripts", "paddle", "paddle-live-catalog.json");
  writeFileSync(out, JSON.stringify(mapping, null, 2));
  console.log("\n=== LIVE CATALOG MAPPING ===");
  console.log(JSON.stringify(mapping, null, 2));
  console.log(`saved to ${out}`);
}

main().catch((e) => { console.error("failed:", e.message); process.exit(1); });
