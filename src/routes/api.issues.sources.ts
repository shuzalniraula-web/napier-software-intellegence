import { createFileRoute } from "@tanstack/react-router";
import { isSafeCoworkSourcePath } from "@/lib/cowork";
import {
  githubContent,
  githubError,
  githubFetch,
  json,
  requireGithubToken,
} from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Source files for the Rust tree-sitter scan.
 *
 * The stored analysis snapshot carries file metadata, not contents — so the
 * Issue panel asks this route (which holds the user's GitHub cookie token
 * server-side) for the seed files' actual source. Only Rust/TypeScript/TSX
 * files are returned (the grammars the native engine scans); other paths
 * are reported in `skipped`, never silently dropped. Capped at 20 files
 * and 64 KiB per file.
 */

const MAX_FILES = 20;
const MAX_BYTES = 64 * 1024;

function languageFor(path: string): string | null {
  if (path.endsWith(".rs")) return "rust";
  if (path.endsWith(".tsx")) return "tsx";
  if (/\.(ts|mts|cts)$/.test(path)) return "typescript";
  return null;
}

function decodeBase64(content: string): string {
  const binary = atob(content.replace(/\s+/g, ""));
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export const Route = createFileRoute("/api/issues/sources")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const token = requireGithubToken(request);
          const url = new URL(request.url);
          const repo = (url.searchParams.get("repo") ?? "").trim();
          const [owner, name] = repo.split("/");
          const paths = (url.searchParams.get("paths") ?? "")
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean)
            .slice(0, MAX_FILES);
          if (!owner || !name || !paths.length)
            return json({ error: "Pass repo=owner/name and paths=a.ts,b.ts." }, { status: 400 });

          const repoInfo = await githubFetch<{ default_branch: string }>(
            token,
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
          );
          const ref = repoInfo.default_branch || "main";

          const sources: Array<{ path: string; language: string; content: string }> = [];
          const skipped: string[] = [];
          for (const path of paths) {
            const language = languageFor(path);
            if (!language || !isSafeCoworkSourcePath(path)) {
              skipped.push(path);
              continue;
            }
            try {
              const file = await githubContent(token, owner, name, path, ref);
              if (!file.content || file.encoding !== "base64") {
                skipped.push(path);
                continue;
              }
              const content = decodeBase64(file.content);
              if (content.includes("\0") || new TextEncoder().encode(content).length > MAX_BYTES) {
                skipped.push(path);
                continue;
              }
              sources.push({ path, language, content });
            } catch {
              skipped.push(path);
            }
          }
          return json(
            { success: true, repository: repo, ref, sources, skipped },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          return githubError(error);
        }
      },
    },
  },
});
