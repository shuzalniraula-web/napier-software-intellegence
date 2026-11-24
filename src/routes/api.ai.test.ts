import { createFileRoute } from "@tanstack/react-router";
import { AiKeyError, definitionFor, isAiProvider, testProviderKey } from "@/lib/byok.server";

export const Route = createFileRoute("/api/ai/test")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = (await request.json()) as Record<string, unknown>;
          const provider = body["provider"];
          const apiKey = typeof body["apiKey"] === "string" ? body["apiKey"].trim() : "";
          const apiBaseUrl =
            typeof body["apiBaseUrl"] === "string" ? body["apiBaseUrl"].trim() : "";
          const model = typeof body["model"] === "string" ? body["model"].trim() : "";
          if (!isAiProvider(provider))
            return Response.json({ error: "Choose a supported AI provider." }, { status: 400 });

          const definition = definitionFor(provider);
          // The browser has already verified a local runtime directly; telling
          // the server to try would only produce a confusing timeout.
          if (definition.local)
            return Response.json({ ok: true, local: true, provider: definition.id });

          if (!definition.keyOptional && !apiKey)
            return Response.json({ error: "Enter your API key first." }, { status: 400 });

          await testProviderKey(definition.id, apiKey, apiBaseUrl, model);
          return Response.json({ ok: true, provider: definition.id });
        } catch (error) {
          const status = error instanceof AiKeyError ? error.status : 400;
          const message = error instanceof Error ? error.message : "Key validation failed.";
          return Response.json({ error: message }, { status });
        }
      },
    },
  },
});
