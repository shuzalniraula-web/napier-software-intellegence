import { describe, expect, test } from "bun:test";
import {
  grantsPaidAccess,
  ipv4InCidrs,
  mapCustomerRow,
  mapSubscriptionRow,
  paddleEnvironmentFromEnv,
} from "../src/lib/paddle.server";
import { PRICING_TIERS, priceIdForEnvironment } from "../src/lib/paddle-tiers";

describe("grantsPaidAccess", () => {
  test("active and trialing grant; everything else does not", () => {
    expect(grantsPaidAccess("active")).toBe(true);
    expect(grantsPaidAccess("trialing")).toBe(true);
    expect(grantsPaidAccess("canceled")).toBe(false);
    expect(grantsPaidAccess("paused")).toBe(false);
    expect(grantsPaidAccess("past_due")).toBe(false);
    expect(grantsPaidAccess(null)).toBe(false);
    expect(grantsPaidAccess(undefined)).toBe(false);
  });
});

describe("environment resolution fails loudly", () => {
  test("sandbox and production map; anything else throws", () => {
    expect(String(paddleEnvironmentFromEnv({ PADDLE_ENVIRONMENT: "sandbox" }))).toBeTruthy();
    expect(String(paddleEnvironmentFromEnv({ PADDLE_ENVIRONMENT: "production" }))).toBeTruthy();
    expect(() => paddleEnvironmentFromEnv({})).toThrow(/PADDLE_ENVIRONMENT/);
    expect(() =>
      paddleEnvironmentFromEnv({ PADDLE_ENVIRONMENT: "staging" }),
    ).toThrow(/PADDLE_ENVIRONMENT/);
  });
});

describe("event row mapping", () => {
  const now = "2027-01-01T00:00:00.000Z";

  test("customer row from customer.created/updated", () => {
    expect(mapCustomerRow({ id: "ctm_1", email: "a@b.com" }, now)).toEqual({
      customer_id: "ctm_1",
      email: "a@b.com",
      updated_at: now,
    });
  });

  test("subscription row carries status, price, product and scheduled change", () => {
    const row = mapSubscriptionRow(
      {
        id: "sub_1",
        customer_id: "ctm_1",
        status: "trialing",
        items: [{ price: { id: "pri_1", product_id: "pro_1" } }],
        scheduled_change: { action: "cancel", effective_at: "2027-02-01T00:00:00Z" },
      },
      now,
    );
    expect(row).toEqual({
      subscription_id: "sub_1",
      customer_id: "ctm_1",
      status: "trialing",
      price_id: "pri_1",
      product_id: "pro_1",
      scheduled_change_action: "cancel",
      scheduled_change_at: "2027-02-01T00:00:00Z",
      updated_at: now,
    });
    // A scheduled cancel does not change status — access stays granted.
    expect(grantsPaidAccess(row.status)).toBe(true);
  });
});

describe("environment price selection", () => {
  test("sandbox uses sandbox IDs; production uses live IDs; missing live IDs fail loudly", () => {
    const starter = PRICING_TIERS[0]!;
    expect(priceIdForEnvironment(starter, "sandbox", "month")).toBe(starter.priceId.month);
    expect(priceIdForEnvironment(starter, "production", "month")).toBe(starter.livePriceId?.month);
    expect(() =>
      priceIdForEnvironment({ ...starter, livePriceId: undefined }, "production", "month"),
    ).toThrow(/Live price ID missing/);
  });
});

describe("ipv4InCidrs allowlist matching", () => {
  const cidrs = ["34.237.3.244/32", "52.11.166.252/32", "10.0.0.0/24"];
  test("exact /32 and CIDR range matches, strangers rejected", () => {
    expect(ipv4InCidrs("34.237.3.244", cidrs)).toBe(true);
    expect(ipv4InCidrs("10.0.0.55", cidrs)).toBe(true);
    expect(ipv4InCidrs("8.8.8.8", cidrs)).toBe(false);
    expect(ipv4InCidrs("not-an-ip", cidrs)).toBe(false);
  });
});
