import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BookOpen,
  ChevronDown,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  Network,
  OctagonAlert,
  RefreshCw,
  ExternalLink,
  ArrowLeft,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionLabel } from "@/components/site/SectionLabel";
import { RepoSwitcherBar } from "@/components/graph/RepoSwitcherBar";
import { NykstBrand } from "@/components/brand/NykstLogo";
import { canonicalUrl, shareMeta } from "@/lib/seo";
import { githubBlobUrl, isSelfRepository } from "@/lib/code-links";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { subscribeToIngestion } from "@/lib/realtime";

export const Route = createFileRoute("/intelligence")({
  head: () => ({
    meta: [
      { title: "Nykst history: real repository evidence" },
      {
        name: "description",
        content:
          "Explore real repository structure, connections, changes, risks and architecture memory. Every source row opens the exact file.",
      },
      ...shareMeta({
        title: "Nykst history: real repository evidence",
        description:
          "A source-backed history and architecture view where every file opens directly.",
        path: "/intelligence",
      }),
    ],
    links: [{ rel: "canonical", href: canonicalUrl("/intelligence") }],
  }),
  component: IntelligencePage,
});

type EvidenceItem = {
  id: string;
  label: string;
  meta?: string;
  path?: string;
  line?: number;
  secondaryPath?: string;
  secondaryLine?: number;
  commitUrl?: string;
};

type EvidenceSection = {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  icon: LucideIcon;
  items: EvidenceItem[];
  empty: string;
};

type Ingestion = {
  repository_full_name?: string;
  created_at?: string;
  payload?: RepositorySnapshot;
};

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function fileName(path: string): string {
  return path.split("/").at(-1) ?? path;
}

function sourceHref(repository: string, ref: string | null, path?: string, line?: number) {
  return path
    ? githubBlobUrl({ repository, ref, path, ...(line === undefined ? {} : { line }) })
    : null;
}

