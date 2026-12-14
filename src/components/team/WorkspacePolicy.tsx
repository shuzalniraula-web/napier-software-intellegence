import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { DEFAULT_POLICY, type WorkspacePolicy as Policy } from "@/lib/workspace-policy";
import { apiErrorMessage, readJsonSafe } from "@/lib/safe-json";

type Decision = {
  id: string;
  sequence: number;
  event_type: string;
  actor_github_login: string;
  subject: string;
  payload: Record<string, unknown>;
  hash: string;
  created_at: string;
};
type Member = { github_user_id: string; github_login: string; role: string };
type Grant = {
  id: string;
  github_user_id: string;
  action: string;
  repository: string | null;
  path: string | null;
  effect: "allow" | "deny";
  created_at: string;
};

async function read<T>(response: Response): Promise<T> {
  const data = await readJsonSafe(response);
  if (!response.ok) throw new Error(apiErrorMessage(data, response.status));
  if (data === null) throw new Error(apiErrorMessage(data, response.status));
  return data as T;
}

/** Company operating policy: one risk budget across every connected repo. */
export function WorkspacePolicy({ workspaceId }: { workspaceId: string }) {
  const [policy, setPolicy] = useState<Policy>(DEFAULT_POLICY);
  const [protectedText, setProtectedText] = useState("");
  const [ownersText, setOwnersText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [ledgerVerified, setLedgerVerified] = useState<boolean | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [grantMember, setGrantMember] = useState("");
  const [grantAction, setGrantAction] = useState("draft");
  const [grantRepo, setGrantRepo] = useState("");
  const [grantPath, setGrantPath] = useState("");
  const [grantEffect, setGrantEffect] = useState<"allow" | "deny">("allow");
  const [grantSaving, setGrantSaving] = useState(false);
  const [retentionDays, setRetentionDays] = useState(2557);
  const [ledgerNotice, setLedgerNotice] = useState("");

  useEffect(() => {
    let active = true;
    const url = `/api/team/workspaces/${encodeURIComponent(workspaceId)}/policy`;
    fetch(url)
      .then((response) => read<{ policy: Policy }>(response))
      .then((data) => {
        if (!active) return;
        setPolicy(data.policy);
        setProtectedText(data.policy.protectedPaths.join("\n"));
        setOwnersText(
          Object.entries(data.policy.ownerOverrides)
            .map(([path, owner]) => `${path}=${owner}`)
            .join("\n"),
        );
      })
      .catch(() => active && setError("Could not load the operating policy."))
      .finally(() => active && setLoading(false));
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/decisions`)
      .then((response) =>
        response.ok
          ? (response.json() as Promise<{
              entries: Decision[];
              verification: { valid: boolean };
            }>)
          : null,
      )
      .then((data) => {
        if (!active || !data) return;
        setDecisions(data.entries);
        setLedgerVerified(data.verification.valid);
      })
      .catch(() => active && setLedgerVerified(null));
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}`)
      .then((response) =>
        response.ok ? (response.json() as Promise<{ members?: Member[] }>) : null,
      )
      .then((data) => {
        if (!active || !data) return;
        setMembers(data.members ?? []);
        setGrantMember((current) => current || (data.members ?? [])[0]?.github_user_id || "");
      })
      .catch(() => undefined);
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/permissions`)
      .then((response) =>
        response.ok ? (response.json() as Promise<{ grants: Grant[]; actions: string[] }>) : null,
      )
      .then((data) => {
        if (!active || !data) return;
        setGrants(data.grants);
        setActions(data.actions);
      })
      .catch(() => undefined);
    fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/decisions/settings`)
      .then((response) =>
        response.ok ? (response.json() as Promise<{ retentionDays: number }>) : null,
      )
      .then((data) => active && data && setRetentionDays(data.retentionDays))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const save = async () => {
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const next: Policy = {
        ...policy,
        protectedPaths: protectedText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 100),
        ownerOverrides: Object.fromEntries(
          ownersText
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => line.split(/=(.*)/s))
            .filter((parts) => parts.length >= 2 && parts[0] && parts[1])
            .slice(0, 100),
        ),
      };
      const data = await read<{ policy: Policy }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/policy`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(next),
        }),
      );
      setPolicy(data.policy);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the operating policy.");
    } finally {
      setSaving(false);
    }
  };

  const addGrant = async () => {
    if (!grantMember || !grantAction) return;
    setGrantSaving(true);
    setError("");
    try {
      const data = await read<{ grants: Grant[] }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/permissions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            githubUserId: grantMember,
            action: grantAction,
            repository: grantRepo.trim() || null,
            path: grantPath.trim() || null,
            effect: grantEffect,
          }),
        }),
      );
      setGrants(data.grants);
      setGrantRepo("");
      setGrantPath("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add permission.");
    } finally {
      setGrantSaving(false);
    }
  };

  const removeGrant = async (id: string) => {
    try {
      const data = await read<{ grants: Grant[] }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/permissions`, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
        }),
      );
      setGrants(data.grants);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove permission.");
    }
  };

  const saveRetention = async () => {
    setLedgerNotice("");
    try {
      await read<{ retentionDays: number }>(
        await fetch(`/api/team/workspaces/${encodeURIComponent(workspaceId)}/decisions/settings`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ retentionDays }),
        }),
      );
      setLedgerNotice("Retention saved.");
    } catch (cause) {
      setLedgerNotice(cause instanceof Error ? cause.message : "Apply the audit migration first.");
    }
  };

  if (loading)
    return (
      <div className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" /> Loading operating policy…
      </div>
    );

  return (
    <section className="max-w-2xl space-y-4 rounded-2xl border border-border bg-card/60 p-5">
      <div>
        <h2 className="text-base font-semibold">Guard Policy</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          One risk budget for every repository in this workspace. Enforced when an agent acts.
        </p>
      </div>

      <label className="block space-y-1.5">
        <span className="text-xs font-medium">Minimum guard score to act</span>
        <input
          type="number"
          min={0}
          max={100}
          value={policy.maxRiskScore}
          onChange={(event) => setPolicy({ ...policy, maxRiskScore: Number(event.target.value) })}
          className="border-border bg-background w-32 rounded-lg border px-3 py-2 text-sm"
        />
        <span className="text-muted-foreground block text-[10px]">
          Lower scores are riskier. Changes below this score are blocked.
        </span>
      </label>

      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={policy.requireReviewForHighBlast}
          onChange={(event) =>
            setPolicy({ ...policy, requireReviewForHighBlast: event.target.checked })
          }
          className="size-4"
        />
        Require owner review for high-blast changes
      </label>

      <label className="block space-y-1.5">
        <span className="text-xs font-medium">Protected paths</span>
        <textarea
          value={protectedText}
          onChange={(event) => setProtectedText(event.target.value)}
          rows={4}
          placeholder={"src/payments\nsrc/auth"}
          className="border-border bg-background w-full rounded-lg border p-3 font-mono text-xs outline-none focus:border-primary"
        />
        <span className="text-muted-foreground block text-[10px]">
          One path or folder per line.
        </span>
      </label>

      <label className="block space-y-1.5">
        <span className="text-xs font-medium">Path owners</span>
        <textarea
          value={ownersText}
          onChange={(event) => setOwnersText(event.target.value)}
          rows={4}
          placeholder={"src/payments=@ada"}
          className="border-border bg-background w-full rounded-lg border p-3 font-mono text-xs outline-none focus:border-primary"
        />
        <span className="text-muted-foreground block text-[10px]">One `path=@owner` per line.</span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save policy"}
        </button>
        {saved && <span className="text-emerald-500 text-xs">Saved across the workspace.</span>}
        {error && <span className="text-destructive text-xs">{error}</span>}
      </div>

      <div className="border-border border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">Finer permissions</span>
          <span className="text-muted-foreground text-[10px]">
            Specific grants override roles. A deny always wins.
          </span>
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <select
            value={grantMember}
            onChange={(event) => setGrantMember(event.target.value)}
            className="border-border bg-background rounded-lg border px-2.5 py-2 text-xs"
          >
            {!members.length && <option value="">Apply migration to load members</option>}
            {members.map((member) => (
              <option key={member.github_user_id} value={member.github_user_id}>
                {member.github_login} · {member.role}
              </option>
            ))}
          </select>
          <select
            value={grantAction}
            onChange={(event) => setGrantAction(event.target.value)}
            className="border-border bg-background rounded-lg border px-2.5 py-2 text-xs"
          >
            {(actions.length ? actions : ["draft", "approve", "publish"]).map((action) => (
              <option key={action} value={action}>
                {action}
              </option>
            ))}
          </select>
          <input
            value={grantRepo}
            onChange={(event) => setGrantRepo(event.target.value)}
            placeholder="repository (optional)"
            className="border-border bg-background rounded-lg border px-2.5 py-2 text-xs"
          />
          <input
            value={grantPath}
            onChange={(event) => setGrantPath(event.target.value)}
            placeholder="path or folder (optional)"
            className="border-border bg-background rounded-lg border px-2.5 py-2 text-xs"
          />
          <select
            value={grantEffect}
            onChange={(event) => setGrantEffect(event.target.value as "allow" | "deny")}
            className="border-border bg-background rounded-lg border px-2.5 py-2 text-xs"
          >
            <option value="allow">Allow</option>
            <option value="deny">Deny</option>
          </select>
          <button
            type="button"
            onClick={() => void addGrant()}
            disabled={grantSaving || !grantMember}
            className="border-border bg-surface hover:bg-surface-2 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50"
          >
            {grantSaving ? "Adding…" : "Add grant"}
          </button>
        </div>
        <div className="mt-2 space-y-1">
          {grants.slice(0, 8).map((grant) => (
            <div
              key={grant.id}
              className="border-border bg-background/60 flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2 text-[10px]"
            >
              <span className="text-primary font-mono uppercase">{grant.effect}</span>
              <span className="font-medium">{grant.action}</span>
              <span className="text-muted-foreground">{grant.github_user_id}</span>
              {grant.repository && (
                <span className="text-muted-foreground font-mono">{grant.repository}</span>
              )}
              {grant.path && <span className="text-muted-foreground font-mono">{grant.path}</span>}
              <button
                type="button"
                onClick={() => void removeGrant(grant.id)}
                className="text-muted-foreground hover:text-destructive ml-auto"
              >
                Remove
              </button>
            </div>
          ))}
          {!grants.length && (
            <p className="text-muted-foreground text-[10px]">
              No specific grants yet — role defaults apply.
            </p>
          )}
        </div>
      </div>

      <div className="border-border border-t pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold">Decision ledger</span>
          <span className="text-muted-foreground text-[10px]">
            {ledgerVerified === null
              ? "Not configured — apply the ledger migration."
              : ledgerVerified
                ? "Hash chain verified"
                : "Hash chain broken"}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="text-muted-foreground flex items-center gap-2 text-[10px]">
            Retention
            <input
              type="number"
              min={30}
              max={36500}
              value={retentionDays}
              onChange={(event) => setRetentionDays(Number(event.target.value))}
              className="border-border bg-background w-24 rounded border px-2 py-1 text-xs"
            />
            days
          </label>
          <button
            type="button"
            onClick={() => void saveRetention()}
            className="border-border bg-surface hover:bg-surface-2 rounded border px-2.5 py-1 text-[10px]"
          >
            Save retention
          </button>
          <a
            href={`/api/team/workspaces/${encodeURIComponent(workspaceId)}/decisions/export?format=jsonl`}
            className="border-border bg-surface hover:bg-surface-2 rounded border px-2.5 py-1 text-[10px]"
          >
            Export JSONL
          </a>
          <a
            href={`/api/team/workspaces/${encodeURIComponent(workspaceId)}/decisions/export?format=csv`}
            className="border-border bg-surface hover:bg-surface-2 rounded border px-2.5 py-1 text-[10px]"
          >
            Export CSV
          </a>
          {ledgerNotice && (
            <span className="text-muted-foreground text-[10px]">{ledgerNotice}</span>
          )}
        </div>
        <div className="mt-2 space-y-1">
          {decisions.slice(0, 6).map((entry) => (
            <div
              key={entry.id}
              className="border-border bg-background/60 rounded-lg border px-2.5 py-2 text-[10px]"
            >
              <span className="text-primary font-mono uppercase">{entry.event_type}</span>
              <span className="text-muted-foreground">
                {" "}
                · {entry.actor_github_login} · {entry.subject}
              </span>
              <span className="text-muted-foreground ml-2 font-mono">
                {entry.hash.slice(0, 10)}
              </span>
            </div>
          ))}
          {!decisions.length && (
            <p className="text-muted-foreground text-[10px]">
              Guarded changes and policy saves will appear here.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
