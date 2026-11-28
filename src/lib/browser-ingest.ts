/**
 * Repository mapping without Worker CPU work.
 *
 * The Worker only authenticates and streams bytes / metadata. All archive
 * extraction, file filtering and AST analysis happens here in the browser,
 * producing the exact same payload shape as the old server-side pipeline.
 */
import { analyzeRepository, MAX_SOURCE_BYTES, wantsContent } from "@/lib/analysis/engine.server";
import { isSourcePath } from "@/lib/analysis/resolve";
import { parseTarballStream } from "@/lib/analysis/tarball.server";
import { buildValidationProfileFromInventory } from "@/lib/analysis/validation";
import type { fetchGithubMetadata } from "@/lib/integrations/github";

type Metadata = Awaited<ReturnType<typeof fetchGithubMetadata>>;

export type MappingStage =
  | "metadata"
  | "archive"
  | "extract"
  | "analyze"
  | "save";

async function readJson(response: Response) {
  const data = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Repository mapping failed (${response.status}).`);
  return data;
}

export async function mapRepositoryInBrowser(
  owner: string,
  repo: string,
  onStage?: (stage: MappingStage) => void,
) {
  onStage?.("metadata");
  const metadata = (await readJson(
    await fetch("/api/integrations/github/metadata", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ owner, repo }),
    }),
  )) as unknown as Metadata;

  onStage?.("archive");
  const archiveResponse = await fetch("/api/integrations/github/archive", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ owner, repo, ref: metadata.repository.default_branch }),
  });
  if (!archiveResponse.ok || !archiveResponse.body) {
    const detail = (await archiveResponse.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error ?? "The repository archive could not be downloaded.");
  }

  // Same parser and same wants() filter the Worker used — zero server CPU now.
  onStage?.("extract");
  const archive = await parseTarballStream(archiveResponse.body, wantsContent);
  const skipped = archive.paths.filter(
    (path) => isSourcePath(path) && (archive.sizes.get(path) ?? 0) > MAX_SOURCE_BYTES,
  ).length;

  onStage?.("analyze");
  const analysis = await analyzeRepository({
    ref: archive.commitSha ?? metadata.repository.default_branch,
    paths: archive.paths,
    contents: archive.contents,
    skipped,
  });
  const edges = analysis.files.flatMap((file) =>
    file.imports
      .filter((item) => (item.kind === "internal" || item.kind === "external") && item.target)
      .map((item) => ({
        from: file.path,
        to: item.target!,
        kind: item.kind as "internal" | "external",
      })),
  );
  const payload = {
    provider: "github" as const,
    ...metadata,
    dependency_graph: {
      generated_at: analysis.generatedAt,
      method: analysis.method,
      scanned_files: analysis.stats.analyzedFiles,
      edges: edges.filter((edge) => edge.kind === "internal").slice(0, 4000),
    },
    validation_profile: buildValidationProfileFromInventory(
      archive.paths,
      archive.contents.get("package.json") ?? null,
    ),
    analysis,
  };

  onStage?.("save");
  return readJson(
    await fetch("/api/integrations/github/save", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  ) as Promise<{ ingestionId: string; summary: unknown }>;
}