function buildSections(snapshot: RepositorySnapshot): EvidenceSection[] {
  const repository = snapshot.repository?.full_name ?? "";
  const analysis = snapshot.analysis;
  const ref = snapshot.repository?.default_branch ?? analysis?.ref ?? null;
  const analyzed = analysis?.files ?? [];
  const filePaths = unique([
    ...analyzed.map((file) => file.path),
    ...(snapshot.files ?? []).filter((file) => file.type === "blob").map((file) => file.path ?? ""),
  ]).sort();
  const fileByPath = new Map(analyzed.map((file) => [file.path, file]));
  const structureItems = filePaths.map((path) => {
    const file = fileByPath.get(path);
    return {
      id: `file:${path}`,
      label: path,
      path,
      meta: file
        ? `${file.role} · ${file.language} · ${file.loc.toLocaleString("en-US")} lines`
        : "repository file",
    };
  });

  const edgeItems = (snapshot.dependency_graph?.edges ?? []).flatMap((edge, index) => {
    if (!edge.from && !edge.to) return [];
    return [
      {
        id: `edge:${index}:${edge.from ?? ""}:${edge.to ?? ""}`,
        label: `${edge.from ?? "unknown source"} → ${edge.to ?? "unknown target"}`,
        ...(edge.from ? { path: edge.from } : {}),
        ...(edge.to ? { secondaryPath: edge.to } : {}),
        meta: edge.kind === "external" ? "external connection" : "internal import",
      },
    ];
  });
  const resourceItems = (analysis?.resources ?? []).flatMap((resource) =>
    resource.uses.slice(0, 100).map((use) => ({
      id: `resource:${resource.id}:${use.path}:${use.line}`,
      label: `${resource.id} · ${use.path}`,
      path: use.path,
      line: use.line,
      meta: `resource use · line ${use.line}`,
    })),
  );

  const commits = snapshot.history?.commits ?? [];
  const changeItems = commits.flatMap((commit) => {
    const files = commit.files.length ? commit.files : [undefined];
    return files.map((path, index) => ({
      id: `commit:${commit.sha}:${index}:${path ?? ""}`,
      label: path ? `${path}` : commit.message.split("\n")[0] || commit.sha.slice(0, 7),
      ...(path ? { path } : {}),
      meta: `${commit.sha.slice(0, 7)} · ${commit.date.slice(0, 10)} · ${commit.author} · ${commit.message.split("\n")[0]}`,
      ...(commit.url ? { commitUrl: commit.url } : {}),
    }));
  });
  const pullItems = (snapshot.history?.pullRequests ?? []).flatMap((pull) =>
    pull.files.length
      ? pull.files.map((path, index) => ({
          id: `pr:${pull.number}:${index}:${path}`,
          label: path,
          path,
          meta: `PR #${pull.number} · ${pull.state} · ${pull.title}`,
          ...(pull.url ? { commitUrl: pull.url } : {}),
        }))
      : [
          {
            id: `pr:${pull.number}`,
            label: `PR #${pull.number} · ${pull.title}`,
            meta: `${pull.state} · ${pull.author}`,
            ...(pull.url ? { commitUrl: pull.url } : {}),
          },
        ],
  );

  const riskItems: EvidenceItem[] = [];
  for (const cycle of analysis?.cycles ?? []) {
    const paths = unique(cycle);
    if (!paths[0]) continue;
    riskItems.push({
      id: `cycle:${paths.join("|")}`,
      label: `Import cycle · ${paths.join(" → ")}`,
      path: paths[0],
      ...(paths[1] ? { secondaryPath: paths[1] } : {}),
      meta: `${paths.length} files in a circular dependency`,
    });
  }
  for (const file of analyzed) {
    for (const item of file.imports.filter((entry) => entry.kind === "unresolved")) {
      riskItems.push({
        id: `unresolved:${file.path}:${item.line}:${item.specifier}`,
        label: `${file.path} · unresolved ${item.specifier}`,
        path: file.path,
        line: item.line,
        meta: `unresolved import · line ${item.line}`,
      });
    }
  }
  for (const limitation of unique([
    ...(analysis?.limitations ?? []),
    ...(snapshot.history?.limitations ?? []),
  ])) {
    riskItems.push({
      id: `limit:${limitation}`,
      label: limitation,
      meta: "reported analysis limitation",
    });
  }

  const memoryItems = (analysis?.memory ?? []).flatMap((record) =>
    record.citations.map((citation, index) => ({
      id: `memory:${record.id}:${index}:${citation.path}`,
      label: `${record.title} · ${citation.path}`,
      path: citation.path,
      ...(citation.line === undefined ? {} : { line: citation.line }),
      meta: `${record.kind} · ${record.status ?? "unknown status"} · ${record.summary}`,
    })),
  );

  return [
    {
      id: "structure",
      title: "Repository structure",
      subtitle: "What exists",
      description: `${filePaths.length.toLocaleString("en-US")} real files from ${repository}. Click any file to open its source directly.`,
      icon: FileCode2,
      items: structureItems,
      empty: "This snapshot has no readable repository files.",
    },
    {
      id: "connections",
      title: "Connections and data",
      subtitle: "What connects to what",
      description: `${edgeItems.length.toLocaleString("en-US")} stored dependency links and ${resourceItems.length.toLocaleString("en-US")} real data-resource usages.`,
      icon: Network,
      items: [...edgeItems, ...resourceItems],
      empty: "No dependency edges or data-resource usages were stored in this snapshot.",
    },
    {
      id: "changes",
      title: "Change history",
      subtitle: "What changed",
      description: `${commits.length} commits and ${(snapshot.history?.pullRequests ?? []).length} pull requests in the saved repository history.`,
      icon: GitBranch,
      items: [...changeItems, ...pullItems],
      empty: "No commit or pull-request history is available in this snapshot.",
    },
    {
      id: "risk",
      title: "Risk and limits",
      subtitle: "Where to be careful",
      description: `${riskItems.length.toLocaleString("en-US")} evidence-backed risk or limitation findings. Nothing is added when the analyzer did not report it.`,
      icon: OctagonAlert,
      items: riskItems,
      empty: "No cycle, unresolved-import, or analyzer-limit finding was reported.",
    },
    {
      id: "memory",
      title: "System memory",
      subtitle: "Why the system is this way",
      description: `${memoryItems.length.toLocaleString("en-US")} citations from real ADRs, diagrams, migrations, contracts, or image references.`,
      icon: BookOpen,
      items: memoryItems,
      empty: "No evidence-backed memory citations were found in this snapshot.",
    },
  ];
}

