import { createFileRoute } from "@tanstack/react-router";
import { AiKeyError, currentUserId, definitionFor, isAiProvider, listProviderModels } from "@/lib/byok.server";

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin === new URL(request.url).origin;
    } catch {
      return false;
    }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export const Route = createFileRoute("/api/ai/models")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!sameOrigin(request))
          return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
        const userId = await currentUserId(request);
        if (!userId)
          return Response.json({ error: "Connect your organization first." }, { status: 401 });

        try {
          const body = (await request.json()) as Record<string, unknown>;
          const provider = body["provider"];
          const apiKey = typeof body["apiKey"] === "string" ? body["apiKey"].trim() : "";
          const apiBaseUrl =
            typeof body["apiBaseUrl"] === "string" ? body["apiBaseUrl"].trim() : "";
          if (!isAiProvider(provider))
            return Response.json({ error: "Choose a supported AI provider." }, { status: 400 });

          const definition = definitionFor(provider);
          if (definition.local)
            return Response.json(
              { error: "Local models are listed from your browser." },
              { status: 400 },
            );

          const models = await listProviderModels(definition.id, apiKey, apiBaseUrl);
          return Response.json({ models });
        } catch (error) {
          const status = error instanceof AiKeyError ? error.status : 400;
          const message =
            error instanceof Error ? error.message : "Could not list models for this provider.";
          return Response.json({ error: message }, { status });
        }
      },
    },
  },
});
