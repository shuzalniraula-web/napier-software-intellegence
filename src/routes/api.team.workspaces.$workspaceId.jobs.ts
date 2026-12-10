import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { apiError } from "@/lib/team-workspaces.server";
import {
  getTeamIdentity,
  requireWorkspaceCapability,
} from "@/lib/team-workspaces.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * POST /api/team/workspaces/$workspaceId/jobs
 * Body: { repository: "owner/name" }
 *
 * Enqueues a repository analysis job. The job is recorded in Supabase and
 * processed asynchronously. Returns a jobId the client can poll via GET.
 *
 * GET /api/team/workspaces/$workspaceId/jobs?jobId=xxx
 * Returns the current job state: pending | running | done | failed.
 */

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/jobs")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceCapability(params.workspaceId, identity, "canManageRepositories");

          const body = (await request.json()) as { repository?: string };
          const repository = body.repository?.trim();
          if (!repository) {
            return json({ error: "repository is required." }, { status: 400 });
          }

          const [owner, repo] = repository.split("/");
          if (!owner || !repo) {
            return json({ error: "repository must be owner/name." }, { status: 400 });
          }

          const jobId = crypto.randomUUID();
          const now = new Date().toISOString();

          // Record job in Supabase
          await (supabaseAdmin as any)
            .from("nykst_worker_jobs")
            .insert({
              id: jobId,
              workspace_id: params.workspaceId,
              repository,
              status: "pending",
              attempts: 0,
              created_at: now,
              updated_at: now,
            });

          return json({ jobId, status: "pending", repository });
        } catch (error) {
          return apiError(error);
        }
      },
      GET: async ({ request }) => {
        try {
          const { identity } = await getTeamIdentity(request);

          const jobId = new URL(request.url).searchParams.get("jobId");
          if (!jobId) {
            return json({ error: "jobId is required." }, { status: 400 });
          }

          const { data, error } = await (supabaseAdmin as any)
            .from("nykst_worker_jobs")
            .select("*")
            .eq("id", jobId)
            .eq("workspace_id", identity.id)
            .maybeSingle();

          if (error || !data) {
            return json({ error: "Job not found." }, { status: 404 });
          }

          return json({
            jobId: data.id,
            status: data.status,
            repository: data.repository,
            error: data.last_error,
            createdAt: data.created_at,
            updatedAt: data.updated_at,
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
