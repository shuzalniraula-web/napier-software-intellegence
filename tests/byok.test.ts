import { describe, expect, test, beforeEach } from "bun:test";
import {
  AiKeyError,
  definitionFor,
  decryptKey,
  encryptKey,
  isAiProvider,
  resolveBaseUrl,
} from "../src/lib/byok.server";

beforeEach(() => {
  process.env["NAPIER_BYOK_SECRET"] = "test-secret-for-byok-layer";
});

describe("provider validation", () => {
  test("accepts catalog ids and legacy ids, rejects everything else", () => {
    expect(isAiProvider("openai")).toBe(true);
    expect(isAiProvider("ollama")).toBe(true);
    expect(isAiProvider("gemini")).toBe(true); // legacy alias
    expect(isAiProvider("not-a-provider")).toBe(false);
    expect(isAiProvider(null)).toBe(false);
    expect(isAiProvider(7)).toBe(false);
  });

  test("definitionFor returns the catalog entry or throws a 400", () => {
    expect(definitionFor("google-gemini").protocol).toBe("gemini");
    expect(() => definitionFor("nope")).toThrow(AiKeyError);
    try {
      definitionFor("nope");
    } catch (error) {
      expect((error as AiKeyError).status).toBe(400);
    }
  });
});

describe("endpoint safety", () => {
  test("hosted providers must be public https", () => {
    expect(resolveBaseUrl("openai", "https://api.openai.com/v1")).toBe("https://api.openai.com/v1");
    expect(resolveBaseUrl("openai", "https://api.openai.com/v1/")).toBe(
      "https://api.openai.com/v1",
    );
    expect(() => resolveBaseUrl("openai", "http://api.openai.com/v1")).toThrow(AiKeyError);
    expect(() => resolveBaseUrl("openai", "https://localhost:8443/v1")).toThrow(AiKeyError);
    expect(() => resolveBaseUrl("openai", "https://192.168.1.10/v1")).toThrow(AiKeyError);
    expect(() => resolveBaseUrl("openai", "https://api.openai.com:8080/v1")).toThrow(AiKeyError);
    expect(() => resolveBaseUrl("openai", "ftp://api.openai.com/v1")).toThrow(AiKeyError);
  });

  test("endpoints cannot smuggle credentials, queries or fragments", () => {
    expect(() => resolveBaseUrl("openai", "https://user:pass@api.openai.com/v1")).toThrow(
      AiKeyError,
    );
    expect(() => resolveBaseUrl("openai", "https://api.openai.com/v1?x=1")).toThrow(AiKeyError);
    expect(() => resolveBaseUrl("openai", "https://api.openai.com/v1#frag")).toThrow(AiKeyError);
    expect(() => resolveBaseUrl("openai", "not a url")).toThrow(AiKeyError);
    expect(() => resolveBaseUrl("custom", "")).toThrow(AiKeyError);
  });

  test("local runtimes accept loopback and plain http", () => {
    expect(resolveBaseUrl("ollama", "http://localhost:11434")).toBe("http://localhost:11434");
    expect(resolveBaseUrl("ollama", "http://localhost:11434/")).toBe("http://localhost:11434");
    expect(resolveBaseUrl("ollama", "http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434");
    expect(resolveBaseUrl("ollama", "https://gpu-box.lan:11434")).toBe(
      "https://gpu-box.lan:11434",
    );
    // An empty value falls back to the catalog default for that provider.
    expect(resolveBaseUrl("ollama", "")).toBe("http://localhost:11434");
  });
});

describe("key encryption", () => {
  test("round-trips and fails loudly on tampering", () => {
    const stored = encryptKey("sk-super-secret-key");
    expect(stored).not.toContain("sk-super-secret");
    expect(decryptKey(stored)).toBe("sk-super-secret-key");

    const bytes = Buffer.from(stored, "base64");
    bytes[bytes.length - 1] ^= 0xff;
    expect(() => decryptKey(bytes.toString("base64"))).toThrow();
  });

  test("refuses to operate without a configured secret", () => {
    delete process.env["NAPIER_BYOK_SECRET"];
    expect(() => encryptKey("anything")).toThrow();
  });
});
