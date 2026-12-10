import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { apiError } from "@/lib/team-workspaces.server";
import { requireGithubToken, githubUser } from "@/lib/integrations/github";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * POST /api/self/jobs/heal
 * Body: { repository?: "owner/name", filePath?: string }
 *
 * Enqueues a self-heal job. The job is recorded in Supabase and processed
 * asynchronously. Returns a jobId to poll via GET.
 *
 * GET /api/self/jobs/heal?jobId=xxx
 * Returns current job state.
 */

export const Route = createFileRoute("/api/self/jobs/heal")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          await githubUser(token); // validate token

          const body = (await request.json()) as {
            repository?: string;
            filePath?: string;
          };

          const jobId = crypto.randomUUID();
          const now = new Date().toISOString();

          // Record job in Supabase
          await (supabaseAdmin as any)
            .from("nykst_worker_jobs")
            .insert({
              id: jobId,
              repository: body.repository || "",
              status: "pending",
              attempts: 0,
              created_at: now,
              updated_at: now,
            });

          return json({ jobId, status: "queued" });
        } catch (error) {
          return apiError(error);
        }
      },
      GET: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          await githubUser(token);

          const jobId = new URL(request.url).searchParams.get("jobId") as string;
          if (!jobId) {
            return json({ error: "jobId is required." }, { status: 400 });
          }

          const { data, error } = await (supabaseAdmin as any)
            .from("nykst_worker_jobs")
            .select("*")
            .eq("id", jobId)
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
