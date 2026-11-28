import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";
import type { WorkspacePolicy } from "@/lib/workspace-policy";

type WorkspaceItem = {
  id: string;
  name: string;
  repositories: string[];
  policy: WorkspacePolicy;
  inherited: boolean;
};
type CompanyGraph = {
  owner: string;
  workspaces: WorkspaceItem[];
  companyPolicy: WorkspacePolicy;
  repositories: string[];
};

export const Route = createFileRoute("/company")({
  component: CompanyPage,
});

function CompanyPage() {
  const [graph, setGraph] = useState<CompanyGraph | null>(null);
  const [budget, setBudget] = useState(60);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/company/graph")
      .then((response) => (response.ok ? (response.json() as Promise<CompanyGraph>) : null))
      .then((data) => {
        if (!active || !data) return;
        setGraph(data);
        setBudget(data.companyPolicy.maxRiskScore);
      })
      .catch(() => active && setError("Could not load the company graph."));
    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    setSaved(false);
    setError("");
    try {
      const response = await fetch("/api/company/policy", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...graph?.companyPolicy, maxRiskScore: budget }),
      });
      if (!response.ok) throw new Error("Apply 20261128020000_company_graph.sql to save.");
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save company policy.");
    }
  };

  return (
    <main className="bg-background min-h-screen px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <div>
          <p className="text-primary font-mono text-[10px] tracking-[0.2em] uppercase">One company</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Company graph</h1>
          <p className="text-muted-foreground mt-1 text-xs">
            Every workspace, repository and inherited guard in one place.
          </p>
        </div>

        <section className="border-border bg-card/60 rounded-2xl border p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold">Company risk budget</span>
            <input
              type="number"
              min={0}
              max={100}
              value={budget}
              onChange={(event) => setBudget(Number(event.target.value))}
              className="border-border bg-background w-24 rounded-lg border px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => void save()}
              className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              Save
            </button>
            {saved && <span className="text-emerald-500 text-xs">Saved and inherited.</span>}
            {error && <span className="text-destructive text-xs">{error}</span>}
          </div>
          <p className="text-muted-foreground mt-2 text-[10px]">
            Workspaces without their own policy inherit this budget automatically.
          </p>
        </section>

        {!graph ? (
          <div className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" /> Loading company graph…
          </div>
        ) : (
          <div className="space-y-2">
            {graph.workspaces.map((workspace) => (
              <article key={workspace.id} className="border-border bg-card/60 rounded-xl border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold">{workspace.name}</h2>
                  <span className="text-muted-foreground text-[10px]">
                    {workspace.repositories.length} repos · guard {workspace.policy.maxRiskScore}
                    {workspace.inherited ? " · inherited" : " · overridden"}
                  </span>
                  <Link
                    to="/team/$workspaceId"
                    params={{ workspaceId: workspace.id }}
                    search={{ workspaceId: undefined }}
                    className="text-primary ml-auto text-[11px]"
                  >
                    Open workspace →
                  </Link>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {workspace.repositories.slice(0, 10).map((repo) => (
                    <span key={repo} className="border-border bg-background/60 rounded border px-1.5 py-0.5 font-mono text-[9px]">
                      {repo}
                    </span>
                  ))}
                </div>
              </article>
            ))}
            {!graph.workspaces.length && (
              <p className="text-muted-foreground text-sm">Create a Team Workspace to begin.</p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
