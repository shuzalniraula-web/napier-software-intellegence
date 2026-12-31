import { describe, expect, test } from "bun:test";
import { PADDLE_ANNUAL_PRICE_IDS, PADDLE_PRICE_IDS } from "../src/lib/paddle";
import { PADDLE_CLIENT_TOKEN, PADDLE_ENVIRONMENT } from "../src/lib/paddle-config.generated";

describe("paddle checkout config", () => {
  test("every tier maps to a sandbox price id", () => {
    expect(PADDLE_PRICE_IDS.outcome).toMatch(/^pri_[a-z0-9]+$/);
    expect(PADDLE_PRICE_IDS.ultra).toMatch(/^pri_[a-z0-9]+$/);
    expect(PADDLE_PRICE_IDS.golden).toMatch(/^pri_[a-z0-9]+$/);
    expect(PADDLE_ANNUAL_PRICE_IDS.outcome).toMatch(/^pri_[a-z0-9]+$/);
    expect(PADDLE_ANNUAL_PRICE_IDS.ultra).toMatch(/^pri_[a-z0-9]+$/);
  });

  test("sandbox environment with a test client token", () => {
    expect(PADDLE_ENVIRONMENT).toBe("sandbox");
    expect(PADDLE_CLIENT_TOKEN.startsWith("test_")).toBe(true);
  });
});
