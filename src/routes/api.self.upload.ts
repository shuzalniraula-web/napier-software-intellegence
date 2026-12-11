import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { apiError } from "@/lib/team-workspaces.server";
import { requireGithubToken, githubUser } from "@/lib/integrations/github";
import {
  MAX_SOURCE_BYTES,
  wantsContent,
  analyzeRepository,
} from "@/lib/analysis/engine.server";
import type { RepoAnalysis } from "@/lib/analysis/types";
import JSZip from "jszip";

/**
 * POST /api/self/upload
 *
 * Accepts a .zip file uploaded by a signed-in user, extracts the contents,
 * runs Napier's analysis engine over them, and saves the ingestion to the
 * user's personal record. No GitHub repository or team workspace required —
 * anyone can bring their own code and get real analysis.
 */

const MAX_ZIP_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_FILES = 200;

function repositoryNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^/.]+$/, "");
  const safe = base.replace(/[^A-Za-z0-9_.-]/g, "-").replace(/-+/g, "-");
  return `upload-${safe}`;
}

export const Route = createFileRoute("/api/self/upload")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const token = requireGithubToken(request);
          const user = await githubUser(token);
          const identity = { id: String(user.id), login: user.login };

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
            const path = entry.name.replace(/^\/+/, "");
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

          const repository = repositoryNameFromFile(file.name);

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
