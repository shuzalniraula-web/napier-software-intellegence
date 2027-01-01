import { describe, expect, test } from "bun:test";
import {
  PRICING_TIERS,
  resolvePaddlePublicConfig,
} from "../src/lib/paddle-tiers";

describe("pricing tiers", () => {
  test("three tiers with monthly+yearly sandbox price ids", () => {
    expect(PRICING_TIERS.map((t) => t.name)).toEqual(["Starter", "Pro", "Advanced"]);
    for (const tier of PRICING_TIERS) {
      expect(tier.priceId.month).toMatch(/^pri_[a-z0-9]+$/);
      expect(tier.priceId.year).toMatch(/^pri_[a-z0-9]+$/);
      expect(tier.features.length).toBeGreaterThan(0);
    }
    expect(PRICING_TIERS.find((t) => t.featured)?.name).toBe("Pro");
  });
});

describe("resolvePaddlePublicConfig", () => {
  const env = { PADDLE_CLIENT_TOKEN: "test_abc", PADDLE_ENVIRONMENT: "sandbox" };

  test("passes a real country code through", () => {
    const cfg = resolvePaddlePublicConfig(env, "GB", "a@b.com");
    expect(cfg).toEqual({
      token: "test_abc",
      environment: "sandbox",
      countryCode: "GB",
      email: "a@b.com",
    });
  });

  test("drops sentinels (XX / OTHERS) so Paddle auto-detects from IP", () => {
    expect(resolvePaddlePublicConfig(env, "XX").countryCode).toBeUndefined();
    expect(resolvePaddlePublicConfig(env, "OTHERS").countryCode).toBeUndefined();
    expect(resolvePaddlePublicConfig(env, null).countryCode).toBeUndefined();
  });

  test("fails loudly when env vars are missing or invalid", () => {
    expect(() => resolvePaddlePublicConfig({}, "GB")).toThrow(/not configured/);
    expect(() =>
      resolvePaddlePublicConfig(
        { PADDLE_CLIENT_TOKEN: "test_x", PADDLE_ENVIRONMENT: "staging" },
        "GB",
      ),
    ).toThrow(/Invalid PADDLE_ENVIRONMENT/);
  });
});
