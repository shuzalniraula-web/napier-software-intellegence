/**
 * Napier — Paddle sandbox catalog seed (Method 3 of paddle-catalog-setup).
 *
 * Creates (idempotently) 3 products and their prices in the Paddle SANDBOX:
 *   - Napier Max         monthly "1000"  ($10)    annual "10800"  ($108, -10%)
 *   - Napier Team        monthly "250000" ($250) annual "270000" ($2,700, -10%)
 *   - Napier Golden Ticket one-time "4499" ($44.99)
 * All recurring prices carry a free 7-day trial. Country overrides:
 * GB (GBP), IE (EUR), AU (AUD) — amounts are strings in lowest units.
 * Golden is one-time, so it cannot carry a trial (Paddle rejects that).
 *
 * Usage: put a sandbox key (contains "_sdbx", with product.write +
 * price.write) in env PADDLE_API_KEY or in ./.dev.vars, then:
 *   node scripts/paddle/seed-catalog.mjs
 * Prints the product/price ID mapping and saves it to
 * scripts/paddle/paddle-sandbox-catalog.json (IDs only, no secrets).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://sandbox-api.paddle.com";

function loadApiKey() {
  if (process.env.PADDLE_API_KEY) return process.env.PADDLE_API_KEY.trim();
  const here = dirname(fileURLToPath(import.meta.url));
  const devVars = join(here, "..", "..", ".dev.vars");
  if (existsSync(devVars)) {
    for (const line of readFileSync(devVars, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*PADDLE_API_KEY\s*=\s*(.+?)\s*$/);
      if (m) return m[1].replace(/^["']|["']$/g, "");
    }
  }
  return "";
}

const apiKey = loadApiKey();
if (!apiKey) {
  console.error(
    "Missing PADDLE_API_KEY. Create a sandbox API key (Paddle > My account > Settings > Authentication, permissions: product.write + price.write) and put it in env or ./.dev.vars as PADDLE_API_KEY=...",
  );
  process.exit(1);
}
if (!apiKey.includes("_sdbx")) {
  console.error("Refusing to run: key does not look like a SANDBOX key (expected it to contain '_sdbx').");
  process.exit(1);
}

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(options.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${options.method ?? "GET"} ${path} -> ${res.status}: ${JSON.stringify(body).slice(0, 600)}`);
  }
  return body;
}

const ov = (gb, ie, au, gbp, eur, aud) => [
  { country_codes: [gb], unit_price: { amount: gbp, currency_code: "GBP" } },
  { country_codes: [ie], unit_price: { amount: eur, currency_code: "EUR" } },
  { country_codes: [au], unit_price: { amount: aud, currency_code: "AUD" } },
];
const TRIAL = { interval: "day", frequency: 7 };

const CATALOG = [
  {
    name: "Napier Max",
    description: "Pay for outcome. Starts at $10/month, rising with outcome up to a $26.60/month cap.",
    prices: [
      {
        description: "Napier Max monthly USD",
        name: "Monthly",
        unit_price: { amount: "1000", currency_code: "USD" },
        billing_cycle: { interval: "month", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("GB", "IE", "AU", "799", "899", "1499"),
      },
      {
        description: "Napier Max annual USD (10% discount)",
        name: "Yearly",
        unit_price: { amount: "10800", currency_code: "USD" },
        billing_cycle: { interval: "year", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("GB", "IE", "AU", "8629", "9709", "16189"),
      },
    ],
  },
  {
    name: "Napier Team",
    description: "For the whole company, at full speed. Flat $250/month for everyone.",
    prices: [
      {
        description: "Napier Team monthly USD",
        name: "Monthly",
        unit_price: { amount: "250000", currency_code: "USD" },
        billing_cycle: { interval: "month", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("GB", "IE", "AU", "19900", "22900", "37900"),
      },
      {
        description: "Napier Team annual USD (10% discount)",
        name: "Yearly",
        unit_price: { amount: "270000", currency_code: "USD" },
        billing_cycle: { interval: "year", frequency: 1 },
        trial_period: TRIAL,
        unit_price_overrides: ov("GB", "IE", "AU", "214920", "247320", "409320"),
      },
    ],
  },
  {
    name: "Napier Golden Ticket",
    description: "Founding membership for the first 50 people on the planet. One-time $44.99 — never opens again.",
    prices: [
      {
        description: "Napier Golden Ticket one-time USD",
        name: "Golden Ticket",
        unit_price: { amount: "4499", currency_code: "USD" },
        unit_price_overrides: ov("GB", "IE", "AU", "3499", "3999", "6999"),
      },
    ],
  },
];

async function listAllProducts() {
  const all = [];
  let after = "";
  for (;;) {
    const qs = new URLSearchParams({ include: "prices" });
    if (after) qs.set("after", after);
    const body = await api(`/products?${qs.toString()}`);
    const rows = body?.data ?? [];
    all.push(...rows);
    if (!body?.meta?.pagination?.hasMore || !rows.length) break;
    after = rows[rows.length - 1].id;
  }
  return all;
}

async function seed() {
  const existing = await listAllProducts();
  const byName = new Map(existing.map((p) => [p.name, p]));
  const mapping = {};

  for (const def of CATALOG) {
    let product = byName.get(def.name);
    if (!product) {
      const created = await api("/products", {
        method: "POST",
        body: JSON.stringify({
          name: def.name,
          tax_category: "saas",
          description: def.description,
        }),
      });
      product = created.data;
      console.log(`created product ${def.name} -> ${product.id}`);
    } else {
      console.log(`reusing product ${def.name} -> ${product.id}`);
    }

    const have = new Set((product.prices ?? []).map((pr) => pr.description));
    mapping[def.name] = { productId: product.id, prices: {} };
    for (const priceDef of def.prices) {
      const existingPrice = (product.prices ?? []).find((pr) => pr.description === priceDef.description);
      if (existingPrice) {
        mapping[def.name].prices[priceDef.description] = existingPrice.id;
        console.log(`  reusing price ${priceDef.description} -> ${existingPrice.id}`);
        continue;
      }
      const created = await api("/prices", {
        method: "POST",
        body: JSON.stringify({ product_id: product.id, ...priceDef }),
      });
      mapping[def.name].prices[priceDef.description] = created.data.id;
      console.log(`  created price ${priceDef.description} -> ${created.data.id}`);
    }
    void have;
  }

  const outPath = join(dirname(fileURLToPath(import.meta.url)), "paddle-sandbox-catalog.json");
  writeFileSync(outPath, JSON.stringify(mapping, null, 2));
  console.log("\n=== Napier Paddle SANDBOX catalog ===");
  console.log(JSON.stringify(mapping, null, 2));
  console.log(`\nSaved mapping to ${outPath}`);
}

seed().catch((e) => {
  console.error("Seed failed:", e.message);
  process.exit(1);
});
