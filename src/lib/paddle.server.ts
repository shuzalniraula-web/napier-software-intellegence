import { Environment, Paddle } from "@paddle/paddle-node-sdk";

/**
 * Server-side Paddle client + fulfillment mapping helpers.
 *
 * Env (fail loudly — never silently default to an environment):
 *   PADDLE_API_KEY       server API key (never exposed to the client)
 *   PADDLE_ENVIRONMENT   "sandbox" | "production"
 *   PADDLE_WEBHOOK_SECRET notification signing secret (webhook route only)
 */

export function paddleEnvironmentFromEnv(
  env: Record<string, string | undefined>,
): Environment {
  const value = env["PADDLE_ENVIRONMENT"]?.trim();
  if (value === "sandbox") return Environment.sandbox;
  if (value === "production") return Environment.production;
  throw new Error(
    'PADDLE_ENVIRONMENT must be "sandbox" or "production" (see .env.example).',
  );
}

export function getPaddleServer(
  env: Record<string, string | undefined> = process.env,
): Paddle {
  const apiKey = env["PADDLE_API_KEY"]?.trim() ?? "";
  if (!apiKey) {
    throw new Error("PADDLE_API_KEY is not configured (see .env.example).");
  }
  return new Paddle(apiKey, { environment: paddleEnvironmentFromEnv(env) });
}

/**
 * Access rule: only `active` and `trialing` grant paid access.
 * A scheduled_change (e.g. cancel-at-period-end) never revokes by itself —
 * status stays active/trialing until Paddle reports `canceled`.
 * `paused` / `past_due` do not grant access.
 */
export function grantsPaidAccess(status: string | null | undefined): boolean {
  return status === "active" || status === "trialing";
}

export type CustomerRow = {
  customer_id: string;
  email: string;
  updated_at: string;
};

export type SubscriptionRow = {
  subscription_id: string;
  customer_id: string;
  status: string;
  price_id: string;
  product_id: string;
  scheduled_change_action: string | null;
  scheduled_change_at: string | null;
  updated_at: string;
};

type Rec = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function mapCustomerRow(data: Rec, nowIso: string): CustomerRow {
  return {
    customer_id: str(data["id"]),
    email: str(data["email"]),
    updated_at: nowIso,
  };
}

export function mapSubscriptionRow(data: Rec, nowIso: string): SubscriptionRow {
  const items = Array.isArray(data["items"]) ? (data["items"] as Rec[]) : [];
  const price = (items[0]?.["price"] ?? {}) as Rec;
  const scheduled = (data["scheduled_change"] ?? null) as Rec | null;
  return {
    subscription_id: str(data["id"]),
    customer_id: str(data["customer_id"]),
    status: str(data["status"]) || "unknown",
    price_id: str(price["id"]),
    product_id: str(price["product_id"]),
    scheduled_change_action:
      scheduled && typeof scheduled["action"] === "string" ? scheduled["action"] : null,
    scheduled_change_at:
      scheduled && typeof scheduled["effective_at"] === "string"
        ? scheduled["effective_at"]
        : null,
    updated_at: nowIso,
  };
}
