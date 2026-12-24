import { createFileRoute } from "@tanstack/react-router";
import { githubListIssues, requireGithubToken } from "@/lib/integrations/github";
import { asError } from "@/lib/self-heal/repository";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { safeTruncate, sanitizeUnicode } from "@/lib/unicode";

/**
 * Live issues for one repository, with no workspace membership required.
 *
 * The graph panel used to depend only on issues baked into the last analysis
 * snapshot — so after connecting GitHub it could still show nothing even
 * though the repository had open issues. This reads GitHub directly with the
 * connected session and returns the same shape the panel already consumes.
 */

type LiveIssue = {
  id: string;
  title: string;
  area: string;
  severity: string;
  owner: string;
  url: string;
  evidence: string;
  likelyFiles: string[];
  state: string;
  /** Real GitHub timestamps/count, forwarded so the detail can show when
   *  the issue actually happened without a workspace round-trip. */
  createdAt: string;
  updatedAt: string;
  comments: number;
};

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function areaOf(title: string, labels: string[]) {
  const t = `${title} ${labels.join(" ")}`.toLowerCase();
  if (/secur|credential|secret|auth/.test(t)) return "Security";
  if (/fail|error|crash|timeout|retry|down|outage/.test(t)) return "Reliability";
  if (/test|coverage|type|lint|build/.test(t)) return "Quality";
  if (/perf|slow|cpu|memory|limit|latency/.test(t)) return "Performance";
  if (/docs|deprecat|upgrade|migration/.test(t)) return "Maintenance";
  return "Product";
}

function severityOf(labels: string[], title: string) {
  const t = `${title} ${labels.join(" ")}`.toLowerCase();
  if (/critical|outage|data loss|security/.test(t)) return "Critical";
  if (/bug|fail|broken|high/.test(t)) return "High";
  if (/perf|medium/.test(t)) return "Medium";
  return "Low";
}

export const Route = createFileRoute("/api/self/issues-live")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const token = requireGithubToken(request);
          const repo = new URL(request.url).searchParams.get("repo")?.trim() ?? "";
          const [owner, name] = repo.split("/");
          if (!owner || !name)
            return Response.json({ error: "Pass repo=owner/name." }, { status: 400 });

          const raw = await githubListIssues(token, owner, name, 3);
          const issues: LiveIssue[] = raw.map((item, index) => {
            const record = item as Record<string, unknown>;
            const labels = Array.isArray(record["labels"])
              ? (record["labels"] as Array<{ name?: unknown }>)
                  .map((label) => text(label?.name))
                  .filter(Boolean)
              : [];
            const title = sanitizeUnicode(text(record["title"])) || `Issue ${index + 1}`;
            const number = String(record["number"] ?? record["id"] ?? index + 1);
            const body = text(record["body"]);
            const user = record["user"] as { login?: unknown } | undefined;
            return {
              id: number,
              title,
              area: areaOf(title, labels),
              severity: severityOf(labels, title),
              owner: text(user?.login) || "unknown",
              url: text(record["html_url"]),
              // safeTruncate counts code points, so an emoji at position 240
              // is never cut in half into a lone surrogate that Rust rejects.
              evidence: safeTruncate(body, 240) || labels.join(", ") || "No description on GitHub.",
              likelyFiles: [],
              state: text(record["state"]) || "open",
              createdAt: text(record["created_at"]),
              updatedAt: text(record["updated_at"]),
              comments: Number(record["comments"] ?? 0) || 0,
            };
          });

          const open = issues.filter((issue) => issue.state.toLowerCase() !== "closed");
          return Response.json(
            {
              success: true,
              repository: repo,
              total: issues.length,
              open: open.length,
              issues,
              source: "github-live",
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          // requireGithubToken throws a Response. Unwrap it so an unconnected
          // user sees the real instruction instead of a generic failure.
          const message = (await asError(cause)).message;
          const needsLogin = /connect github first/i.test(message);
          return Response.json(
            {
              success: false,
              error: message,
              ...(needsLogin ? { howToEnable: ["Connect GitHub from the graph header."] } : {}),
            },
            { status: needsLogin ? 200 : 500, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
