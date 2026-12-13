import { describe, expect, test } from "bun:test";
import { mintClaudeTicket, verifyClaudeTicket } from "../src/lib/claude-ticket";

describe("claude session tickets", () => {
  test("matches the shared vector with the Rust bridge verifier", () => {
    // secret=test-secret, message="claude-gh-1.1893456000" — the Rust
    // claude_bridge ticket test asserts the same hex digest.
    expect(mintClaudeTicket("test-secret", "claude-gh-1", 1_893_456_000)).toBe(
      "af74db39882906f39481aac15b550e88f0e25020fa9ae3b53494e80068cfd401",
    );
  });

  test("verifies fresh tickets and rejects tampered/expired ones", () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const ticket = mintClaudeTicket("s3cret", "claude-gh-42", exp);
    expect(verifyClaudeTicket("s3cret", "claude-gh-42", exp, ticket)).toBe(true);
    expect(verifyClaudeTicket("s3cret", "claude-gh-42", exp, ticket.slice(0, -1) + "0")).toBe(
      false,
    );
    expect(verifyClaudeTicket("wrong", "claude-gh-42", exp, ticket)).toBe(false);
    const past = Math.floor(Date.now() / 1000) - 10;
    expect(
      verifyClaudeTicket(
        "s3cret",
        "claude-gh-42",
        past,
        mintClaudeTicket("s3cret", "claude-gh-42", past),
      ),
    ).toBe(false);
  });
});
