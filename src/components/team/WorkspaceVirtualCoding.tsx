import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Code2,
  Eye,
  FileCode2,
  GitPullRequest,
  LoaderCircle,
  MessageSquareText,
  RefreshCw,
  Save,
  Settings2,
  Sparkles,
} from "lucide-react";
import { fetchKeyStatus, openApiSettings, type KeyStatus } from "@/lib/ai-client";

type WorkspaceRepo = {
  repository_full_name: string;
  contributor_github_login: string;
  ingestion_id: string | null;
};
type DraftRow = {
  id: string;
  repository_full_name: string;
  path: string;
  base_branch: string;
  base_sha: string;
  prompt: string;
  created_by_github_login: string;
  review_status: string;
  review_note: string | null;
  reviewed_by_github_login: string | null;
  supersedes_draft_id: string | null;
  created_at: string;
  updated_at: string;
};
type Draft = DraftRow & { before_content: string; after_content: string; diff: string };
type Preview = {
  repository: string;
  path: string;
  baseBranch: string;
  baseSha: string;
  before: string;
  after: string;
  diff: string;
  contextRepositories: { repository: string; snapshotAt: string; contributor: string }[];
  testMessage: string;
};

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data as T;
}
function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function WorkspaceVirtualCoding({
  workspaceId,
  repositories,
}: {
  workspaceId: string;
  repositories: WorkspaceRepo[];
}) {
  const [targetRepo, setTargetRepo] = useState("");
  const [repositoryNames, setRepositoryNames] = useState<Set<string>>(new Set());
  const [path, setPath] = useState("");
  const [baseBranch, setBaseBranch] = useState("main");
  const [prompt, setPrompt] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [selectedDraft, setSelectedDraft] = useState<Draft | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [updatingReview, setUpdatingReview] = useState(false);
  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);

  // What Nykst reads before a line is written — with the whole workspace, not
  // just this file: other repositories that import it, shared services and the
  // company lessons recorded on this path.
  const [prewrite, setPrewrite] = useState<{
    code: string;
    commits: Array<{ sha: string; message: string; url: string }>;
    pulls: Array<{ number: string; title: string; url: string; state: string }>;
    importers: string[];
    imports: string[];
    rootCause: string;
    teamRepos: string[];
  } | null>(null);
  const [prewriteLoading, setPrewriteLoading] = useState(false);
  const availableSignature = repositories
    .filter((repo) => repo.ingestion_id)
    .map((repo) => repo.repository_full_name)
    .sort()
    .join("\n");
  const available = useMemo(() => repositories.filter((repo) => repo.ingestion_id), [repositories]);

  useEffect(() => {
    void fetchKeyStatus().then(setKeyStatus);
  }, []);

  useEffect(() => {
    const names = availableSignature ? availableSignature.split("\n") : [];
    setTargetRepo(names[0] ?? "");
    setRepositoryNames(new Set(names));
    setPreview(null);
    setSelectedDraft(null);
  }, [workspaceId, availableSignature]);

  const loadDrafts = useCallback(async () => {
    try {
      const data = await readResponse<{ drafts: DraftRow[] }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/drafts`),
      );
      setDrafts(data.drafts);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load shared drafts.");
    }
  }, [workspaceId]);
  useEffect(() => {
    setDrafts([]);
    setError("");
    void loadDrafts();
  }, [loadDrafts]);

  useEffect(() => {
    let live = true;
    if (!targetRepo) {
      setFiles([]);
      setPath("");
      return;
    }
    setLoadingFiles(true);
    void fetch(
      `/api/team/workspaces/${encodeURIComponent(workspaceId)}/snapshot?repository=${encodeURIComponent(targetRepo)}`,
    )
      .then((response) => readResponse<{ snapshot: unknown }>(response))
      .then(({ snapshot }) => {
        const row = object(snapshot);
        const repository = object(row["repository"]);
        const analysis = object(row["analysis"]);
        const paths = Array.isArray(analysis["files"])
          ? analysis["files"].map((item) => String(object(item)["path"] ?? "")).filter(Boolean)
          : [];
        if (live) {
          setFiles(paths.slice(0, 500));
          setBaseBranch(String(repository["default_branch"] ?? "main"));
          setPath(paths[0] ?? "");
        }
      })
      .catch((cause) => {
        if (live)
          setError(cause instanceof Error ? cause.message : "Could not load repository files.");
      })
      .finally(() => {
        if (live) setLoadingFiles(false);
      });
    return () => {
      live = false;
    };
  }, [targetRepo, workspaceId]);

  function toggleRepository(name: string) {
    setRepositoryNames((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else if (next.size < 100) next.add(name);
      return next;
    });
  }

  // Read the target file before writing about it — and include the workspace.
  useEffect(() => {
    if (!targetRepo || !path) {
      setPrewrite(null);
      return;
    }
    let alive = true;
    setPrewriteLoading(true);
    const [owner, repo] = targetRepo.split("/");
    void Promise.allSettled([
      fetch(
        `/api/integrations/github/file-evidence?${new URLSearchParams({
          owner: owner ?? "",
          repo: repo ?? "",
          path,
          branch: baseBranch || "main",
        })}`,
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `/api/nykst/evidence?${new URLSearchParams({ repository: targetRepo, path })}`,
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/context`,
      ).then((r) => (r.ok ? r.json() : null)),
    ]).then(([fileResult, evidenceResult, contextResult]) => {
      if (!alive) return;
      const fd = fileResult.status === "fulfilled" ? fileResult.value : null;
      const ev = evidenceResult.status === "fulfilled" ? evidenceResult.value : null;
      const ctx = contextResult.status === "fulfilled" ? contextResult.value : null;
      const root = (ev?.sections ?? []).find((s: { title?: string }) =>
        /root cause/i.test(s.title ?? ""),
      );
      const teamRows = Array.isArray(ctx)
        ? ctx
        : Array.isArray(ctx?.context)
          ? ctx.context
          : [];
      setPrewrite({
        code: fd?.evidence?.content ?? "",
        commits: (fd?.evidence?.commits ?? []).slice(0, 6).map((c: Record<string, unknown>) => ({
          sha: String(c["sha"] ?? ""),
          message: String(c["message"] ?? ""),
          url: String(c["url"] ?? ""),
        })),
        pulls: (ev?.pullRequests ?? []).slice(0, 6).map((p: Record<string, unknown>) => ({
          number: String(p["number"] ?? ""),
          title: String(p["title"] ?? ""),
          url: String(p["url"] ?? ""),
          state: String(p["state"] ?? ""),
        })),
        importers: (ev?.dependents ?? [])
          .map((d: { path?: string }) => String(d?.path ?? ""))
          .filter(Boolean),
        imports: (fd?.evidence?.imports ?? [])
          .map((i: { target?: string }) => String(i?.target ?? ""))
          .filter(Boolean),
        rootCause: (root?.lines ?? []).join(" ") || "No recorded root cause for this path.",
        teamRepos: [...new Set(
          teamRows
            .map((row: Record<string, unknown>) =>
              String(row["repository_full_name"] ?? row["repository"] ?? ""),
            )
            .filter((name: string) => name && name !== targetRepo),
        )].slice(0, 10) as string[],
      });
      setPrewriteLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [workspaceId, targetRepo, path, baseBranch]);

  async function generatePreview(event: React.FormEvent) {
    event.preventDefault();
    if (!targetRepo || !path || !prompt.trim()) return;
    setLoading(true);
    setError("");
    setPreview(null);
    try {
      const data = await readResponse<Preview & { needsKey?: boolean }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/drafts/prepare`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            repository: targetRepo,
            path,
            baseBranch,
            prompt: prewrite
              ? [
                  prompt,
                  "",
                  "BEFORE YOU WRITE — WHAT NYKST READ (real stored evidence, not assumptions):",
                  `Previous code of ${path}:\n${prewrite.code || "not returned — do not assume its contents."}`,
                  `Commits that made it: ${prewrite.commits.map((c) => `${c.sha.slice(0, 8)} ${c.message}`).join(" | ") || "none stored"}`,
                  `Pull requests: ${prewrite.pulls.map((p) => `#${p.number} ${p.title} (${p.state})`).join(" | ") || "none stored"}`,
                  `Importers in this repository: ${prewrite.importers.join(", ") || "none stored"}`,
                  `What this file imports: ${prewrite.imports.join(", ") || "none stored"}`,
                  `Recorded root cause on this path: ${prewrite.rootCause}`,
                  `Other repositories in the workspace: ${prewrite.teamRepos.join(", ") || "none linked"} — do not break them.`,
                ].join("\n")
              : prompt,
            repositoryNames: [...repositoryNames],
          }),
        }),
      );
      setPreview(data);
      setSelectedDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate the preview.");
    } finally {
      setLoading(false);
    }
  }

  async function saveDraft() {
    if (!preview || saving) return;
    setSaving(true);
    setError("");
    try {
      const data = await readResponse<{ draft: DraftRow }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/drafts`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            repository: preview.repository,
            path: preview.path,
            baseBranch: preview.baseBranch,
            baseSha: preview.baseSha,
            prompt,
            after: preview.after,
            supersedesDraftId: selectedDraft?.id ?? null,
          }),
        }),
      );
      await loadDrafts();
      await openDraft(data.draft.id);
      setPreview(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the draft.");
    } finally {
      setSaving(false);
    }
  }

  async function openDraft(id: string) {
    setError("");
    try {
      const data = await readResponse<{ draft: Draft }>(
        await fetch(
          `/api/team/workspaces/${encodeURIComponent(workspaceId)}/drafts?id=${encodeURIComponent(id)}`,
        ),
      );
      setSelectedDraft(data.draft);
      setReviewNote(data.draft.review_note ?? "");
      setPreview(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the draft.");
    }
  }

  async function updateReview(reviewStatus: "reviewed" | "changes_requested") {
    if (!selectedDraft) return;
    setUpdatingReview(true);
    setError("");
    try {
      const data = await readResponse<{ draft: Partial<Draft> }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/drafts`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: selectedDraft.id, reviewStatus, reviewNote }),
        }),
      );
      setSelectedDraft((current) => (current ? { ...current, ...data.draft } : current));
      await loadDrafts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the review.");
    } finally {
      setUpdatingReview(false);
    }
  }

  const current =
    preview ??
    (selectedDraft
      ? {
          repository: selectedDraft.repository_full_name,
          path: selectedDraft.path,
          baseBranch: selectedDraft.base_branch,
          baseSha: selectedDraft.base_sha,
          before: selectedDraft.before_content,
          after: selectedDraft.after_content,
          diff: selectedDraft.diff,
          contextRepositories: [],
          testMessage: "This is a reviewable workspace draft. It has not been written to GitHub.",
        }
      : null);

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-border bg-card/60 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Code2 className="size-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold">Virtual Coding</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Before a line is written, Nykst reads the code that made this part what it is — its
              commits, pull requests, dependencies, the company lessons on this path, and every other
              repository in the workspace that could be affected. Then it writes a change that fits.
            </p>
          </div>
        </div>
        {/* The 10x team difference: the single-repo view reads one file. The
              workspace view reads that file AND every repository that shares
              its context, before writing anything. */}
          {(targetRepo && path) && (
            <div className="border-border bg-background/40 mt-4 rounded-xl border p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold">
                <Eye className="size-3.5 text-primary" /> Read before writing
                <span className="text-muted-foreground ml-auto font-mono text-[9px] font-normal">
                  {targetRepo} · {path}
                </span>
              </p>
              {prewriteLoading ? (
                <p className="text-muted-foreground mt-2 flex items-center gap-1.5 text-[10px]">
                  <LoaderCircle className="size-3 animate-spin" /> Reading the file, its history,
                  its dependencies and the other workspace repositories…
                </p>
              ) : prewrite ? (
                <div className="mt-2 space-y-2 text-[10px]">
                  {prewrite.code ? (
                    <details open className="border-border rounded-lg border">
                      <summary className="text-muted-foreground cursor-pointer px-2 py-1 font-semibold">
                        Previous code · {prewrite.code.split("\n").length} lines
                      </summary>
                      <pre className="border-border max-h-32 overflow-auto border-t bg-black/20 p-2 font-mono text-[10px] whitespace-pre-wrap">
                        {prewrite.code}
                      </pre>
                    </details>
                  ) : (
                    <p className="text-muted-foreground">No source was returned for this file.</p>
                  )}
                  <div>
                    <p className="font-semibold">What made it</p>
                    {prewrite.commits.length ? (
                      prewrite.commits.slice(0, 4).map((commit) => (
                        <p key={commit.sha} className="text-muted-foreground truncate font-mono">
                          {commit.sha.slice(0, 8)} · {commit.message}
                        </p>
                      ))
                    ) : (
                      <p className="text-muted-foreground">No stored commit touched this file.</p>
                    )}
                    {prewrite.pulls.map((pull) => (
                      <a key={pull.number} href={pull.url} target="_blank" rel="noreferrer" className="text-primary inline-flex items-center gap-1 hover:underline">
                        <GitPullRequest className="size-2.5" /> #{pull.number} {pull.title} · {pull.state}
                      </a>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <p>
                      <span className="font-semibold">Importers: </span>
                      <span className="text-muted-foreground font-mono">
                        {prewrite.importers.slice(0, 4).join(", ") || "none stored"}
                      </span>
                    </p>
                    <p>
                      <span className="font-semibold">It imports: </span>
                      <span className="text-muted-foreground font-mono">
                        {prewrite.imports.slice(0, 4).join(", ") || "none stored"}
                      </span>
                    </p>
                  </div>
                  <p>
                    <span className="font-semibold">Recorded root cause: </span>
                    <span className="text-muted-foreground">{prewrite.rootCause}</span>
                  </p>
                  <p className="border-t border-border pt-2">
                    <span className="font-semibold">Workspace reach: </span>
                    <span className="text-muted-foreground">
                      {prewrite.teamRepos.length
                        ? `${prewrite.teamRepos.length} other repository(ies) share context and must not break: ${prewrite.teamRepos.slice(0, 4).join(", ")}`
                        : "no other repository is linked to this workspace yet"}
                    </span>
                  </p>
                </div>
              ) : (
                <p className="text-muted-foreground mt-2 text-[10px]">
                  Choose a repository and file to read their context.
                </p>
              )}
            </div>
          )}

          <form onSubmit={(event) => void generatePreview(event)} className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-muted-foreground">
              Target repository
              <select
                value={targetRepo}
                onChange={(event) => setTargetRepo(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground"
              >
                <option value="">Choose repository</option>
                {available.map((repo) => (
                  <option key={repo.repository_full_name} value={repo.repository_full_name}>
                    {repo.repository_full_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              File to preview
              <input
                list="workspace-vcode-files"
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder={loadingFiles ? "Loading analyzed files…" : "src/..."}
                className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground"
              />
              <datalist id="workspace-vcode-files">
                {files.map((file) => (
                  <option key={file} value={file} />
                ))}
              </datalist>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-muted-foreground">
              Base branch
              <input
                value={baseBranch}
                onChange={(event) => setBaseBranch(event.target.value)}
                maxLength={100}
                className="ml-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              />
            </label>
            <span className="text-[10px] text-muted-foreground">
              Code is read using your GitHub access; the target repository must be visible to you.
            </span>
          </div>
          <details className="rounded-xl border border-border bg-background/40">
            <summary className="cursor-pointer px-3.5 py-3 text-xs font-medium">
              Use the whole workspace as context ({repositoryNames.size} selected)
            </summary>
            <div className="grid max-h-48 gap-1 overflow-y-auto border-t border-border p-2 sm:grid-cols-2">
              {available.map((repo) => (
                <label
                  key={repo.repository_full_name}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-card"
                >
                  <input
                    type="checkbox"
                    checked={repositoryNames.has(repo.repository_full_name)}
                    disabled={
                      !repositoryNames.has(repo.repository_full_name) && repositoryNames.size >= 100
                    }
                    onChange={() => toggleRepository(repo.repository_full_name)}
                    className="accent-primary"
                  />
                  <span className="truncate">{repo.repository_full_name}</span>
                </label>
              ))}
            </div>
          </details>
          <label className="block text-xs text-muted-foreground">
            What should change?
            <textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              maxLength={4000}
              rows={3}
              placeholder="Describe the change. Nykst will prepare one file preview, not modify GitHub."
              className="mt-1.5 w-full resize-y rounded-xl border border-border bg-background px-3.5 py-3 text-sm leading-relaxed text-foreground"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <p className="text-[10px] text-muted-foreground">
              {keyStatus?.configured
                ? `Uses your ${keyStatus.provider ?? "AI provider"} key and GitHub access. No repository changes are made.`
                : "Requires your GitHub access and your own provider key. No repository changes are made."}
            </p>
            <button
              type="submit"
              disabled={
                loading ||
                !targetRepo ||
                !path ||
                !prompt.trim() ||
                !repositoryNames.has(targetRepo)
              }
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {loading ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" />
                  Preparing…
                </>
              ) : (
                <>
                  <Sparkles className="size-4" />
                  Prepare preview
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          <span>{error}</span>
          {/provider key|connect api/i.test(error) && (
            <button
              onClick={openApiSettings}
              className="inline-flex shrink-0 items-center gap-1.5 underline"
            >
              <Settings2 className="size-3.5" />
              Connect provider key
            </button>
          )}
        </div>
      )}
      {current && (
        <section className="overflow-hidden rounded-2xl border border-border bg-card/60">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {current.repository} · {current.path}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Base {current.baseBranch} · {current.baseSha.slice(0, 12)} · {current.testMessage}
              </p>
              {current.contextRepositories.length > 0 && (
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Context: {current.contextRepositories.length} shared repositories
                </p>
              )}
            </div>
            {preview ? (
              <button
                onClick={() => void saveDraft()}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
              >
                {saving ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Save className="size-3.5" />
                )}
                Save shared draft
              </button>
            ) : (
              <span className="rounded-full border border-border px-2.5 py-1 text-[10px] text-muted-foreground">
                {selectedDraft?.review_status}
              </span>
            )}
          </header>
          <div className="grid gap-0 lg:grid-cols-2">
            <div className="border-b border-border p-4 lg:border-b-0 lg:border-r">
              <h3 className="text-xs font-medium">Proposed diff</h3>
              <pre className="mt-2 max-h-[32rem] overflow-auto rounded-xl border border-border bg-background p-3 text-[11px] leading-relaxed">
                {current.diff}
              </pre>
            </div>
            <div className="p-4">
              <h3 className="text-xs font-medium">Proposed file</h3>
              <pre className="mt-2 max-h-[32rem] overflow-auto rounded-xl border border-border bg-background p-3 text-[11px] leading-relaxed">
                {current.after}
              </pre>
              <details className="mt-2">
                <summary className="cursor-pointer text-[11px] text-muted-foreground">
                  Show original file
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto rounded-xl border border-border bg-background p-3 text-[10px] leading-relaxed">
                  {current.before}
                </pre>
              </details>
            </div>
          </div>
          {selectedDraft && (
            <div className="border-t border-border p-4 sm:px-5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                <span>Draft by @{selectedDraft.created_by_github_login}</span>
                <span>·</span>
                <span>{new Date(selectedDraft.created_at).toLocaleString()}</span>
                {selectedDraft.reviewed_by_github_login && (
                  <>
                    <span>·</span>
                    <span>Reviewed by @{selectedDraft.reviewed_by_github_login}</span>
                  </>
                )}
              </div>
              <label className="mt-3 block text-xs text-muted-foreground">
                Review note
                <textarea
                  value={reviewNote}
                  onChange={(event) => setReviewNote(event.target.value)}
                  maxLength={2000}
                  rows={2}
                  placeholder="Share feedback with the team"
                  className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                />
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  onClick={() => void updateReview("reviewed")}
                  disabled={updatingReview}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs hover:bg-background disabled:opacity-50"
                >
                  <Check className="size-3.5" />
                  Mark reviewed
                </button>
                <button
                  onClick={() => void updateReview("changes_requested")}
                  disabled={updatingReview}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs hover:bg-background disabled:opacity-50"
                >
                  <MessageSquareText className="size-3.5" />
                  Request changes
                </button>
                {selectedDraft.supersedes_draft_id && (
                  <span className="self-center text-[10px] text-muted-foreground">
                    Updated from a previous draft
                  </span>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-border bg-card/60">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div>
            <h3 className="text-sm font-semibold">Shared drafts</h3>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Drafts are shared here for review; they are not commits or pull requests.
            </p>
          </div>
          <button
            onClick={() => void loadDrafts()}
            className="inline-flex items-center gap-1.5 text-xs text-primary"
          >
            <RefreshCw className="size-3" />
            Refresh
          </button>
        </header>
        {drafts.length ? (
          <div className="divide-y divide-border/70">
            {drafts.map((draft) => (
              <button
                key={draft.id}
                onClick={() => void openDraft(draft.id)}
                className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left hover:bg-background/50 sm:px-5"
              >
                <FileCode2 className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">
                    {draft.repository_full_name} · {draft.path}
                  </span>
                  <span className="mt-1 block truncate text-[10px] text-muted-foreground">
                    {draft.prompt}
                  </span>
                </span>
                <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                  {draft.review_status}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  @{draft.created_by_github_login}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            No shared drafts yet.
          </p>
        )}
      </section>
    </section>
  );
}