function EvidenceLink({
  repository,
  ref,
  path,
  line,
  children,
}: {
  repository: string;
  ref: string | null;
  path?: string;
  line?: number;
  children: ReactNode;
}) {
  const href = sourceHref(repository, ref, path, line);
  if (!href) return <span className="text-muted-foreground">{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="group inline-flex min-w-0 items-center gap-1.5 text-left font-mono text-[11px] text-foreground underline decoration-primary/30 underline-offset-4 hover:decoration-primary"
    >
      <span className="truncate">{children}</span>
      <ExternalLink className="size-3 shrink-0 text-primary opacity-60 group-hover:opacity-100" />
    </a>
  );
}

function EvidenceRow({
  item,
  repository,
  ref,
}: {
  item: EvidenceItem;
  repository: string;
  ref: string | null;
}) {
  return (
    <li className="border-border/80 bg-surface/55 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <EvidenceLink
            repository={repository}
            ref={ref}
            {...(item.path ? { path: item.path } : {})}
            {...(item.line === undefined ? {} : { line: item.line })}
          >
            {item.path ? item.label : item.label}
          </EvidenceLink>
          {item.secondaryPath && (
            <>
              <span className="text-muted-foreground">→</span>
              <EvidenceLink
                repository={repository}
                ref={ref}
                {...(item.secondaryPath ? { path: item.secondaryPath } : {})}
                {...(item.secondaryLine === undefined ? {} : { line: item.secondaryLine })}
              >
                {fileName(item.secondaryPath)}
              </EvidenceLink>
            </>
          )}
        </div>
        {item.meta && (
          <p className="text-muted-foreground mt-1 truncate text-[10px] leading-relaxed">
            {item.meta}
          </p>
        )}
      </div>
      {item.commitUrl && (
        <a
          href={item.commitUrl}
          target="_blank"
          rel="noreferrer"
          className="text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center gap-1 text-[10px]"
        >
          <GitCommitHorizontal className="size-3" /> history
        </a>
      )}
    </li>
  );
}

