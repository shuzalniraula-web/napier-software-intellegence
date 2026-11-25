import { createFileRoute } from "@tanstack/react-router";
import {
  githubError,
  githubUser,
  ingestGithubRepository,
  json,
  requireGithubToken,
  saveIngestion,
} from "@/lib/integrations/github";

type MappingPayload = Awaited<ReturnType<typeof ingestGithubRepository>>;

function isPayload(value: unknown): value is MappingPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  return (
    payload["provider"] === "github" &&
    Boolean(payload["repository"]) &&
    Array.isArray(payload["files"]) &&
    Boolean(payload["analysis"]) &&
    Boolean(payload["summary"])
  );
}

/** Persists the browser-produced mapping payload. No unzipping or parsing happens here. */
export const Route = createFileRoute("/api/integrations/github/save")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const payload: unknown = await request.json();
          if (!isPayload(payload))
            return json({ error: "Invalid repository mapping payload." }, { status: 400 });
          const user = await githubUser(token);
          const ingestionId = await saveIngestion(user, payload);
          return json({
            ingestionId,
            summary: (payload as unknown as { summary: unknown }).summary,
          });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});
