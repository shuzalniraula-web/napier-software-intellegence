/**
 * Napier pricing tiers — edit price IDs here when the catalog changes.
 *
 * Sandbox catalog (scripts/paddle/seed-catalog.mjs + seed-pro-and-settings.mjs):
 *   Starter = Napier Max prices   ($10/mo, $108/yr)
 *   Pro     = Napier Pro prices   ($49/mo, $529.20/yr)
 *   Advanced= Napier Team prices  ($250/mo, $2,700/yr)
 * All recurring prices carry a free 7-day trial and GB/IE/AU overrides.
 * Sandbox and live have completely separate price IDs — never mix them.
 */
export interface Tier {
  name: "Starter" | "Pro" | "Advanced";
  description: string;
  features: string[];
  featured?: boolean;
  /** Sandbox price IDs (what the live site uses today). */
  priceId: { month: string; year: string };
  /** Live price IDs — filled by scripts/paddle/migrate-to-live.mjs output. */
  livePriceId?: { month: string; year: string };
}

/** Pick the price ID for an environment; fail loudly if live IDs are missing. */
export function priceIdForEnvironment(
  tier: Tier,
  environment: "sandbox" | "production",
  frequency: "month" | "year",
): string {
  if (environment === "production") {
    const live = tier.livePriceId?.[frequency];
    if (!live) {
      throw new Error(
        `Live price ID missing for ${tier.name} (${frequency}). Run scripts/paddle/migrate-to-live.mjs first.`,
      );
    }
    return live;
  }
  return tier.priceId[frequency];
}

export const PRICING_TIERS: Tier[] = [
  {
    name: "Starter",
    description: "Meet Napier.",
    features: [
      "Up to 2 connected repositories",
      "Full system graph",
      "Blast radius on every change",
    ],
    priceId: {
      // $9.99/mo (supersedes the original $10.00 prices, which remain in the
      // catalog untouched) and $107.89/yr.
      month: "pri_01mb8gs3k83wcwhfm3jm5p3jt2",
      year: "pri_01mb8gs40ghspxyvzbrn2ytb21",
    },
    livePriceId: {
      month: "pri_01mb8zj2tnqzm1d17pwxge0j3a",
      year: "pri_01mb8zj2j91ysjed4mxysr5e4f",
    },
  },
  {
    name: "Pro",
    description: "For serious builders.",
    features: [
      "10 repositories, one system",
      "6 months of legacy history",
      "Know before you write a line",
      "Outcome scorecard",
    ],
    featured: true,
    priceId: {
      month: "pri_01mb8ejc6kw4318xq2vtjyzs66",
      year: "pri_01mb8ejcf97k2azdksreygqp6k",
    },
    livePriceId: {
      month: "pri_01mb8zj14j6npd2an666fx3trj",
      year: "pri_01mb8zj0w6dq50tq6bee9fs4v2",
    },
  },
  {
    name: "Advanced",
    description: "For the whole company.",
    features: [
      "Unlimited members — one flat price",
      "1 year of legacy understanding",
      "Every feature, unlocked",
      "Priority support, real humans",
    ],
    priceId: {
      // Corrected $250/mo price (the first Team monthly price was created at
      // "250000" = $2,500 and has been archived).
      month: "pri_01mb8exgs3dgjy0yda3p40kwmw",
      year: "pri_01mb66003w2121hetmqjvxq9a1",
    },
    livePriceId: {
      month: "pri_01mb8zj1q04y6se8qzqd5qx0c9",
      year: "pri_01mb8zj1zc288j60rfxcb0pghp",
    },
  },
];

export type PaddleEnvironment = "sandbox" | "production";

export type PaddlePublicConfig = {
  token: string;
  environment: PaddleEnvironment;
  /** Only a real ISO country code — never a sentinel like "OTHERS"/"XX". */
  countryCode?: string;
  email?: string;
  /** Signed-in user's Paddle customer ID (Retain pwCustomer) — server-resolved. */
  paddleCustomerId?: string;
};

/**
 * Resolve the public (browser-safe) Paddle config from server env.
 * Fails loudly when env vars are missing/invalid — never silently defaults,
 * so the site can never accidentally run against the wrong Paddle account.
 * Country sentinels ("XX" from CDNs, "OTHERS" app-side) are dropped here:
 * Paddle auto-detects location from IP when no country is passed.
 */
export function resolvePaddlePublicConfig(
  env: Record<string, string | undefined>,
  countryHeader: string | null | undefined,
  email?: string | null,
  paddleCustomerId?: string | null,
): PaddlePublicConfig {
  const token = env["PADDLE_CLIENT_TOKEN"]?.trim() ?? "";
  const environment = env["PADDLE_ENVIRONMENT"]?.trim() ?? "";
  if (!token || !environment) {
    throw new Error(
      "Paddle is not configured: set PADDLE_CLIENT_TOKEN and PADDLE_ENVIRONMENT (see .env.example).",
    );
  }
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error(`Invalid PADDLE_ENVIRONMENT "${environment}": expected "sandbox" or "production".`);
  }
  const rawCountry = (countryHeader ?? "").trim().toUpperCase();
  const countryCode =
    /^[A-Z]{2}$/.test(rawCountry) && rawCountry !== "XX" && rawCountry !== "OTHERS"
      ? rawCountry
      : undefined;
  const cleanEmail = email?.trim() ? email.trim() : undefined;
  const cleanCustomerId = paddleCustomerId?.trim() ? paddleCustomerId.trim() : undefined;
  return {
    token,
    environment,
    ...(countryCode ? { countryCode } : {}),
    ...(cleanEmail ? { email: cleanEmail } : {}),
    ...(cleanCustomerId ? { paddleCustomerId: cleanCustomerId } : {}),
  };
}