function IntelligencePage() {
  const [snapshot, setSnapshot] = useState<RepositorySnapshot | null>(null);
  const [activeRepo, setActiveRepo] = useState<string | null>(null);
  const [realtimeTopic, setRealtimeTopic] = useState<string | null>(null);
  const [openSection, setOpenSection] = useState("structure");
  const [loading, setLoading] = useState(true);

  const loadLatest = useCallback(async (repository?: string | null) => {
    const loadSelf = async () => {
      const response = await fetch("/api/analysis/self", { cache: "no-store" });
      if (!response.ok) return false;
      const data = (await response.json()) as {
        repository?: string;
        snapshotPayload?: RepositorySnapshot;
      };
      if (!data.snapshotPayload) return false;
      setSnapshot(data.snapshotPayload);
      setActiveRepo(data.repository ?? data.snapshotPayload.repository?.full_name ?? null);
      return true;
    };
    try {
      if (repository && isSelfRepository(repository) && (await loadSelf())) return;
      const query = repository ? `?repo=${encodeURIComponent(repository)}` : "";
      const response = await fetch(`/api/integrations/github/latest${query}`, {
        cache: "no-store",
      });
      if (response.ok) {
        const data = (await response.json()) as {
          ingestion?: Ingestion | null;
          realtime?: { topic?: string };
        };
        if (data.realtime?.topic) setRealtimeTopic(data.realtime.topic);
        if (data.ingestion?.payload) {
          setSnapshot(data.ingestion.payload);
          setActiveRepo(
            data.ingestion.repository_full_name ??
              data.ingestion.payload.repository?.full_name ??
              null,
          );
          return;
        }
      }
      await loadSelf();
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("repo");
    if (requested) setActiveRepo(requested);
    void loadLatest(requested);
  }, [loadLatest]);

  useEffect(
    () => subscribeToIngestion(realtimeTopic, () => void loadLatest(activeRepo)),
    [activeRepo, loadLatest, realtimeTopic],
  );

  const sections = useMemo(() => (snapshot ? buildSections(snapshot) : []), [snapshot]);
  const repository = snapshot?.repository?.full_name ?? activeRepo ?? "";
  const ref = snapshot?.repository?.default_branch ?? snapshot?.analysis?.ref ?? null;

  const switchRepository = (repositoryName: string) => {
    setActiveRepo(repositoryName);
    setSnapshot(null);
    setLoading(true);
    const url = new URL(window.location.href);
    url.searchParams.set("repo", repositoryName);
    window.history.replaceState(null, "", url.toString());
    void loadLatest(repositoryName);
  };

  if (loading && !snapshot) {
    return (
      <main className="bg-background text-foreground flex min-h-screen items-center justify-center">
        <RefreshCw className="text-muted-foreground size-5 animate-spin" />
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main className="bg-background text-foreground min-h-screen">
        <header className="border-border flex items-center gap-3 border-b px-4 py-4 sm:px-6">
          <Link to="/graph" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" />
          </Link>
          <NykstBrand subtitle="History" size={26} />
        </header>
        <section className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
          <SectionLabel>Repository history</SectionLabel>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">
            No repository evidence yet.
          </h1>
          <p className="text-muted-foreground mt-4 text-sm leading-relaxed">
            Connect and analyse a repository first. This page will never fill the gaps with sample
            files or invented history.
          </p>
          <a
            href="/api/integrations/github/start"
            className="bg-primary text-primary-foreground mt-6 inline-flex rounded-lg px-4 py-2 text-xs font-semibold"
          >
            Connect GitHub
          </a>
        </section>
      </main>
    );
  }

  return (
    <main className="bg-background text-foreground min-h-screen">
      <header className="border-border sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-card/95 px-3 py-3 backdrop-blur sm:px-5">
        <Link
          to="/graph"
          className="border-border bg-surface text-muted-foreground hover:text-foreground inline-flex size-8 items-center justify-center rounded-lg border"
          aria-label="Back to graph"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <NykstBrand subtitle="History" size={26} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[11px] text-muted-foreground">{repository}</p>
          <p className="text-[10px] text-subtle-foreground">
            Real evidence · default branch {ref ?? "unknown"}
          </p>
        </div>
        <RepoSwitcherBar
          activeRepo={repository}
          onSwitch={switchRepository}
          onAnalyzed={switchRepository}
        />
      </header>

      <section className="mx-auto w-full max-w-5xl px-3 py-6 sm:px-6 sm:py-10">
        <SectionLabel>History and architecture</SectionLabel>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          One system. Open the evidence.
        </h1>
        <p className="text-muted-foreground mt-3 max-w-2xl text-sm leading-relaxed">
          Each header is one real part of this repository. Open a header, then click a file,
          dependency, commit, or citation to go straight to the source. There is no preview layer
          and no seeded content.
        </p>

        <div className="border-border mt-8 overflow-hidden rounded-2xl border">
          {sections.map((section) => {
            const Icon = section.icon;
            const isOpen = openSection === section.id;
            return (
              <section key={section.id} className="border-border last:border-b-0 border-b">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenSection(isOpen ? "" : section.id)}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-4 text-left transition-colors sm:px-5",
                    isOpen ? "bg-surface" : "bg-card hover:bg-surface/70",
                  )}
                >
                  <Icon
                    className={cn(
                      "size-4 shrink-0",
                      isOpen ? "text-primary" : "text-muted-foreground",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{section.title}</span>
                    <span className="text-muted-foreground mt-0.5 block text-[11px]">
                      {section.subtitle} · {section.items.length.toLocaleString("en-US")} evidence
                      items
                    </span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "text-muted-foreground size-4 shrink-0 transition-transform",
                      isOpen && "rotate-180 text-foreground",
                    )}
                  />
                </button>
                {isOpen && (
                  <div className="bg-card/70 px-4 pb-5 sm:px-5">
                    <p className="text-muted-foreground border-border border-b py-3 text-xs leading-relaxed">
                      {section.description}
                    </p>
                    {section.items.length ? (
                      <ul className="mt-3 max-h-[min(62vh,720px)] space-y-2 overflow-y-auto pr-1">
                        {section.items.map((item) => (
                          <EvidenceRow
                            key={item.id}
                            item={item}
                            repository={repository}
                            ref={ref}
                          />
                        ))}
                      </ul>
                    ) : (
                      <p className="text-muted-foreground mt-4 rounded-lg border border-dashed border-border px-3 py-4 text-xs">
                        {section.empty}
                      </p>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {snapshot.analysis?.stats && (
          <p className="text-muted-foreground mt-4 font-mono text-[10px]">
            {snapshot.analysis.stats.analyzedFiles.toLocaleString("en-US")} analyzed files ·{" "}
            {snapshot.analysis.stats.internalEdges.toLocaleString("en-US")} internal connections ·{" "}
            {snapshot.analysis.stats.loc.toLocaleString("en-US")} lines · generated{" "}
            {snapshot.analysis.generatedAt}
          </p>
        )}
      </section>
    </main>
  );
}
