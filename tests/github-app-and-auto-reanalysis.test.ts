import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import {
  createAppJwt,
  githubAppConfigured,
  normalizePrivateKey,
} from "../src/lib/github-app-auth";
import {
  extractPushTarget,
  shouldAutoReanalyze,
} from "../src/lib/auto-reanalysis.server";

describe("GitHub App configuration", () => {
  test("configured only when both id and private key are present", () => {
    const saved = { ...process.env };
    try {
      delete process.env["GITHUB_APP_ID"];
      delete process.env["GITHUB_APP_PRIVATE_KEY"];
      expect(githubAppConfigured()).toBe(false);
      process.env["GITHUB_APP_ID"] = "12345";
      expect(githubAppConfigured()).toBe(false);
      process.env["GITHUB_APP_PRIVATE_KEY"] = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----";
      expect(githubAppConfigured()).toBe(true);
    } finally {
      for (const k of ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"]) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });

  test("PEM normalization accepts escaped newlines and bare bodies", () => {
    const withEscapes = normalizePrivateKey("-----BEGIN PRIVATE KEY-----\\nQUJD\\n-----END PRIVATE KEY-----");
    expect(withEscapes).toContain("QUJD");
    expect(withEscapes.startsWith("-----BEGIN PRIVATE KEY-----")).toBe(true);
    const bare = normalizePrivateKey("QUJDRA==");
    expect(bare).toContain("QUJDRA==");
  });

  test("app JWT carries the app id as iss and three parts", () => {
    const saved = { ...process.env };
    try {
      const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      process.env["GITHUB_APP_ID"] = "999";
      process.env["GITHUB_APP_PRIVATE_KEY"] = privateKey
        .export({ type: "pkcs8", format: "pem" })
        .toString();
      const jwt = createAppJwt(Date.parse("2026-12-29T00:00:00Z"));
      const parts = jwt.split(".");
      expect(parts.length).toBe(3);
      const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as {
        iss?: string;
        exp?: number;
        iat?: number;
      };
      expect(payload.iss).toBe("999");
      expect(payload.exp! - payload.iat!).toBe(540);
    } finally {
      for (const k of ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"]) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });
});

describe("auto re-analysis decisions", () => {
  const push = (ref: string, after = "abc123") => ({
    ref,
    after,
    repository: { full_name: "owner/repo", default_branch: "main" },
  });

  test("extracts default-branch pushes only", () => {
    expect(extractPushTarget(push("refs/heads/main"))).toMatchObject({
      repository: "owner/repo",
      branch: "main",
      sha: "abc123",
    });
    expect(extractPushTarget(push("refs/tags/v1"))).toBeNull();
    expect(extractPushTarget(push("refs/heads/main", "0000000000000000000000000000000000000000"))).toBeNull();
  });

  test("shouldAutoReanalyze gates branch, zero sha, and burst coalescing", () => {
    const target = extractPushTarget(push("refs/heads/main"))!;
    const now = Date.parse("2026-12-29T12:00:00Z");
    expect(shouldAutoReanalyze(target, null, now)).toBe(true);
    expect(shouldAutoReanalyze(target, new Date(now - 30_000).toISOString(), now)).toBe(false);
    expect(shouldAutoReanalyze(target, new Date(now - 120_000).toISOString(), now)).toBe(true);
    expect(
      shouldAutoReanalyze({ ...target, branch: "feature/x" }, null, now),
    ).toBe(false);
  });
});
