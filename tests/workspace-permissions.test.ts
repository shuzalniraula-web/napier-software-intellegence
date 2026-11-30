import { describe, expect, test } from "bun:test";
import {
  defaultAllowed,
  evaluatePermission,
  type PermissionGrant,
} from "../src/lib/workspace-permissions";

const grant = (overrides: Partial<PermissionGrant> = {}): PermissionGrant => ({
  id: "g1",
  github_user_id: "42",
  action: "draft",
  repository: null,
  path: null,
  effect: "allow",
  created_at: "2026-12-01T00:00:00Z",
  ...overrides,
});

describe("finer workspace permissions", () => {
  test("role defaults are safe", () => {
    expect(defaultAllowed("owner", "manage_members")).toBe(true);
    expect(defaultAllowed("mid_engineer", "manage_policy")).toBe(false);
    expect(defaultAllowed("member", "read")).toBe(true);
    expect(defaultAllowed("junior_engineer", "draft")).toBe(true);
  });

  test("an explicit allow unlocks a blocked action", () => {
    expect(evaluatePermission("member", [grant()], "draft")).toBe(true);
  });

  test("a deny wins over an allow", () => {
    const grants = [grant(), grant({ id: "g2", effect: "deny" })];
    expect(evaluatePermission("owner", grants, "draft")).toBe(false);
  });

  test("path grants scope to a folder", () => {
    const scoped = grant({ repository: "o/r", path: "src/payments" });
    expect(evaluatePermission("member", [scoped], "draft", { repository: "o/r", path: "src/payments/retry.ts" })).toBe(true);
    expect(evaluatePermission("member", [scoped], "draft", { repository: "o/r", path: "src/ads/banner.ts" })).toBe(false);
  });
});
