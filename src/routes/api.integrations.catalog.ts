import { createFileRoute } from "@tanstack/react-router";
import {
  connectTokenConnector,
  disconnectTokenConnector,
} from "@/lib/connectors/catalog.server";
import { githubError, githubUser, json, requireGithubToken } from "@/lib/integrations/github";

/**
 * POST   /api/integrations/catalog { provider, values }  -> probe + store
 * DELETE /api/integrations/catalog?provider=datadog      -> disconnect
 * Credentials are verified against the provider's real API before saving
 * and stored AES-encrypted (integration_connections.secrets).
 */
export const Route = createFileRoute("/api/integrations/catalog")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const user = await githubUser(requireGithubToken(request));
          const body = (await request.json().catch(() => null)) as {
            provider?: unknown;
            values?: Record<string, unknown>;
          } | null;
          const provider = typeof body?.provider === "string" ? body.provider : "";
          const result = await connectTokenConnector(String(user.id), provider, body?.values ?? {});
          return json({ connected: true, ...result });
        } catch (error) {
          if (error instanceof Error && /Unknown connector|Missing |rejected|Verified with/.test(error.message))
            return json({ error: error.message }, { status: 400 });
          return githubError(error);
        }
      },
      DELETE: async ({ request }) => {
        try {
          const user = await githubUser(requireGithubToken(request));
          const provider = new URL(request.url).searchParams.get("provider") ?? "";
          await disconnectTokenConnector(String(user.id), provider);
          return json({ disconnected: true });
        } catch (error) {
          if (error instanceof Error && /Unknown connector/.test(error.message))
            return json({ error: error.message }, { status: 400 });
          return githubError(error);
        }
      },
    },
  },
});
