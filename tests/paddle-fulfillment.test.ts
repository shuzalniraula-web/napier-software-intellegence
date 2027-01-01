import { describe, expect, test } from "bun:test";
import {
  grantsPaidAccess,
  mapCustomerRow,
  mapSubscriptionRow,
  paddleEnvironmentFromEnv,
} from "../src/lib/paddle.server";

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
