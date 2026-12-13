import { describe, expect, test } from "bun:test";
import { parseChatUsage } from "../src/lib/providers";

describe("parseChatUsage (real provider-reported tokens only)", () => {
  test("reads OpenAI-shaped usage", () => {
    expect(
      parseChatUsage("openai", { usage: { prompt_tokens: 120, completion_tokens: 45 } }),
    ).toEqual({ inputTokens: 120, outputTokens: 45 });
  });

  test("reads Anthropic-shaped usage", () => {
    expect(
      parseChatUsage("anthropic", { usage: { input_tokens: 900, output_tokens: 120 } }),
    ).toEqual({ inputTokens: 900, outputTokens: 120 });
  });

  test("reads Gemini usageMetadata", () => {
    expect(
      parseChatUsage("gemini", {
        usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 80 },
      }),
    ).toEqual({ inputTokens: 300, outputTokens: 80 });
  });

  test("reads Ollama counts", () => {
    expect(parseChatUsage("ollama", { prompt_eval_count: 50, eval_count: 20 })).toEqual({
      inputTokens: 50,
      outputTokens: 20,
    });
  });

  test("missing or malformed usage is honestly zero, never estimated", () => {
    expect(parseChatUsage("openai", {})).toEqual({ inputTokens: 0, outputTokens: 0 });
    expect(parseChatUsage("openai", null)).toEqual({ inputTokens: 0, outputTokens: 0 });
    expect(parseChatUsage("anthropic", { usage: { input_tokens: "many" } })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
    });
    expect(parseChatUsage("gemini", { usageMetadata: { promptTokenCount: -5 } })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
    });
  });
});
