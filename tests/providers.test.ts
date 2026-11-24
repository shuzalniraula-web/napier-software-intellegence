import { describe, expect, test } from "bun:test";
import {
  PROVIDER_CATALOG,
  buildChatRequest,
  buildListRequest,
  getProvider,
  isProviderId,
  parseChatResponse,
  parseModelList,
  resolveProviderId,
  searchProviders,
} from "../src/lib/providers";
import { systemForMode, NAVIGATOR_SYSTEM, CODE_SYSTEM } from "../src/lib/ai-prompts";

describe("provider catalog", () => {
  test("ships a broad catalog with unique ids", () => {
    expect(PROVIDER_CATALOG.length).toBeGreaterThanOrEqual(70);
    const ids = PROVIDER_CATALOG.map((provider) => provider.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("every provider is well formed", () => {
    for (const provider of PROVIDER_CATALOG) {
      expect(provider.label.length).toBeGreaterThan(0);
      expect(provider.defaultModel.length).toBeGreaterThan(0);
      expect(provider.protocol === "openai" || provider.protocol === "anthropic" ||
        provider.protocol === "gemini" || provider.protocol === "ollama").toBe(true);
      if (provider.baseUrl) {
        if (provider.local) expect(provider.baseUrl.startsWith("http")).toBe(true);
        else expect(provider.baseUrl.startsWith("https://")).toBe(true);
      }
      // When a model list is supplied, the default must be one of them.
      if (provider.models.length > 0)
        expect(provider.models).toContain(provider.defaultModel);
    }
  });

  test("local runtimes are marked local and keyless", () => {
    const ollama = getProvider("ollama");
    expect(ollama?.local).toBe(true);
    expect(ollama?.keyOptional).toBe(true);
    expect(getProvider("openai")?.local).toBe(false);
    expect(getProvider("openai")?.keyOptional).toBe(false);
  });

  test("legacy ids saved before the catalog still resolve", () => {
    expect(resolveProviderId("gemini")).toBe("google-gemini");
    expect(resolveProviderId("custom")).toBe("custom");
    expect(resolveProviderId("openai")).toBe("openai");
    expect(resolveProviderId("definitely-not-a-provider")).toBeNull();
    expect(isProviderId("anthropic")).toBe(true);
    expect(isProviderId(42)).toBe(false);
  });

  test("search matches labels, ids and model names", () => {
    expect(searchProviders("").length).toBe(PROVIDER_CATALOG.length);
    expect(searchProviders("ollama").map((provider) => provider.id)).toContain("ollama");
    expect(searchProviders("groq").map((provider) => provider.id)).toContain("groq");
    expect(searchProviders("llama-3.3-70b").length).toBeGreaterThan(0);
    expect(searchProviders("no-such-provider-xyz")).toHaveLength(0);
  });
});

describe("chat request building", () => {
  const args = { model: "test-model", system: "sys", prompt: "hello" };

  test("openai-compatible endpoints POST to /chat/completions", () => {
    const request = buildChatRequest({
      ...args,
      baseUrl: "https://api.openai.com/v1",
      protocol: "openai",
      apiKey: "sk-test",
    });
    expect(request.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(request.headers["authorization"]).toBe("Bearer sk-test");
    const body = request.body as { model: string; messages: { role: string }[] };
    expect(body.model).toBe("test-model");
    expect(body.messages[0]?.role).toBe("system");
    expect(body.messages[1]?.role).toBe("user");
  });

  test("openai-compatible endpoints omit auth when no key is given", () => {
    const request = buildChatRequest({
      ...args,
      baseUrl: "http://localhost:11434/v1",
      protocol: "openai",
    });
    expect(request.headers["authorization"]).toBeUndefined();
  });

  test("anthropic endpoints use /v1/messages without doubling /v1", () => {
    for (const baseUrl of ["https://api.anthropic.com", "https://api.anthropic.com/v1"]) {
      const request = buildChatRequest({
        ...args,
        baseUrl,
        protocol: "anthropic",
        apiKey: "sk-ant-test",
      });
      expect(request.url).toBe("https://api.anthropic.com/v1/messages");
      expect(request.headers["x-api-key"]).toBe("sk-ant-test");
      expect(request.headers["anthropic-version"]).toBe("2023-06-01");
      const body = request.body as { system: string };
      expect(body.system).toBe("sys");
    }
  });

  test("gemini endpoints target :generateContent with a system instruction", () => {
    const request = buildChatRequest({
      ...args,
      baseUrl: "https://generativelanguage.googleapis.com",
      protocol: "gemini",
      apiKey: "AIza-test",
    });
    expect(request.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent",
    );
    expect(request.headers["x-goog-api-key"]).toBe("AIza-test");
    const body = request.body as { systemInstruction: { parts: { text: string }[] } };
    expect(body.systemInstruction.parts[0]?.text).toBe("sys");
  });

  test("ollama endpoints POST to /api/chat", () => {
    const request = buildChatRequest({
      ...args,
      baseUrl: "http://localhost:11434",
      protocol: "ollama",
    });
    expect(request.url).toBe("http://localhost:11434/api/chat");
    const body = request.body as { stream: boolean; messages: { role: string }[] };
    expect(body.stream).toBe(false);
    expect(body.messages[0]?.role).toBe("system");
  });

  test("trailing slashes never produce double slashes", () => {
    const request = buildChatRequest({
      ...args,
      baseUrl: "https://openrouter.ai/api/v1/",
      protocol: "openai",
      apiKey: "sk-or-v1-test",
    });
    expect(request.url).toBe("https://openrouter.ai/api/v1/chat/completions");
  });
});

describe("chat response parsing", () => {
  test("reads each protocol's differently shaped reply", () => {
    expect(
      parseChatResponse("openai", { choices: [{ message: { content: " from openai " } }] }),
    ).toBe("from openai");
    expect(parseChatResponse("anthropic", { content: [{ text: "from anthropic" }] })).toBe(
      "from anthropic",
    );
    expect(
      parseChatResponse("gemini", {
        candidates: [{ content: { parts: [{ text: "from gemini" }] } }],
      }),
    ).toBe("from gemini");
    expect(parseChatResponse("ollama", { message: { content: "from ollama" } })).toBe(
      "from ollama",
    );
  });

  test("supports content-part arrays and empty payloads", () => {
    expect(
      parseChatResponse("openai", {
        choices: [{ message: { content: [{ type: "text", text: "part one" }, "part two"] } }],
      }),
    ).toBe("part onepart two");
    expect(parseChatResponse("openai", {})).toBe("");
    expect(parseChatResponse("anthropic", null)).toBe("");
  });
});

describe("model discovery", () => {
  test("builds the right listing URL per protocol", () => {
    expect(buildListRequest({ baseUrl: "https://api.openai.com/v1", protocol: "openai" }).url).toBe(
      "https://api.openai.com/v1/models",
    );
    expect(
      buildListRequest({ baseUrl: "https://api.anthropic.com", protocol: "anthropic" }).url,
    ).toBe("https://api.anthropic.com/v1/models");
    expect(
      buildListRequest({ baseUrl: "https://generativelanguage.googleapis.com", protocol: "gemini" })
        .url,
    ).toBe("https://generativelanguage.googleapis.com/v1beta/models");
    expect(buildListRequest({ baseUrl: "http://localhost:11434", protocol: "ollama" }).url).toBe(
      "http://localhost:11434/api/tags",
    );
  });

  test("parses and sorts model ids from each payload shape", () => {
    expect(
      parseModelList("openai", { data: [{ id: "b-model" }, { id: "a-model" }, { id: "a-model" }] }),
    ).toEqual(["a-model", "b-model"]);
    expect(parseModelList("ollama", { models: [{ name: "llama3.2" }, { model: "qwen2.5" }] })).toEqual([
      "llama3.2",
      "qwen2.5",
    ]);
    expect(
      parseModelList("gemini", { models: [{ name: "models/gemini-pro" }, { name: "gemini-flash" }] }),
    ).toEqual(["gemini-flash", "gemini-pro"]);
    expect(parseModelList("openai", {})).toEqual([]);
  });
});

describe("shared system prompts", () => {
  test("navigator and code modes get distinct instructions", () => {
    expect(systemForMode("navigator")).toBe(NAVIGATOR_SYSTEM);
    expect(systemForMode("code")).toBe(CODE_SYSTEM);
    expect(NAVIGATOR_SYSTEM).not.toBe(CODE_SYSTEM);
    expect(NAVIGATOR_SYSTEM).toContain("evidence");
    expect(CODE_SYSTEM).toContain("TypeScript");
  });
});
