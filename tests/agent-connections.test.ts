import { describe, expect, test } from "bun:test";
import {
  AGENT_CREDENTIAL_SPEC,
  AgentConnectionError,
  CONNECTABLE_AGENTS,
  credentialLast4,
  credentialProbeRequest,
  isCodexAuthJson,
  isConnectableAgent,
  isCredentialKind,
  credentialFromByokForAgent,
  credentialFromByokKey,
  openCodeProviderForByok,
  resolveFreeModelCredential,
  validateAgentCredential,
  type StoredAgentCredential,
} from "../src/lib/agent-connections.server";

const stored = (
  agent: StoredAgentCredential["agent"],
  credentialKind: StoredAgentCredential["credentialKind"],
  credential: string,
): StoredAgentCredential => ({ agent, credentialKind, credential, last4: credential.slice(-4) });

describe("connectable agents and credential kinds", () => {
  test("offers claude, codex, cursor, gemini, qwen and opencode", () => {
    expect(CONNECTABLE_AGENTS).toEqual(["claude", "codex", "cursor", "gemini", "qwen", "opencode"]);
    expect(isConnectableAgent("claude")).toBe(true);
    expect(isConnectableAgent("cursor")).toBe(true);
    expect(isConnectableAgent("gemini")).toBe(true);
    expect(isConnectableAgent("qwen")).toBe(true);
    expect(isConnectableAgent("opencode")).toBe(true);
    expect(isConnectableAgent("chatgpt")).toBe(false);
    expect(isCredentialKind("subscription")).toBe(true);
    expect(isCredentialKind("api_key")).toBe(true);
    expect(isCredentialKind("oauth")).toBe(false);
  });

  test("maps each kind to the env var the Rust runner sets", () => {
    expect(AGENT_CREDENTIAL_SPEC.claude.envVar.subscription).toBe("CLAUDE_CODE_OAUTH_TOKEN");
    expect(AGENT_CREDENTIAL_SPEC.claude.envVar.api_key).toBe("ANTHROPIC_API_KEY");
    expect(AGENT_CREDENTIAL_SPEC.codex.envVar.subscription).toBe("CODEX_ACCESS_TOKEN");
    expect(AGENT_CREDENTIAL_SPEC.cursor.envVar.api_key).toBe("CURSOR_API_KEY");
    // Cursor has no subscription-token option for headless runs.
    expect(AGENT_CREDENTIAL_SPEC.cursor.envVar.subscription).toBeNull();
    // OpenCode: provider API key only, no subscription kind.
    expect(AGENT_CREDENTIAL_SPEC.opencode.envVar.subscription).toBeNull();
    expect(AGENT_CREDENTIAL_SPEC.opencode.envVar.api_key).toContain("OPENAI_API_KEY");
  });
});

