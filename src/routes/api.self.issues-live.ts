import { createFileRoute } from "@tanstack/react-router";
import { githubListIssues, requireGithubToken } from "@/lib/integrations/github";
import { asError } from "@/lib/self-heal/repository";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { safeTruncate, sanitizeUnicode } from "@/lib/unicode";
import { buildIssueFeed, issueSourceKind, normalizeState } from "@/lib/issue-feed";

/**
 * Live issues for one repository, with no workspace membership required.
 * Reads GitHub directly with the connected session and returns normalized,
 * deduped, repo-agnostic rows (no hardcoded names, no LLM).
 */

type LiveIssue = {
  id: string;
  title: string;
  area: string;
  severity: string;
  owner: string;
  author_login: string;
  url: string;
  evidence: string;
  likelyFiles: string[];
  state: "open" | "closed" | "unknown";
  createdAt: string;
  updatedAt: string;
  issue_updated_at: string;
  comments: number;
  repository_full_name: string;
  source_kind: "github_issue" | "github_pull_request";
  external_id: string;
  issue_number: string;
  author_type: string;
  is_pull_request: boolean;
  tenant_id: string;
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
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const token = requireGithubToken(request);
          const url = new URL(request.url);
          const repo = url.searchParams.get("repo")?.trim() ?? "";
          const includeAutomated = url.searchParams.get("includeAutomated") === "1" || url.searchParams.get("debug") === "1";
          const [owner, name] = repo.split("/");
          if (!owner || !name)
            return Response.json({ error: "Pass repo=owner/name." }, { status: 400 });

          const raw = await githubListIssues(token, owner, name, 3);
          const mapped: LiveIssue[] = raw.map((item, index) => {
            const record = item as Record<string, unknown>;
            const labels = Array.isArray(record["labels"])
              ? (record["labels"] as Array<{ name?: unknown }>).map((label) => text(label?.name)).filter(Boolean)
              : [];
            const title = sanitizeUnicode(text(record["title"])) || `Issue ${index + 1}`;
            const number = String(record["number"] ?? record["id"] ?? index + 1);
            const body = text(record["body"]);
            const user = record["user"] as { login?: unknown; type?: unknown } | undefined;
            const isPullRequest = record["pull_request"] !== undefined;
            const state = normalizeState(record["state"]);
            const login = text(user?.login) || "unknown";
            return {
              id: number,
              external_id: number,
              issue_number: number,
              title,
              area: areaOf(title, labels),
              severity: severityOf(labels, title),
              owner: login,
              author_login: login,
              author_type: text(user?.type),
              url: text(record["html_url"]),
              evidence: safeTruncate(body, 240) || labels.join(", ") || "No description on GitHub.",
              likelyFiles: [],
              state,
              createdAt: text(record["created_at"]),
              updatedAt: text(record["updated_at"]),
              issue_updated_at: text(record["updated_at"]) || text(record["created_at"]),
              comments: Number(record["comments"] ?? 0) || 0,
              repository_full_name: repo,
              source_kind: issueSourceKind(isPullRequest),
              is_pull_request: isPullRequest,
              tenant_id: `self:${owner}`,
            };
          });

          const feed = buildIssueFeed(mapped, {
            includePullRequests: includeAutomated,
            includeClosed: includeAutomated,
            includeBots: includeAutomated,
          });

          return Response.json(
            {
              success: true,
              repository: repo,
              total: feed.totalIncluded,
              open: feed.openCount,
              issues: feed.issues,
              source: "github-live",
              duplicatesDropped: feed.duplicatesDropped,
              excluded: feed.excluded,
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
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
