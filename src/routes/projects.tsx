import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ROLES, canView, setRoleId, useRole, type RoleId } from "@/lib/access";
import { childrenOf, getOrg, type GraphNode } from "@/lib/graph-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/projects")({
  head: () => ({
    meta: [
      { title: "Projects — Nykst" },
      {
        name: "description",
        content:
          "Every project Nykst derived from your connected organization. Open one to explore its overview graph and intelligence memory.",
      },
      { property: "og:title", content: "Projects — Nykst" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ProjectsPage,
});

const PROVIDER_LABEL: Record<string, string> = {
  github: "GitHub",
  gitlab: "GitLab",
  bitbucket: "Bitbucket",
  azure: "Azure DevOps",
};

const LANG_TONE: Record<string, string> = {
  TypeScript: "var(--node-capability)",
  Go: "var(--node-domain)",
  Python: "var(--node-file)",
  Java: "var(--node-service)",
  Kotlin: "var(--node-module)",
  Swift: "var(--node-module)",
  HCL: "var(--node-service)",
};

const LEVEL_TONE: Record<string, string> = {
  Low: "var(--node-file)",
  Moderate: "var(--node-module)",
  High: "var(--node-capability)",
  Critical: "var(--destructive)",
};

function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function updatedLabel(id: string) {
  const opts = ["2h ago", "yesterday", "3 days ago", "6 days ago", "2 weeks ago", "1 month ago"];
  return opts[hash(`${id}#updated`) % opts.length];
}

function metric(node: GraphNode, label: string) {
  return node.metrics?.find((m) => m.label === label)?.value;
}

function ProjectCard({ node, onOpen }: { node: GraphNode; onOpen: (n: GraphNode) => void }) {
  const lang = node.language ?? "TypeScript";
  return (
    <button
      onClick={() => onOpen(node)}
      className="border-border bg-card/60 lift hover:lift-hover hover:border-primary/50 group flex flex-col rounded-2xl border p-5 text-left backdrop-blur"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="text-muted-foreground block truncate font-mono text-[11px]">
            {node.repo}
          </span>
          <h2 className="group-hover:text-primary mt-1 truncate text-[15px] font-semibold tracking-tight transition-colors">
            {node.label}
          </h2>
        </div>
        <span
          className="shrink-0 rounded-full px-2 py-0.5 text-[9px] font-medium tracking-[0.14em] uppercase"
          style={{
            background: `color-mix(in oklab, ${LEVEL_TONE[node.blast.level]} 16%, transparent)`,
            color: LEVEL_TONE[node.blast.level],
          }}
        >
          {node.blast.level} blast
        </span>
      </div>

      <p className="text-muted-foreground mt-2.5 line-clamp-2 text-[12px] leading-relaxed">
        {node.summary}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
        <span className="flex items-center gap-1.5">
          <span
            className="size-2 rounded-full"
            style={{ background: LANG_TONE[lang] ?? "var(--node-file)" }}
          />
          {lang}
        </span>
        {metric(node, "Services") && (
          <span className="text-muted-foreground">
            <span className="text-foreground font-medium">{metric(node, "Services")}</span> services
          </span>
        )}
        {metric(node, "Engineers") && (
          <span className="text-muted-foreground">
            <span className="text-foreground font-medium">{metric(node, "Engineers")}</span>{" "}
            engineers
          </span>
        )}
        <span className="text-muted-foreground font-mono">{node.owners[0]}</span>
      </div>

      <div className="border-border mt-4 flex items-center justify-between border-t pt-3 text-[11px]">
        <span className="text-muted-foreground">Updated {updatedLabel(node.id)}</span>
        <span className="text-primary flex items-center gap-1 font-medium">
          Open
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
      </div>
    </button>
  );
}

function ProjectsPage() {
  const navigate = useNavigate();
  const role = useRole();
  const [orgSlug, setOrgSlug] = useState("acme");
  const [provider, setProvider] = useState("github");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    setOrgSlug(localStorage.getItem("nykst.org") ?? "acme");
    setProvider(localStorage.getItem("nykst.provider") ?? "github");
  }, []);

  const root = useMemo(() => getOrg(orgSlug), [orgSlug]);
  const projects = useMemo(
    () => childrenOf(root).filter((n) => canView(role, n)),
    [root, role],
  );
  const restricted = childrenOf(root).length - projects.length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        (p.repo ?? "").toLowerCase().includes(q) ||
        p.summary.toLowerCase().includes(q),
    );
  }, [projects, query]);

  const openProject = (node: GraphNode) => {
    if (typeof window !== "undefined") localStorage.setItem("nykst.project", node.id);
    navigate({ to: "/graph" });
  };

  const openFullGraph = () => {
    if (typeof window !== "undefined") localStorage.removeItem("nykst.project");
    navigate({ to: "/graph" });
  };

  return (
    <main className="relative min-h-screen overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "var(--gradient-hero)" }}
      />
      <div className="pointer-events-none absolute inset-0 bg-grid" />

      <header className="border-border relative flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
        <Link to="/" className="flex shrink-0 items-center gap-2.5">
          <span className="glow-ring bg-primary block size-2 rounded-full" />
          <span className="text-[13px] font-semibold tracking-[0.24em] uppercase">Nykst</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="border-border bg-surface flex items-center gap-2 rounded-full border px-3 py-1 text-xs">
            <span className="text-muted-foreground">Role</span>
            <select
              value={role.id}
              onChange={(e) => setRoleId(e.target.value as RoleId)}
              className="bg-transparent text-xs outline-none"
            >
              {ROLES.map((r) => (
                <option key={r.id} value={r.id} className="bg-card">
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <div className="border-border text-muted-foreground flex items-center gap-2 rounded-full border px-3 py-1 text-xs">
            <span className="bg-primary size-1.5 rounded-full" />
            {root.label}
            <span className="text-muted-foreground/60">
              · {PROVIDER_LABEL[provider] ?? provider}
            </span>
          </div>
        </div>
      </header>

      <section className="relative mx-auto max-w-6xl px-6 py-10">
        <div className="animate-rise flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-primary text-xs tracking-[0.3em] uppercase">Your organization</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-balance md:text-4xl">
              {projects.length} projects derived from {root.label}
            </h1>
            <p className="text-muted-foreground mt-2 max-w-xl text-sm leading-relaxed">
              Each project is a core domain Nykst inferred from your code. Open one to see its
              overview graph and the intelligence memory behind it.
            </p>
          </div>
          <button
            onClick={openFullGraph}
            className="border-border bg-surface hover:bg-surface-2 shrink-0 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors"
          >
            Open full graph →
          </button>
        </div>

        <div className="animate-rise mt-6" style={{ animationDelay: "60ms" }}>
          <div className="border-border bg-surface flex items-center gap-2 rounded-xl border px-3 py-2.5">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="text-muted-foreground shrink-0"
              aria-hidden
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects, repositories or descriptions"
              className="placeholder:text-muted-foreground/60 min-w-0 flex-1 bg-transparent text-sm outline-none"
              aria-label="Search projects"
            />
            {restricted > 0 && (
              <span className="text-muted-foreground shrink-0 text-[11px]">
                {restricted} restricted for {role.name.toLowerCase()}
              </span>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="border-border bg-card/50 mt-6 rounded-2xl border p-10 text-center">
            <p className="text-sm font-medium">No projects match “{query}”.</p>
            <p className="text-muted-foreground mt-1 text-sm">
              Try a different name, repository or keyword.
            </p>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => (
              <ProjectCard key={p.id} node={p} onOpen={openProject} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