describe("validateAgentCredential", () => {
  test("accepts a Claude subscription token and API key", () => {
    expect(validateAgentCredential("claude", "subscription", "sk-ant-oat01-token-value")).toBe(
      "sk-ant-oat01-token-value",
    );
    expect(validateAgentCredential("claude", "api_key", "  sk-ant-api-value  ")).toBe(
      "sk-ant-api-value",
    );
  });

  test("rejects whitespace-smuggled or truncated single-token credentials", () => {
    expect(() => validateAgentCredential("claude", "subscription", "has spaces in it")).toThrow(
      AgentConnectionError,
    );
    expect(() => validateAgentCredential("claude", "api_key", "short")).toThrow(
      AgentConnectionError,
    );
    expect(() => validateAgentCredential("codex", "api_key", "")).toThrow(AgentConnectionError);
    expect(() => validateAgentCredential("cursor", "api_key", 42)).toThrow(AgentConnectionError);
  });

  test("cursor subscription is rejected with the honest reason", () => {
    try {
      validateAgentCredential("cursor", "subscription", "some-cursor-token-value");
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AgentConnectionError);
      expect((error as AgentConnectionError).message).toContain("API key");
    }
  });

  test("codex subscription accepts an access token", () => {
    expect(validateAgentCredential("codex", "subscription", "access-token-value-123")).toBe(
      "access-token-value-123",
    );
  });

  test("codex subscription accepts a real ~/.codex/auth.json", () => {
    const authJson = JSON.stringify({
      auth_mode: "chatgpt",
      tokens: { access_token: "tok-1234567890", refresh_token: "ref-1234567890" },
      last_refresh: "2026-12-13T00:00:00Z",
    });
    expect(validateAgentCredential("codex", "subscription", authJson)).toBe(authJson);
    expect(isCodexAuthJson(authJson)).toBe(true);
    expect(credentialLast4(authJson)).toBe("7890");
  });

  test("codex subscription rejects auth.json without a token, and broken JSON", () => {
    expect(() => validateAgentCredential("codex", "subscription", `{"nope":1}`)).toThrow(
      AgentConnectionError,
    );
    try {
      validateAgentCredential("codex", "subscription", "{not json at all");
      throw new Error("should have thrown");
    } catch (error) {
      expect((error as AgentConnectionError).message).toContain("auth.json");
    }
  });

  test("opencode accepts provider-key JSON and rejects bare keys, bad providers, subscriptions", () => {
    const stored = validateAgentCredential(
      "opencode",
      "api_key",
      JSON.stringify({ provider: "Anthropic", key: "sk-ant-api-value" }),
    );
    expect(JSON.parse(stored)).toEqual({ provider: "anthropic", key: "sk-ant-api-value" });
    expect(credentialLast4(stored)).toBe("alue");
    expect(() => validateAgentCredential("opencode", "api_key", "sk-ant-api-value")).toThrow(
      AgentConnectionError,
    );
    // Every offered provider validates (env names per models.dev).
    for (const provider of [
      "anthropic",
      "openai",
      "google",
      "deepseek",
      "openrouter",
      "groq",
      "xai",
      "mistral",
      "moonshotai",
      "alibaba",
      "zai",
      "opencode",
    ]) {
      const stored = validateAgentCredential(
        "opencode",
        "api_key",
        JSON.stringify({ provider, key: `sk-${provider}-value` }),
      );
      expect(JSON.parse(stored).provider).toBe(provider);
    }
    expect(() =>
      validateAgentCredential(
        "opencode",
        "api_key",
        JSON.stringify({ provider: "nowhere-ai", key: "sk-nowhere-value" }),
      ),
    ).toThrow(AgentConnectionError);
    try {
      validateAgentCredential(
        "opencode",
        "subscription",
        JSON.stringify({ provider: "anthropic", key: "sk-ant-api-value" }),
      );
      throw new Error("should have thrown");
    } catch (error) {
      expect((error as AgentConnectionError).message).toContain("Subscription tokens cannot");
    }
  });

  test("opencode-free validates with no key and reports last4=free", () => {
    const freeStored = validateAgentCredential(
      "opencode",
      "api_key",
      JSON.stringify({ provider: "opencode-free", key: "" }),
    );
    expect(JSON.parse(freeStored)).toEqual({
      provider: "opencode-free",
      key: "",
      model: "opencode/big-pickle",
    });
    expect(credentialLast4(freeStored)).toBe("free");
    // Probe for free models is unsupported (verified at run time).
    expect(
      credentialProbeRequest("opencode", stored("opencode", "api_key", freeStored)),
    ).toBeNull();
  });

  test("gemini and qwen accept API keys and reject subscription kinds honestly", () => {
    expect(validateAgentCredential("gemini", "api_key", "AIzaSyFakeKeyValue123")).toBe(
      "AIzaSyFakeKeyValue123",
    );
    expect(validateAgentCredential("qwen", "api_key", "sk-dashscope-value-1")).toBe(
      "sk-dashscope-value-1",
    );
    for (const agent of ["gemini", "qwen"] as const) {
      try {
        validateAgentCredential(agent, "subscription", "some-token-value-123");
        throw new Error("should have thrown");
      } catch (error) {
        expect((error as AgentConnectionError).message).toContain("interactive");
      }
    }
    expect(AGENT_CREDENTIAL_SPEC.gemini.envVar.api_key).toBe("GEMINI_API_KEY");
    expect(AGENT_CREDENTIAL_SPEC.gemini.envVar.subscription).toBeNull();
    expect(AGENT_CREDENTIAL_SPEC.qwen.envVar.subscription).toBeNull();
  });

  test("connection probes hit the real provider key-check endpoints", () => {
    const anthropic = credentialProbeRequest(
      "claude",
      stored("claude", "api_key", "sk-ant-api-value"),
    );
    expect(anthropic?.url).toBe("https://api.anthropic.com/v1/models");
    expect(anthropic?.headers["x-api-key"]).toBe("sk-ant-api-value");

    const openai = credentialProbeRequest("codex", stored("codex", "api_key", "sk-openai-value"));
    expect(openai?.url).toBe("https://api.openai.com/v1/models");
    expect(openai?.headers.authorization).toBe("Bearer sk-openai-value");

    const cursor = credentialProbeRequest("cursor", stored("cursor", "api_key", "cursor-key-1"));
    expect(cursor?.url).toBe("https://api.cursor.com/v0/me");
    expect(
      Buffer.from(cursor!.headers.authorization!.replace("Basic ", ""), "base64").toString(),
    ).toBe("cursor-key-1:");

    const gemini = credentialProbeRequest("gemini", stored("gemini", "api_key", "AIza-key-value"));
    expect(gemini?.url).toContain("generativelanguage.googleapis.com");
    expect(gemini?.headers["x-goog-api-key"]).toBe("AIza-key-value");

    const qwen = credentialProbeRequest("qwen", stored("qwen", "api_key", "sk-dashscope-value"));
    expect(qwen?.url).toBe("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models");

    const deepseek = credentialProbeRequest(
      "opencode",
      stored(
        "opencode",
        "api_key",
        JSON.stringify({ provider: "deepseek", key: "sk-deepseek-value" }),
      ),
    );
    expect(deepseek?.url).toBe("https://api.deepseek.com/models");
    expect(deepseek?.headers.authorization).toBe("Bearer sk-deepseek-value");

    const openrouter = credentialProbeRequest(
      "opencode",
      stored(
        "opencode",
        "api_key",
        JSON.stringify({ provider: "openrouter", key: "sk-or-value-123" }),
      ),
    );
    expect(openrouter?.url).toBe("https://openrouter.ai/api/v1/auth/key");
  });

  test("subscription tokens and endpoint-less providers have no fake probe", () => {
    expect(
      credentialProbeRequest("claude", stored("claude", "subscription", "sk-ant-oat01-token")),
    ).toBeNull();
    expect(
      credentialProbeRequest("codex", stored("codex", "subscription", "access-token-value")),
    ).toBeNull();
    expect(
      credentialProbeRequest(
        "opencode",
        stored("opencode", "api_key", JSON.stringify({ provider: "zai", key: "sk-zai-value-123" })),
      ),
    ).toBeNull();
  });

  test("resolveFreeModelCredential accepts catalog models and defaults everything else", () => {
    expect(JSON.parse(resolveFreeModelCredential("opencode/muse-ember-1.1-free"))).toEqual({
      provider: "opencode-free",
      key: "",
      model: "opencode/muse-ember-1.1-free",
    });
    expect(JSON.parse(resolveFreeModelCredential("opencode/paid-model"))).toEqual({
      provider: "opencode-free",
      key: "",
      model: "opencode/big-pickle",
    });
    expect(JSON.parse(resolveFreeModelCredential(42))).toEqual({
      provider: "opencode-free",
      key: "",
      model: "opencode/big-pickle",
    });
    expect(JSON.parse(resolveFreeModelCredential(undefined))).toEqual({
      provider: "opencode-free",
      key: "",
      model: "opencode/big-pickle",
    });
  });

  test("BYOK keys map onto OpenCode providers for connect-free runs", () => {
    expect(openCodeProviderForByok("deepseek")).toBe("deepseek");
    expect(openCodeProviderForByok("google-gemini")).toBe("google");
    expect(openCodeProviderForByok("moonshot")).toBe("moonshotai");
    expect(openCodeProviderForByok("qwen")).toBe("alibaba");
    expect(openCodeProviderForByok("ollama")).toBeNull();
    expect(openCodeProviderForByok(42)).toBeNull();
    expect(credentialFromByokKey("nvidia", "nvapi-fake-value")).toEqual({
      kind: "api_key",
      value: JSON.stringify({ provider: "nvidia", key: "nvapi-fake-value" }),
    });
    expect(credentialFromByokKey("ollama", "whatever-value")).toBeNull();
    expect(credentialFromByokKey("openai", "")).toBeNull();
    // Standalone CLI agents reuse their matching BYOK key as a plain token.
    expect(credentialFromByokForAgent("claude", "anthropic", "sk-ant-value")).toEqual({
      kind: "api_key",
      value: "sk-ant-value",
    });
    expect(credentialFromByokForAgent("codex", "openai", "sk-openai-value")).toEqual({
      kind: "api_key",
      value: "sk-openai-value",
    });
    expect(credentialFromByokForAgent("gemini", "google-gemini", "AIza-value")).toEqual({
      kind: "api_key",
      value: "AIza-value",
    });
    expect(credentialFromByokForAgent("qwen", "qwen", "sk-dashscope-value")).toEqual({
      kind: "api_key",
      value: "sk-dashscope-value",
    });
    expect(credentialFromByokForAgent("claude", "openai", "sk-openai-value")).toBeNull();
    expect(credentialFromByokForAgent("cursor", "openai", "sk-openai-value")).toBeNull();
  });

  test("last4 comes from the credential tail, never the whole secret", () => {
    expect(credentialLast4("sk-ant-oat01-token-value")).toBe("alue");
    expect(isCodexAuthJson("sk-ant-oat01-token-value")).toBe(false);
  });
});
