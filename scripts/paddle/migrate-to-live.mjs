/**
 * Napier — sandbox -> live Paddle catalog migration (Part 1 of go-live).
 *
 * Reads the sandbox Napier products + prices (with trials and country
 * overrides) and creates equivalents in the LIVE account, capturing the
 * old->new ID mapping. Also creates a live client token and a live webhook
 * notification destination (secrets written to ./.dev.vars, never printed).
 *
 * PREREQUISITES (manual, no API exists for these):
 *   1. Paddle live verification passed (My account > Settings).
 *   2. Domain approved: My account > Settings > Website approval
 *      (submit https://napier-software-intelligence.shuzalniraula.workers.dev).
 *   3. A LIVE API key with product.write, price.write, client_token.write,
 *      notification_setting.write (and checkout_settings.write for step 5)
 *      stored in ./.dev.vars as PADDLE_LIVE_API_KEY.
 *
 * Usage:
 *   node scripts/paddle/migrate-to-live.mjs                  # catalog+token+destination
 *   node scripts/paddle/migrate-to-live.mjs --set-checkout-url   # after domain approval
 *
 * Writes scripts/paddle/paddle-live-catalog.json (IDs only). Existing live
 * products with the same name are reused; nothing is ever deleted.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SANDBOX = "https://sandbox-api.paddle.com";
const LIVE = "https://api.paddle.com";
const PRODUCT_NAMES = ["Napier Max", "Napier Pro", "Napier Team"];
// Live display names per tier (sandbox product name -> live product name).
const LIVE_NAME = { "Napier Max": "Starter", "Napier Pro": "Pro", "Napier Team": "Advanced" };
// Only the six prices the pricing page actually uses today (superseded
// $10.00 pair, archived $2,500 price, and the off-page Golden ticket are
// intentionally NOT migrated).
const CURRENT_PRICE_IDS = new Set([
  "pri_01mb8gs3k83wcwhfm3jm5p3jt2", // Starter monthly $9.99
  "pri_01mb8gs40ghspxyvzbrn2ytb21", // Starter yearly $107.89
  "pri_01mb8ejc6kw4318xq2vtjyzs66", // Pro monthly $49
  "pri_01mb8ejcf97k2azdksreygqp6k", // Pro yearly $529.20
  "pri_01mb8exgs3dgjy0yda3p40kwmw", // Advanced monthly $250 (corrected)
  "pri_01mb66003w2121hetmqjvxq9a1", // Advanced yearly $2,700
]);
const WEBHOOK_URL =
  "https://napier-software-intelligence.shuzalniraula.workers.dev/api/paddle/webhook";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const devVarsPath = join(root, ".dev.vars");

function loadVar(name) {
  if (process.env[name]) return process.env[name].trim();
  if (!existsSync(devVarsPath)) return "";
  for (const line of readFileSync(devVarsPath, "utf8").split(/\r?\n/)) {
    const m = line.match(new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`));
    if (m) return m[1].replace(/^["']|["']$/g, "");
  }
  return "";
}

const sandboxKey = loadVar("PADDLE_API_KEY");
const liveKey = loadVar("PADDLE_LIVE_API_KEY");
if (!sandboxKey?.includes("_sdbx")) {
  console.error("Sandbox key missing (PADDLE_API_KEY with _sdbx in ./.dev.vars).");
  process.exit(1);
}
if (!liveKey) {
  console.error(
    "Live key missing. Create a LIVE API key (product.write, price.write, client_token.write, notification_setting.write) and store it in ./.dev.vars as PADDLE_LIVE_API_KEY=... — never paste it in chat.",
  );
  process.exit(1);
}
if (liveKey.includes("_sdbx")) {
  console.error("Refusing: PADDLE_LIVE_API_KEY looks like a sandbox key.");
  process.exit(1);
}

async function call(base, key, path, options = {}) {
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

async function listAll(base, key, path) {
  const all = [];
  let after = "";
  for (;;) {
    const qs = new URLSearchParams();
    if (after) qs.set("after", after);
    const r = await call(base, key, `${path}${qs.toString() ? "?" + qs.toString() : ""}`);
    const rows = r.body?.data ?? [];
    all.push(...rows);
    if (!r.body?.meta?.pagination?.hasMore || !rows.length) break;
    after = rows[rows.length - 1].id;
  }
  return all;
}

function storeVar(name, value) {
  let content = existsSync(devVarsPath) ? readFileSync(devVarsPath, "utf8") : "";
  const line = `${name}=${value}`;
  if (new RegExp(`^\\s*${name}\\s*=.*$`, "m").test(content)) {
    content = content.replace(new RegExp(`^\\s*${name}\\s*=.*$`, "m"), line);
  } else {
    content = content.replace(/\s*$/, "\n") + line + "\n";
  }
  writeFileSync(devVarsPath, content);
}

async function main() {
  const setCheckoutUrl = process.argv.includes("--set-checkout-url");

  // --- read sandbox catalog (only our Napier products, skip anything else) ---
  const sandboxProducts = await listAll(SANDBOX, sandboxKey, "/products?include=prices");
  const wanted = sandboxProducts.filter((p) => PRODUCT_NAMES.includes(p.name));
  console.log(`sandbox products in scope: ${wanted.map((p) => p.name).join(", ") || "(none)"}`);

  // --- create/reuse live equivalents ---
  const liveProducts = await listAll(LIVE, liveKey, "/products?include=prices");
  const liveByName = new Map(liveProducts.map((p) => [p.name, p]));
  const mapping = {};

  for (const sp of wanted) {
    const liveName = LIVE_NAME[sp.name] ?? sp.name;
    let lp = liveByName.get(liveName);
    if (!lp) {
      const r = await call(LIVE, liveKey, "/products", {
        method: "POST",
        body: JSON.stringify({
          name: liveName,
          tax_category: sp.tax_category ?? "saas",
          description: sp.description ?? undefined,
        }),
      });
      if (!r.ok) throw new Error(`live product ${liveName} failed ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
      lp = r.body.data;
      console.log(`created live product ${liveName} -> ${lp.id}`);
    } else {
      console.log(`reusing live product ${liveName} -> ${lp.id}`);
    }
    mapping[liveName] = { sandboxProductId: sp.id, liveProductId: lp.id, prices: {} };

    const livePricesByDesc = new Map((lp.prices ?? []).map((p) => [p.description, p]));
    for (const price of sp.prices ?? []) {
      if (!CURRENT_PRICE_IDS.has(price.id)) { console.log(`  skip superseded sandbox price ${price.description} (${price.id})`); continue; }
      const existing = livePricesByDesc.get(price.description);
      if (existing) {
        mapping[liveName].prices[price.description] = { sandbox: price.id, live: existing.id };
        console.log(`  reusing live price "${price.description}" -> ${existing.id}`);
        continue;
      }
      const body = {
        product_id: lp.id,
        description: price.description,
        name: price.name ?? undefined,
        unit_price: price.unit_price,
      };
      if (price.billing_cycle) body.billing_cycle = price.billing_cycle;
      if (price.trial_period) {
        body.trial_period = price.trial_period.unit_price
          ? price.trial_period
          : { interval: price.trial_period.interval, frequency: price.trial_period.frequency };
      }
      if (price.unit_price_overrides?.length) body.unit_price_overrides = price.unit_price_overrides;
      const r = await call(LIVE, liveKey, "/prices", { method: "POST", body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`live price ${price.description} failed ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
      mapping[liveName].prices[price.description] = { sandbox: price.id, live: r.body.data.id };
      console.log(`  created live price "${price.description}" -> ${r.body.data.id}`);
    }
  }

  // --- live client token (publishable; stored, not printed in full) ---
  const tok = await call(LIVE, liveKey, "/client-tokens", {
    method: "POST",
    body: JSON.stringify({ name: "Napier live checkout" }),
  });
  if (tok.ok && tok.body?.data?.token) {
    storeVar("PADDLE_LIVE_CLIENT_TOKEN", tok.body.data.token);
    console.log(`live client token created and stored in .dev.vars (len ${tok.body.data.token.length})`);
  } else {
    console.log(`live client token: create manually in Paddle > Settings > Authentication (status ${tok.status})`);
  }

  // --- live notification destination (permanent infrastructure) ---
  const destinations = await listAll(LIVE, liveKey, "/notification-settings");
  let dest = destinations.find((d) => d.destination === WEBHOOK_URL);
  if (!dest) {
    const r = await call(LIVE, liveKey, "/notification-settings", {
      method: "POST",
      body: JSON.stringify({
        description: "Napier fulfillment webhook (live)",
        type: "url",
        destination: WEBHOOK_URL,
        traffic_source: "platform",
        subscribed_events: [
          "subscription.created", "subscription.updated", "subscription.canceled",
          "customer.created", "customer.updated", "transaction.completed",
        ],
      }),
    });
    if (!r.ok) {
      console.log(`WARNING: live destination creation failed ${r.status} — create it under Events > Notifications (needs notification_setting.write).`);
    } else {
      dest = r.body.data;
      console.log(`created live destination -> ${dest.id}`);
    }
  } else {
    console.log(`reusing live destination -> ${dest.id}`);
  }
  if (dest?.endpoint_secret_key) {
    storeVar("PADDLE_LIVE_WEBHOOK_SECRET", dest.endpoint_secret_key);
    console.log("live webhook signing secret stored in .dev.vars (not printed)");
  }

  if (setCheckoutUrl) {
    const r = await call(LIVE, liveKey, "/settings/checkout-url", {
      method: "PATCH",
      body: JSON.stringify({ default_url: WEBHOOK_URL.replace("/api/paddle/webhook", "/membership") }),
    });
    console.log(`PATCH checkout-url -> ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    if (!r.ok) console.log("Set it manually under Checkout > Checkout settings once the domain is approved (needs checkout_settings.write).");
  } else {
    console.log("Skipped checkout-url: re-run with --set-checkout-url after domain approval, or set it under Checkout > Checkout settings.");
  }

  const out = join(root, "scripts", "paddle", "paddle-live-catalog.json");
  writeFileSync(out, JSON.stringify(mapping, null, 2));
  console.log("\n=== OLD -> NEW ID MAPPING ===");
  console.log(JSON.stringify(mapping, null, 2));
  console.log(`saved to ${out}`);
  console.log("Next: send me this mapping (IDs only) and I will swap the code + Worker env to live — do not deploy live checkout to customers until domain approval + verification pass.");
}

main().catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
