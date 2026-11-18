import { describe, expect, test } from "bun:test";
import {
  assertSameOrigin,
  apiError,
  containsSecretMaterial,
  createInviteToken,
  diffFileContent,
  hashInviteToken,
  isWorkspaceId,
} from "../src/lib/team-workspaces.server";

describe("team workspace security helpers", () => {
  test("accepts UUID workspace identifiers and rejects malformed values", () => {
    expect(isWorkspaceId("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isWorkspaceId("not-a-workspace")).toBe(false);
    expect(isWorkspaceId("550e8400-e29b-41d4-a716-44665544000z")).toBe(false);
  });

  test("creates an opaque invite whose stored digest never equals the link token", () => {
    const { token, tokenHash } = createInviteToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash).not.toBe(token);
    expect(hashInviteToken(token)).toBe(tokenHash);
  });

  test("rejects malformed invite tokens", () => {
    expect(() => hashInviteToken("short")).toThrow("This invite link is invalid.");
  });

  test("detects credential-like source and recomputes a stable draft diff", () => {
    expect(containsSecretMaterial('API_KEY = "not-a-real-key-but-long-enough-12345"')).toBe(true);
    expect(containsSecretMaterial("export function safe() { return true; }")).toBe(false);
    expect(diffFileContent("one\ntwo", "one\nthree", "src/example.ts")).toContain(
      "@@ -2,1 +2,1 @@\n-two\n+three",
    );
  });

  test("allows same-origin requests and rejects cross-origin mutations", () => {
    expect(() =>
      assertSameOrigin(
        new Request("https://nykst.example/api/team", {
          method: "POST",
          headers: { origin: "https://nykst.example", "sec-fetch-site": "same-origin" },
        }),
      ),
    ).not.toThrow();
    expect(() =>
      assertSameOrigin(
        new Request("https://nykst.example/api/team", {
          method: "POST",
          headers: { origin: "https://attacker.example", "sec-fetch-site": "cross-site" },
        }),
      ),
    ).toThrow();
  });

  test("maps workspace validation and resource-limit failures to clear HTTP statuses", async () => {
    expect(apiError(new Error("Only a workspace owner can invite teammates.")).status).toBe(403);
    expect(apiError(new Error("Workspace not found.")).status).toBe(404);
    expect(apiError(new Error("A workspace can contain up to 100 repositories.")).status).toBe(400);
    expect(apiError(new Error("Request body is too large.")).status).toBe(413);
  });
});
