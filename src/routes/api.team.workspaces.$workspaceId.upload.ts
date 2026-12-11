import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceCapability,
} from "@/lib/team-workspaces.server";
import {
  MAX_SOURCE_BYTES,
  wantsContent,
  analyzeRepository,
} from "@/lib/analysis/engine.server";
import type { RepoAnalysis } from "@/lib/analysis/types";
import JSZip from "jszip";

/**
 * POST /api/team/workspaces/$workspaceId/upload
 *
 * Accepts a .zip file uploaded by a workspace member, extracts the contents,
 * runs Napier's analysis engine over them, and links the resulting ingestion
 * to the workspace — the same pipeline GitHub repositories use, so the
 * graph, issues, Co Work and guard all work on uploaded code too.
 *
 * No GitHub connection required: anyone can bring their own code and get
 * real findings, real blast radius and real issue depth.
 */

const MAX_ZIP_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_FILES = 200;

function repositoryNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^/.]+$/, ""); // strip extension
  const safe = base.replace(/[^A-Za-z0-9_.-]/g, "-").replace(/-+/g, "-");
  return `upload-${safe}`;
}

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/upload")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceCapability(params.workspaceId, identity, "canManageRepositories");

          const formData = await request.formData();
          const file = formData.get("file");
          if (!(file instanceof File)) {
            return json({ error: "No file was uploaded." }, { status: 400 });
          }

          if (file.size > MAX_ZIP_BYTES) {
            return json(
              { error: `File is too large (${Math.round(file.size / 1024 / 1024)} MB). Max 50 MB.` },
              { status: 400 },
            );
          }

          const arrayBuffer = await file.arrayBuffer();
          const zip = await JSZip.loadAsync(arrayBuffer);
          const fileEntries = Object.values(zip.files).filter((entry) => !entry.dir);

          if (fileEntries.length === 0) {
            return json({ error: "The archive contains no files." }, { status: 400 });
          }
          if (fileEntries.length > MAX_FILES) {
            return json(
              { error: `Too many files (${fileEntries.length}). Max ${MAX_FILES}.` },
              { status: 400 },
            );
          }

          const paths: string[] = [];
          const contents = new Map<string, string>();
          let skipped = 0;
          let tooLarge = 0;
          let notSource = 0;

          for (const entry of fileEntries) {
            const path = entry.name.replace(/^\/+/, ""); // strip leading slashes
            if (!path) continue;

            const size = (entry as { uncompressedSize?: number }).uncompressedSize ?? 0;
            if (size > MAX_SOURCE_BYTES) {
              tooLarge += 1;
              paths.push(path);
              continue;
            }

            if (!wantsContent(path, size)) {
              notSource += 1;
              paths.push(path);
              continue;
            }

            try {
              const content = await entry.async("string");
              paths.push(path);
              contents.set(path, content);
            } catch {
              notSource += 1;
              paths.push(path);
              continue;
            }
          }

          // Determine a repository name from the zip file name.
          const repository = repositoryNameFromFile(file.name);

          // Check workspace repository limit.
          const MAX_REPOSITORIES = 1000;
          const { data: linked, error: listError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .select("repository_full_name")
            .eq("workspace_id", params.workspaceId)
            .limit(MAX_REPOSITORIES);
          if (listError) throw new Error("Could not check the workspace repository limit.");
          const alreadyLinked = (linked ?? []).some(
            (item) => item.repository_full_name.toLowerCase() === repository.toLowerCase(),
          );
          if (!alreadyLinked && (linked?.length ?? 0) >= MAX_REPOSITORIES) {
            return json(
              { error: `A workspace can contain up to ${MAX_REPOSITORIES} repositories.` },
              { status: 400 },
            );
          }

          // Run the analysis engine over the uploaded files.
          let analysis: RepoAnalysis;
          try {
            analysis = await analyzeRepository({
              ref: "upload",
              paths,
              contents,
              skipped,
            });
          } catch (cause) {
            return json(
              {
                error:
                  "Analysis could not run on these files. " +
                  (cause instanceof Error ? cause.message : "Unknown analysis error."),
              },
              { status: 400 },
            );
          }

          const edges = analysis.files.flatMap((file) =>
            file.imports
              .filter(
                (item) =>
                  (item.kind === "internal" || item.kind === "external") && item.target,
              )
              .map((item) => ({
                from: file.path,
                to: item.target as string,
                kind: item.kind as "internal" | "external",
              })),
          );

          const payload: Record<string, unknown> = {
            provider: "upload",
            repository: { full_name: repository },
            files: paths.length,
            skipped,
            tooLarge,
            notSource,
            generatedAt: analysis.generatedAt,
            method: analysis.method,
            analysis,
            dependency_graph: {
              generated_at: analysis.generatedAt,
              method: analysis.method,
              scanned_files: analysis.stats?.analyzedFiles ?? 0,
              edges: edges.filter((edge) => edge.kind === "internal").slice(0, 4000),
            },
            uploaded_by: identity.login,
            uploaded_at: new Date().toISOString(),
          };

          // Save ingestion to Supabase.
          const { data: saved, error: saveError } = await supabaseAdmin
            .from("repository_ingestions")
            .insert({
              provider: "upload",
              provider_user_id: String(identity.id),
              provider_username: identity.login,
              repository_full_name: repository,
              status: "complete",
              payload: payload as unknown as import("@/integrations/supabase/types").Json,
            })
            .select("id")
            .single();
          if (saveError) throw new Error(`Could not save upload: ${saveError.message}`);
          const ingestionId = saved.id;

          // Link to the workspace.
          const { error: linkError } = await supabaseAdmin
            .from("team_workspace_repositories")
            .upsert(
              {
                workspace_id: params.workspaceId,
                repository_full_name: repository,
                contributor_github_user_id: identity.id,
                contributor_github_login: identity.login,
                ingestion_id: ingestionId,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "workspace_id,repository_full_name" },
            );
          if (linkError?.code === "23514") {
            return json(
              { error: `A workspace can contain up to ${MAX_REPOSITORIES} repositories.` },
              { status: 400 },
            );
          }
          if (linkError) throw new Error("Upload analyzed but could not be shared to workspace.");

          return json(
            {
              repository,
              ingestionId,
              files: paths.length,
              skipped,
              tooLarge,
              notSource,
              edges: edges.length,
            },
            { status: 201 },
          );
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
