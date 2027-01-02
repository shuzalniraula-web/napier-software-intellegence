import { createFileRoute } from "@tanstack/react-router";
import {
  githubError,
  ingestGithubRepository,
  json,
  requireGithubToken,
  saveIngestion,
} from "@/lib/integrations/github";
import { persistNormalizedSnapshot } from "@/lib/snapshot-store.server";

export const Route = createFileRoute("/api/integrations/github/ingest")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const body = (await request.json()) as { owner?: string; repo?: string };
          if (!body.owner || !body.repo)
            return json({ error: "Repository owner and name are required." }, { status: 400 });
          const payload = await ingestGithubRepository(token, body.owner, body.repo);
          const user = await (await import("@/lib/integrations/github")).githubUser(token);
          const ingestionId = await saveIngestion(user, payload);
          // Dual-write: normalized per-file tables alongside the blob.
          // Non-fatal until Phase 3 readers flip — failures are logged with
          // the scope so a missing migration is visible, never silent.
          let snapshotRows: { files: number; edges: number; symbols: number } | null = null;
          try {
            const analysis = payload.analysis as Parameters<typeof persistNormalizedSnapshot>[1];
            const baseSha = String(
              (analysis as { ref?: unknown })?.ref ?? payload.repository?.default_branch ?? "unknown",
            );
            snapshotRows = await persistNormalizedSnapshot(
              {
                tenantId: String(user.id),
                repoFullName: payload.repository.full_name,
                baseSha,
              },
              analysis,
            );
          } catch (snapshotError) {
            console.error(
              "normalized snapshot dual-write failed (blob ingestion unaffected):",
              snapshotError,
            );
          }
          return json({ ingestionId, snapshotRows, ...payload });
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});
