import { createFileRoute } from "@tanstack/react-router";
import { getProvider } from "@/lib/providers";
import {
  currentUserId,
  definitionFor,
  deleteUserKey,
  isAiProvider,
  loadUserKey,
  saveUserKey,
  testProviderKey,
  AiKeyError,
} from "@/lib/byok.server";

function unauthorized() {
  return Response.json(
    { error: "Connect your GitHub organization first so we can store your key securely." },
    { status: 401 },
  );
}

export const Route = createFileRoute("/api/ai/key")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = await currentUserId(request);
        if (!userId) return unauthorized();
        const key = await loadUserKey(userId);
        const definition = key ? getProvider(key.provider) : null;
        return Response.json({
          configured: Boolean(key),
          provider: key?.provider ?? null,
          label: definition?.label ?? null,
          // A local runtime is saved with a sealed empty key, so report no key
          // rather than a fake suffix the UI would render as "ends in local".
          last4: key && key.apiKey ? key.last4 : null,
          baseUrl: key?.apiBaseUrl ?? null,
          model: key?.model ?? null,
          local: key?.local ?? false,
          protocol: key?.protocol ?? null,
        });
      },
      POST: async ({ request }) => {
        const userId = await currentUserId(request);
        if (!userId) return unauthorized();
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
          if (!definition.keyOptional && apiKey.length < 12)
            return Response.json({ error: "That key looks incomplete." }, { status: 400 });

          // The Worker cannot reach a laptop's loopback or LAN address, so a
          // local runtime is verified in the browser before it is saved here.
          if (!definition.local)
            await testProviderKey(definition.id, apiKey, apiBaseUrl, model);

          await saveUserKey(userId, definition.id, apiKey, apiBaseUrl, model);
          return Response.json({
            ok: true,
            provider: definition.id,
            last4: apiKey ? apiKey.slice(-4) : null,
          });
        } catch (error) {
          const status = error instanceof AiKeyError ? error.status : 400;
          const message =
            error instanceof Error ? error.message : "Could not save your key. Please try again.";
          return Response.json({ error: message }, { status });
        }
      },
      DELETE: async ({ request }) => {
        const userId = await currentUserId(request);
        if (!userId) return unauthorized();
        await deleteUserKey(userId);
        return Response.json({ ok: true });
      },
    },
  },
});
