import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubAppConfigured, installationToken } from "@/lib/github-app-auth";

/**
 * GitHub App installation lifecycle: install → bind to a team workspace →
 * PR gate + signals fire on every pull request, no OAuth re-connect needed.
 *
 * Flow: the workspace page links to /api/github/app/install, which sends the
 * signed-in user to GitHub's install picker with our workspace id as `state`.
 * GitHub then redirects the browser to the App's Setup URL (our callback)
 * with `?installation_id=&state=`. The callback binds the installation to
 * the workspace and adds the granted repositories to it — the repos the user
 * picked on GitHub's own screen are exactly the repos they consented to share.
 *
 * Everything here is fail-soft by design (same pattern as workspace signals):
 * a missing migration or a hiccup must never break the webhook path or the
 * page. Until GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY / GITHUB_APP_SLUG are
 * configured, every entry point reports "not configured" and the UI hides
 * the install link entirely (see GITHUB-APP-SETUP.md for the one-time setup).
 */

export function githubAppSlug() {
  return process.env["GITHUB_APP_SLUG"]?.trim() || "";
}

/** The install link only exists when the App is fully configured. */
export function githubAppInstallConfigured() {
  return githubAppConfigured() && Boolean(githubAppSlug());
}

/** GitHub's install picker URL. `state` round-trips back to our callback. */
export function buildInstallUrl(workspaceId?: string | null, slugOverride?: string) {
  const slug = slugOverride?.trim() || githubAppSlug();
  const base = `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`;
  return workspaceId ? `${base}?state=${encodeURIComponent(workspaceId)}` : base;
}

/**
 * App slugs go stale when an app is renamed (ours was: nykst-… → napier-…,
 * which 404'd every install). Resolve the live slug against GitHub's public
 * API at request time: the configured slug wins when it exists, otherwise
 * the known candidates are probed and the first live one is used. Cached
 * per isolate for an hour; failures fall back to the configured slug.
 */
let slugCache: { slug: string; at: number } | null = null;

export async function resolveInstallSlug(): Promise<string> {
  const configured = githubAppSlug();
  const now = Date.now();
  if (slugCache && now - slugCache.at < 3_600_000) return slugCache.slug;
  // No pre-rename slug fallback: the live slug is the only candidate besides
  // the configured one, so a stale config can never resurrect the dead URL.
  const candidates = [...new Set([configured, "napier-software-intelligence"].filter(Boolean))];
  for (const slug of candidates) {
    try {
      const res = await fetch(`https://api.github.com/apps/${encodeURIComponent(slug)}`, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "napier-software-intelligence",
        },
      });
      if (res.ok) {
        slugCache = { slug, at: now };
        return slug;
      }
    } catch {
      // Try the next candidate.
    }
  }
  slugCache = { slug: configured, at: now };
  return configured;
}

// ---------------------------------------------------------------------------
// Pure payload parsing (unit-tested without GitHub or a database)
// ---------------------------------------------------------------------------

export type InstallationEvent =
  | {
      kind: "installation";
      action: "created" | "deleted" | "suspend" | "unsuspend" | "new_permissions_accepted";
      installationId: string;
      accountId: string;
      accountLogin: string;
      accountType: string | null;
      repositories: string[];
    }
  | {
      kind: "repositories_changed";
      action: "added" | "removed";
      installationId: string;
      accountId: string;
      accountLogin: string;
      added: string[];
      removed: string[];
    };

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function repoNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const item of value) {
    const name = String(asObject(item)["full_name"] ?? "").trim();
    if (name) names.push(name);
  }
  return names;
}

const INSTALLATION_ACTIONS = new Set([
  "created",
  "deleted",
  "suspend",
  "unsuspend",
  "new_permissions_accepted",
]);

