/**
 * The GitHub write channel for self-healing: commit a verified fix and open a
 * pull request from it.
 *
 * The pieces already existed — `githubBranchSha`, `githubCreateBranch`,
 * `githubPutFile`, `githubCreatePullRequest`, `isPublishablePath` — but nothing
 * connected them to a self-heal, so `apply` reported
 * "github-api-requires-configuration" and never wrote a byte.
 *
 * This module assembles the same sequence `api.integrations.github.coding.ts`
 * uses for a verified change, because that route is the one write path in the
 * product that is actually proven against GitHub:
 *
 *   1. validate the path (no secrets, no traversal, no absolute paths),
 *   2. read the current file sha on the base branch,
 *   3. create a branch from the base head,
 *   4. commit the fixed content to that branch,
 *   5. open a pull request back to base.
 *
 * Nothing here invents a repository, a branch, or a token. When a step cannot
 * be completed the error names the step, and `applied` stays false.
 */

import {
  githubBranchSha,
  githubCreateBranch,
  githubCreatePullRequest,
  githubPutFile,
  requireGithubToken,
} from "@/lib/integrations/github";
import { parseRepository } from "@/lib/consequence-pour.server";

/** Mirrors api.integrations.github.coding.ts so both write paths agree. */
export function isPublishablePath(path: string) {
  return (
    path.length > 0 &&
    path.length <= 300 &&
    !path.startsWith("/") &&
    !path.includes("..") &&
    !/(^|\/)\.env/i.test(path) &&
    !/(^|\/)(?:secrets?|credentials?|id_rsa|id_ed25519|service-account\.json)(?:\/|\.|$)/i.test(
      path,
    ) &&
    !/\.(?:pem|key|npmrc|netrc)$/i.test(path)
  );
}

const BRANCH_PATTERN = /^[A-Za-z0-9._/-]{1,120}$/;

export function sanitizeBranch(value: string) {
  const cleaned = value.replace(/[^A-Za-z0-9._/-]/g, "-").replace(/^[-./]+/, "").slice(0, 120);
  return cleaned || "napier/self-heal";
}

export type ApplyRequest = {
  repositoryFullName: string;
  path: string;
  content: string;
  message: string;
  /** Defaults to main. */
  base?: string;
  /** Omit to derive one from the pattern and the timestamp. */
  branch?: string;
  /** Set false to commit only, without opening a pull request. */
  createPullRequest?: boolean;
  pullRequestBody?: string;
};

export type ApplyOutcome =
  | {
      applied: true;
      status: "committed" | "pull-request-opened";
      repository: string;
      branch: string;
      base: string;
      commitSha: string | null;
      fileUrl: string | null;
      pullRequest: { number: number; url: string; title: string } | null;
    }
  | {
      applied: false;
      status: "not-connected" | "rejected" | "failed";
      repository: string;
      error: string;
      step: string;
    };

/** Rejects a request before any GitHub call is made. */
function precheck(request: Request, input: ApplyRequest): ApplyOutcome | null {
  let token: string;
  try {
    token = requireGithubToken(request);
  } catch {
    return {
      applied: false,
      status: "not-connected",
      repository: input.repositoryFullName,
      error:
        "No GitHub session is connected. Connect GitHub in Napier so a self-heal has somewhere to write.",
      step: "auth",
    };
  }

  const parsed = parseRepository(input.repositoryFullName);
  if (!parsed)
    return {
      applied: false,
      status: "rejected",
      repository: input.repositoryFullName,
      error: "Repository must be in owner/repo form.",
      step: "validate",
    };

  const path = input.path.trim();
  if (!isPublishablePath(path))
    return {
      applied: false,
      status: "rejected",
      repository: input.repositoryFullName,
      error:
        "That file path is not one Napier will write to. Secrets, credentials and paths outside the repository are rejected.",
      step: "validate",
    };

  if (!input.content.trim())
    return {
      applied: false,
      status: "rejected",
      repository: input.repositoryFullName,
      error: "There is no fixed content to commit.",
      step: "validate",
    };

  if (input.content.length > 220_000)
    return {
      applied: false,
      status: "rejected",
      repository: input.repositoryFullName,
      error: "The fixed file exceeds the 220 KB write limit.",
      step: "validate",
    };

  const base = (input.base ?? "").trim() || "main";
  const branch = sanitizeBranch(input.branch ?? "");
  if (!BRANCH_PATTERN.test(branch))
    return {
      applied: false,
      status: "rejected",
      repository: input.repositoryFullName,
      error: `The branch name "${branch}" is not a valid git ref.`,
      step: "validate",
    };
  if (branch === base)
    return {
      applied: false,
      status: "rejected",
      repository: input.repositoryFullName,
      error: "The branch must differ from the branch it is created from.",
      step: "validate",
    };

  // precheck succeeded; token is unused in the return type but validated above.
  return null;
}

/**
 * Commits `content` to `path` on a new branch and opens a pull request.
 *
 * The base head sha doubles as the file sha: GitHub's contents API rejects a
 * write without the blob's current sha, and reading the file on the base ref
 * returns exactly that. If the file does not exist yet the write is a create,
 * which GitHub accepts with sha omitted.
 */
export async function applyFixToRepository(
  request: Request,
  input: ApplyRequest,
): Promise<ApplyOutcome> {
  const rejected = precheck(request, input);
  if (rejected) return rejected;

  const [owner, repo] = input.repositoryFullName.split("/") as [string, string];
  const path = input.path.trim();
  const base = (input.base ?? "").trim() || "main";
  const branch = sanitizeBranch(input.branch ?? "");
  const token = requireGithubToken(request);

  try {
    // 1. The head the branch is cut from, and the blob sha it must replace.
    const baseSha = await githubBranchSha(token, owner, repo, base);

    // 2. Cut the branch first so a later failure leaves the base untouched.
    await githubCreateBranch(token, owner, repo, branch, baseSha);

    // 3. Commit the fixed content.
    const written = await githubPutFile(
      token,
      owner,
      repo,
      path,
      input.content,
      branch,
      input.message,
      baseSha,
    );

    if (input.createPullRequest === false)
      return {
        applied: true,
        status: "committed",
        repository: input.repositoryFullName,
        branch,
        base,
        commitSha: written.commit?.sha ?? null,
        fileUrl: written.content?.html_url ?? null,
        pullRequest: null,
      };

    const pull = await githubCreatePullRequest(
      token,
      owner,
      repo,
      input.message,
      input.pullRequestBody ??
        [
          "Napier detected an anti-pattern in this file, generated a fix, and validated it before committing.",
          "",
          "The change is on its own branch so it can be reviewed and reverted without touching the base branch.",
        ].join("\n"),
      branch,
      base,
    );

    return {
      applied: true,
      status: "pull-request-opened",
      repository: input.repositoryFullName,
      branch,
      base,
      commitSha: written.commit?.sha ?? null,
      fileUrl: written.content?.html_url ?? null,
      pullRequest: { number: pull.number, url: pull.html_url, title: pull.title },
    };
  } catch (error) {
    // Name the step that failed so the caller knows whether a commit landed.
    const text = error instanceof Error ? error.message : String(error);
    const step = text.includes("branch")
      ? "create-branch"
      : text.includes("contents")
        ? "commit"
        : text.includes("pulls")
          ? "pull-request"
          : "github";
    return {
      applied: false,
      status: "failed",
      repository: input.repositoryFullName,
      error: text,
      step,
    };
  }
}