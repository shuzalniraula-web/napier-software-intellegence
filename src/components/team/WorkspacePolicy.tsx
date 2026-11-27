import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { DEFAULT_POLICY, type WorkspacePolicy as Policy } from "@/lib/workspace-policy";

async function read<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Could not load policy.");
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
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not save the operating policy.",
      );
    } finally {
      setSaving(false);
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
        <h2 className="text-base font-semibold">Operating policy</h2>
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
          onChange={(event) =>
            setPolicy({ ...policy, maxRiskScore: Number(event.target.value) })
          }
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
        <span className="text-muted-foreground block text-[10px]">One path or folder per line.</span>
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
    </section>
  );
}