/** Parses an `installation` / `installation_repositories` webhook payload. */
export function readInstallationEvent(
  event: string,
  payload: Record<string, unknown>,
): InstallationEvent | null {
  const installation = asObject(payload["installation"]);
  const installationId = String(installation["id"] ?? "").trim();
  if (!installationId) return null;
  const account = asObject(installation["account"]);
  const accountId = String(account["id"] ?? "").trim();
  const accountLogin = String(account["login"] ?? "").trim();
  const accountType = String(account["type"] ?? "").trim() || null;
  const action = String(payload["action"] ?? "").trim();

  if (event === "installation") {
    if (!INSTALLATION_ACTIONS.has(action)) return null;
    return {
      kind: "installation",
      action: action as Extract<InstallationEvent, { kind: "installation" }>["action"],
      installationId,
      accountId,
      accountLogin,
      accountType,
      repositories: repoNames(payload["repositories"]),
    };
  }
  if (event === "installation_repositories") {
    if (action !== "added" && action !== "removed") return null;
    return {
      kind: "repositories_changed",
      action,
      installationId,
      accountId,
      accountLogin,
      added: repoNames(payload["repositories_added"]),
      removed: repoNames(payload["repositories_removed"]),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Persistence (fail-soft: false on any failure, never throws into callers)
// ---------------------------------------------------------------------------

type InstallationRow = {
  installation_id: string;
  account_login: string;
  account_type: string | null;
  workspace_id: string | null;
  repositories: string[];
  suspended_at: string | null;
};

function db() {
  // Untyped cast: github_app_installations is new (not in generated types
  // yet); same pattern the terms-acceptance and signal writers use.
  return supabaseAdmin as unknown as {
    from(table: string): {
      upsert(
        row: Record<string, unknown> | Array<Record<string, unknown>>,
        options?: { onConflict?: string },
      ): Promise<{ error: { message: string } | null }>;
      update(row: Record<string, unknown>): {
        eq(column: string, value: unknown): Promise<{ error: { message: string } | null }>;
      };
      delete(): {
        eq(
          column: string,
          value: unknown,
        ): Promise<{ error: { message: string } | null }> & {
          eq(
            column: string,
            value: unknown,
          ): Promise<{ error: { message: string } | null }> & {
            eq(column: string, value: unknown): Promise<{ error: { message: string } | null }>;
          };
        };
      };
      select(columns: string): {
        eq(column: string, value: unknown): Promise<{ data: unknown; error: unknown }>;
      };
    };
  };
}

const TABLE = "github_app_installations";

/**
 * Shares granted repositories into the bound workspace — every workspace
 * member then sees them in the Map, Issues, and Consequence Memory (the
 * share table is workspace-scoped). Contributor attribution is the
 * installation account, so app-added shares can be cleanly unshared when
 * the installation later loses those repos, without touching repos a
 * member shared via OAuth.
 */
async function shareInstallationRepos(
  workspaceId: string,
  accountId: string,
  accountLogin: string,
  repositories: string[],
): Promise<void> {
  if (!repositories.length) return;
  const now = new Date().toISOString();
  await db()
    .from("team_workspace_repositories")
    .upsert(
      repositories.map((repository_full_name) => ({
        workspace_id: workspaceId,
        repository_full_name,
        contributor_github_user_id: accountId,
        contributor_github_login: accountLogin,
        updated_at: now,
      })),
      { onConflict: "workspace_id,repository_full_name" },
    );
}

async function unshareInstallationRepos(
  workspaceId: string,
  accountId: string,
  repositories: string[],
): Promise<void> {
  for (const repository_full_name of repositories) {
    await db()
      .from("team_workspace_repositories")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("repository_full_name", repository_full_name)
      .eq("contributor_github_user_id", accountId);
  }
}

/** Applies one parsed installation event. Returns false when not persisted. */
export async function syncInstallationEvent(event: InstallationEvent): Promise<boolean> {
  try {
    const client = db().from(TABLE);
    const now = new Date().toISOString();
    if (event.kind === "installation") {
      if (event.action === "deleted") {
        const { data } = await client
          .select("workspace_id, repositories")
          .eq("installation_id", event.installationId);
        const existing = (data as InstallationRow[] | null)?.[0];
        if (existing?.workspace_id && event.accountId && existing.repositories?.length) {
          await unshareInstallationRepos(
            existing.workspace_id,
            event.accountId,
            existing.repositories,
          );
        }
        const { error } = await client.delete().eq("installation_id", event.installationId);
        return !error;
      }
      const row: Record<string, unknown> = {
        installation_id: event.installationId,
        account_login: event.accountLogin,
        account_type: event.accountType,
        updated_at: now,
      };
      const { error } = await client.upsert(row, { onConflict: "installation_id" });
      if (error) return false;
      // Repository list + suspension ride along once the row exists; kept as
      // separate best-effort writes so a partial payload never loses the row.
      if (event.action === "created" && event.repositories.length) {
        await client
          .update({ repositories: event.repositories })
          .eq("installation_id", event.installationId);
        // If this installation is already bound (reinstall/repair), share
        // the granted repos into the workspace right away.
        const { data } = await client
          .select("workspace_id")
          .eq("installation_id", event.installationId);
        const bound = (data as InstallationRow[] | null)?.[0]?.workspace_id;
        if (bound && event.accountId) {
          await shareInstallationRepos(
            bound,
            event.accountId,
            event.accountLogin,
            event.repositories,
          );
        }
      }
      if (event.action === "suspend") {
        await client.update({ suspended_at: now }).eq("installation_id", event.installationId);
      }
      if (event.action === "unsuspend") {
        await client.update({ suspended_at: null }).eq("installation_id", event.installationId);
      }
      return true;
    }
    // repositories_changed: union/subtract against the stored list, and
    // mirror the change into the bound workspace's shared repositories.
    const { data, error } = await client
      .select("repositories, workspace_id")
      .eq("installation_id", event.installationId);
    if (error) return false;
    const existingRow = (data as InstallationRow[] | null)?.[0];
    const current = (existingRow?.repositories ?? []) as string[];
    const next =
      event.action === "added"
        ? [...new Set([...current, ...event.added])]
        : current.filter((name) => !event.removed.includes(name));
    const { error: updateError } = await client
      .update({ repositories: next, updated_at: now })
      .eq("installation_id", event.installationId);
    if (updateError) return false;
    const boundWorkspace = existingRow?.workspace_id;
    if (boundWorkspace && event.accountId) {
      if (event.action === "added") {
        await shareInstallationRepos(
          boundWorkspace,
          event.accountId,
          event.accountLogin,
          event.added,
        );
      } else {
        await unshareInstallationRepos(boundWorkspace, event.accountId, event.removed);
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Binds an installation to a workspace (called from the browser callback,
 * where the signed-in identity is known) and shares every granted repo with
 * the workspace. Best-effort throughout: returns what actually landed.
 */
export async function bindInstallation(
  installationId: string,
  workspaceId: string,
  contributor: { id: string; login: string },
): Promise<{ bound: boolean; repositoriesShared: number }> {
  try {
    const client = db().from(TABLE);
    const { data, error } = await client
      .select("repositories")
      .eq("installation_id", installationId);
    if (error) return { bound: false, repositoriesShared: 0 };
    const repositories = ((data as InstallationRow[] | null)?.[0]?.repositories ?? []) as string[];
    const now = new Date().toISOString();
    const { error: bindError } = await client.upsert(
      { installation_id: installationId, workspace_id: workspaceId, updated_at: now },
      { onConflict: "installation_id" },
    );
    if (bindError) return { bound: false, repositoriesShared: 0 };

    let shared = 0;
    if (repositories.length) {
      const links = db().from("team_workspace_repositories");
      const { error: linkError } = await links.upsert(
        repositories.map((repository_full_name) => ({
          workspace_id: workspaceId,
          repository_full_name,
          contributor_github_user_id: contributor.id,
          contributor_github_login: contributor.login,
          updated_at: now,
        })),
        { onConflict: "workspace_id,repository_full_name" },
      );
      if (!linkError) shared = repositories.length;
    }
    return { bound: true, repositoriesShared: shared };
  } catch {
    return { bound: false, repositoriesShared: 0 };
  }
}

/**
 * A read token for a workspace whose members installed the GitHub App but
 * never OAuth-connected GitHub. Minted from the App's own credentials for
 * the installation bound to this workspace — the same capability the PR
 * gate writes with. Without this fallback, App-only workspaces could see
 * their repos linked in the sidebar yet get no live issues, no org
 * analysis, and no consequence backfill anywhere in the product.
 * Returns null when the App is unconfigured or nothing is bound/live.
 */
export async function workspaceInstallationToken(workspaceId: string): Promise<string | null> {
  if (!githubAppConfigured()) return null;
  try {
    const { data, error } = await db()
      .from(TABLE)
      .select("installation_id, suspended_at")
      .eq("workspace_id", workspaceId);
    if (error) return null;
    const rows = (data as Array<Record<string, unknown>> | null) ?? [];
    for (const row of rows) {
      if (row["suspended_at"]) continue;
      const installationId = String(row["installation_id"] ?? "").trim();
      if (!installationId) continue;
      try {
        return (await installationToken(installationId)).token;
      } catch {
        // Try the next bound installation before giving up.
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The GitHub read token for a workspace request: the caller's OAuth token
 * when they connected GitHub themselves (broadest access), otherwise the
 * bound App installation's token. Permissions of the returned token are
 * unchanged — callers still only read repos linked to the workspace.
 */
export async function resolveWorkspaceReadToken(
  workspaceId: string,
  oauthToken?: string | null,
): Promise<string | null> {
  const trimmed = oauthToken?.trim();
  if (trimmed) return trimmed;
  return workspaceInstallationToken(workspaceId);
}

/**
 * A clone token for one repository: the caller's OAuth token when present,
 * else the App installation token of any workspace the repo is shared
 * into. The main worker mints this server-side and forwards it to the
 * sandbox server per run (gates/agent/native sessions) so private repos
 * clone without the operator PAT in the sandbox .env. The browser never
 * sees it. Returns null when no path can read the repo.
 */
export async function cloneTokenForRepository(
  repositoryFullName: string,
  oauthToken?: string | null,
): Promise<string | null> {
  const trimmed = oauthToken?.trim();
  if (trimmed) return trimmed;
  try {
    const { data, error } = await supabaseAdmin
      .from("team_workspace_repositories")
      .select("workspace_id")
      .eq("repository_full_name", repositoryFullName)
      .limit(5);
    if (error || !data) return null;
    for (const row of data as Array<{ workspace_id?: unknown }>) {
      const workspaceId = String(row.workspace_id ?? "").trim();
      if (!workspaceId) continue;
      const token = await resolveWorkspaceReadToken(workspaceId, null);
      if (token) return token;
    }
    return null;
  } catch {
    return null;
  }
}

/** Installations bound to a workspace, for the status line in the UI. */
export async function installationsForWorkspace(
  workspaceId: string,
): Promise<Array<{ accountLogin: string; repositories: string[]; suspended: boolean }>> {
  try {
    const { data, error } = await db()
      .from(TABLE)
      .select("account_login, repositories, suspended_at")
      .eq("workspace_id", workspaceId);
    if (error) return [];
    return (
      ((data as Array<Record<string, unknown>> | null) ?? []) as Array<Record<string, unknown>>
    ).map((row) => ({
      accountLogin: String(row["account_login"] ?? ""),
      repositories: Array.isArray(row["repositories"])
        ? (row["repositories"] as unknown[]).map(String)
        : [],
      suspended: Boolean(row["suspended_at"]),
    }));
  } catch {
    return [];
  }
}
