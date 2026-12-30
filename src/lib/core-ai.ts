import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { buildCoworkContext } from "@/lib/cowork-context";
import {
  COWORK_MAX_CONTEXT_CHARS,
  isSafeCoworkSourcePath,
  type CoworkAgentProfile,
  type CoworkPillarId,
} from "@/lib/cowork";
import { redactSource } from "@/lib/source-redaction";

export type CoreAiPillar = "code" | "architecture" | "impact" | "history" | "memory";

export const CORE_AI_PILLAR_META: Record<
  CoreAiPillar,
  { label: string; shortLabel: string; prompt: string }
> = {
  code: {
    label: "Code Analysis",
    shortLabel: "Code",
    prompt:
      "Explain the selected implementation precisely and surface only concrete code-level risks.",
  },
  architecture: {
    label: "Architecture",
    shortLabel: "Architecture",
    prompt:
      "Explain the selected area's boundaries, dependencies, and responsibility from proven repository evidence.",
  },
  impact: {
    label: "Impact",
    shortLabel: "Impact",
    prompt:
      "Explain what a change to the selected area can affect, including proven callers, entry points, and tests.",
  },
  history: {
    label: "History",
    shortLabel: "History",
    prompt:
      "Explain why the selected area changed using commits, pull requests, and source versions that are present.",
  },
  memory: {
    label: "Memory",
    shortLabel: "Memory",
    prompt:
      "Surface durable decisions, constraints, and prior context that the repository evidence actually proves.",
  },
};

const CORE_TO_COWORK_PILLAR: Record<CoreAiPillar, CoworkPillarId> = {
  code: "code_analysis",
  architecture: "architecture",
  impact: "impact",
  history: "history",
  memory: "memory",
};

export type CoreAiFileEvidence = {
  path: string;
  content?: string;
  sha?: string;
  legacyVersions: Array<{
    sha: string;
    date: string;
    author: string;
    message: string;
    content: string;
  }>;
  imports: Array<{ target: string; line: number; resolved: boolean }>;
  dependents: Array<{ path: string; line: number; commitSha: string }>;
  commits: Array<Record<string, unknown>>;
  pullRequests: Array<Record<string, unknown>>;
  coChange: Array<{ path: string; count: number }>;
  blindSpots: string[];
};

export type CoreAiSource = {
  id: string;
  kind: "file" | "commit" | "pull_request";
  label: string;
  strength: "exact" | "verified";
  path?: string;
  line?: number;
  lineCount?: number;
  sha?: string;
  pullRequest?: number;
  url?: string;
};

export type CoreAiEvidenceBundle = {
  context: string;
  sources: CoreAiSource[];
  exactSourceCount: number;
  verifiedFileCount: number;
  repository: string;
  ref: string;
  blobSha?: string;
};

const CORE_AGENT: CoworkAgentProfile = {
  id: "napier-core",
  name: "Napier Core",
  task: "Answer the user's question from live repository evidence across code, architecture, impact, history, and memory.",
  pillars: ["code_analysis", "architecture", "impact", "history", "memory"],
};

function text(record: unknown, key: string) {
  if (!record || typeof record !== "object") return "";
  const value = (record as Record<string, unknown>)[key];
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function recordValue(record: unknown, key: string) {
  if (!record || typeof record !== "object") return undefined;
  return (record as Record<string, unknown>)[key];
}

function safeHttpsUrl(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function fileUrl(repositoryUrl: string | undefined, ref: string, path: string, line?: number) {
  const repository = safeHttpsUrl(repositoryUrl);
  if (!repository) return undefined;
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const base = `${repository.replace(/\/$/, "")}/blob/${encodeURIComponent(ref)}/${encodedPath}`;
  return line ? `${base}#L${line}` : base;
}

function numberedSource(content: string, maxCharacters = 12_000) {
  const redacted = redactSource(content);
  const truncated = redacted.length > maxCharacters;
  const source = redacted.slice(0, maxCharacters);
  const lines = source.split("\n");
  return {
    truncated,
    lineCount: lines.length,
    text: lines.map((line, index) => `${index + 1}: ${line}`).join("\n"),
  };
}

function uniqueSources(sources: CoreAiSource[]) {
  const seen = new Set<string>();
  return sources.filter((source) => {
    const key = `${source.kind}:${source.path ?? ""}:${source.sha ?? ""}:${source.pullRequest ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return { unavailable: true };
  }
}

function compactCommit(record: unknown) {
  const commit = recordValue(record, "commit");
  const author = recordValue(commit, "author");
  const url =
    safeHttpsUrl(recordValue(record, "url")) ?? safeHttpsUrl(recordValue(record, "html_url"));
  return {
    sha: text(record, "sha").slice(0, 100),
    message: redactSource(text(record, "message")).slice(0, 2_000),
    author: redactSource(text(author, "name") || text(record, "author")).slice(0, 300),
    date: text(author, "date") || text(record, "date"),
    ...(url ? { url } : {}),
  };
}

function compactPullRequest(record: unknown) {
  const numberValue = recordValue(record, "number");
  const number = typeof numberValue === "number" ? numberValue : Number(text(record, "number"));
  const url =
    safeHttpsUrl(recordValue(record, "url")) ?? safeHttpsUrl(recordValue(record, "html_url"));
  return {
    number: Number.isFinite(number) ? number : null,
    title: redactSource(text(record, "title")).slice(0, 500),
    author: redactSource(text(record, "author")).slice(0, 300),
    state: text(record, "state").slice(0, 100),
    merged_at: text(record, "merged_at") || text(record, "mergedAt"),
    ...(url ? { url } : {}),
  };
}

/**
 * Builds a bounded, real-repository evidence envelope for the Core 5 AI.
 * Demo graph claims and generated incident/issue guesses are intentionally excluded.
 */
export function buildCoreAiEvidence(args: {
  node: GraphNode;
  snapshot?: RepositorySnapshot;
  fileEvidence?: CoreAiFileEvidence | null;
  question: string;
  pillar?: CoreAiPillar;
  memoryTurns?: { q: string; a: string }[];
}): CoreAiEvidenceBundle {
  const snapshot = args.snapshot;
  const repository = snapshot?.repository?.full_name ?? "";
  if (!snapshot || !repository) {
    return {
      context: "",
      sources: [],
      exactSourceCount: 0,
      verifiedFileCount: 0,
      repository: "",
      ref: "",
    };
  }

  const pillar = args.pillar ?? "code";
  const coworkPillar = CORE_TO_COWORK_PILLAR[pillar];
  const projected = buildCoworkContext({
    node: args.node,
    related: [],
    snapshot,
    question: args.question,
    agents: [{ ...CORE_AGENT, pillars: [coworkPillar] }],
    memoryTurns: args.memoryTurns ?? [],
  });
  const ref = snapshot.analysis?.ref ?? snapshot.repository?.default_branch ?? "main";
  const repositoryUrl = snapshot.repository?.html_url;
  const rawSources: CoreAiSource[] = [];
  const fileEvidence = args.fileEvidence;
  const safeFileEvidence =
    fileEvidence && isSafeCoworkSourcePath(fileEvidence.path) ? fileEvidence : null;

  if (safeFileEvidence) {
    const exactUrl = fileUrl(repositoryUrl, ref, safeFileEvidence.path);
    rawSources.push({
      id: "",
      kind: "file",
      label: safeFileEvidence.path,
      strength: safeFileEvidence.content ? "exact" : "verified",
      path: safeFileEvidence.path,
      ...(safeFileEvidence.sha ? { sha: safeFileEvidence.sha } : {}),
      ...(safeFileEvidence.content
        ? { lineCount: safeFileEvidence.content.split("\n").length }
        : {}),
      ...(exactUrl ? { url: exactUrl } : {}),
    });
  }

  const knownPaths = new Set(
    snapshot.analysis?.files.map((file) => file.path) ??
      (snapshot.files ?? [])
        .map((file) => file.path)
        .filter((path): path is string => Boolean(path)),
  );
  const scopePaths = new Set([
    ...projected.sourcePaths,
    ...(args.node.analysisRef?.paths ?? []),
    ...(args.node.detail?.path ? [args.node.detail.path] : []),
  ]);
  for (const path of scopePaths) {
    if (!isSafeCoworkSourcePath(path) || !knownPaths.has(path)) continue;
    if (rawSources.some((source) => source.path === path)) continue;
    const verifiedUrl = fileUrl(repositoryUrl, ref, path);
    rawSources.push({
      id: "",
      kind: "file",
      label: path,
      strength: "verified",
      path,
      ...(verifiedUrl ? { url: verifiedUrl } : {}),
    });
    if (rawSources.length >= 8) break;
  }

  const commits: unknown[] =
    safeFileEvidence?.commits ?? snapshot.history?.commits ?? snapshot.commits ?? [];
  for (const commit of commits.slice(0, 8)) {
    const metadata = compactCommit(commit);
    if (!metadata.sha) continue;
    rawSources.push({
      id: "",
      kind: "commit",
      label: `${metadata.sha.slice(0, 8)} · ${metadata.message.split("\n")[0] ?? ""}`.trim(),
      strength: "exact",
      sha: metadata.sha,
      ...(metadata.url
        ? { url: metadata.url }
        : repositoryUrl
          ? { url: `${repositoryUrl.replace(/\/$/, "")}/commit/${metadata.sha}` }
          : {}),
    });
  }

  const pullRequests: unknown[] =
    safeFileEvidence?.pullRequests ??
    snapshot.history?.pullRequests ??
    snapshot.pull_requests ??
    [];
  for (const pullRequest of pullRequests.slice(0, 6)) {
    const metadata = compactPullRequest(pullRequest);
    if (!metadata.number || metadata.number <= 0) continue;
    rawSources.push({
      id: "",
      kind: "pull_request",
      label: `#${metadata.number} · ${metadata.title}`.trim(),
      strength: "exact",
      pullRequest: metadata.number,
      ...(metadata.url
        ? { url: metadata.url }
        : repositoryUrl
          ? { url: `${repositoryUrl.replace(/\/$/, "")}/pull/${metadata.number}` }
          : {}),
    });
  }

  const sources = uniqueSources(rawSources).map((source, index) => ({
    ...source,
    id: `S${index + 1}`,
  }));
  const exactFile = safeFileEvidence?.content
    ? {
        path: safeFileEvidence.path,
        sha: safeFileEvidence.sha ?? null,
        source: numberedSource(safeFileEvidence.content),
        imports: safeFileEvidence.imports.slice(0, 80),
        dependents: safeFileEvidence.dependents
          .filter((item) => isSafeCoworkSourcePath(item.path))
          .slice(0, 80),
        commits: safeFileEvidence.commits.slice(0, 12).map(compactCommit),
        pull_requests: safeFileEvidence.pullRequests.slice(0, 8).map(compactPullRequest),
        co_change: safeFileEvidence.coChange
          .filter((item) => isSafeCoworkSourcePath(item.path))
          .slice(0, 20),
        blind_spots: safeFileEvidence.blindSpots
          .map((item) => redactSource(item).slice(0, 1_000))
          .slice(0, 20),
        historical_versions: safeFileEvidence.legacyVersions.slice(0, 8).map((version) => ({
          sha: version.sha,
          date: version.date,
          author: redactSource(version.author).slice(0, 300),
          message: redactSource(version.message).slice(0, 1_000),
        })),
      }
    : null;

  const verifiedFileCount = snapshot.analysis?.files.length ?? snapshot.files?.length ?? 0;
  const payload: Record<string, unknown> = {
    live_repository: {
      name: repository,
      ref,
      url: safeHttpsUrl(repositoryUrl) ?? null,
      analyzed_file_count: verifiedFileCount,
      analysis_method: snapshot.analysis?.method ?? null,
    },
    selected_scope: {
      id: args.node.id,
      kind: args.node.kind,
      label: args.node.label,
      pillar,
      path: args.node.detail?.path ?? null,
      analysis_paths: args.node.analysisRef?.paths.slice(0, 40) ?? [],
    },
    pillar_evidence: parseJson(projected.pillarContexts[coworkPillar] ?? "{}"),
    verified_scope: parseJson(projected.scope),
    exact_file: exactFile,
    evidence_sources: sources.map((source) => ({
      id: source.id,
      kind: source.kind,
      label: source.label,
      strength: source.strength,
      path: source.path ?? null,
      sha: source.sha ?? null,
      pull_request: source.pullRequest ?? null,
      url: source.url ?? null,
    })),
    evidence_boundaries: [
      "Only the evidence in this envelope may support factual claims.",
      "Verified analysis metadata can prove paths and structure, but not source behavior unless exact source text is included.",
      "No runtime logs, traces, deployment state, ownership, or production outcome were supplied unless explicitly present above.",
      "When evidence is insufficient, state what is unknown instead of filling the gap with general software knowledge.",
    ],
  };

  let context = JSON.stringify(payload);
  if (context.length > COWORK_MAX_CONTEXT_CHARS) {
    payload["pillar_evidence"] = {
      omitted: true,
      reason:
        "The pillar evidence exceeded the safe request limit; use the remaining supplied evidence.",
    };
    context = JSON.stringify(payload);
  }
  if (context.length > COWORK_MAX_CONTEXT_CHARS && exactFile) {
    payload["exact_file"] = {
      ...exactFile,
      source: numberedSource(exactFile.source.text.replace(/^\d+: /gm, ""), 8_000),
    };
    context = JSON.stringify(payload);
  }
  if (context.length > COWORK_MAX_CONTEXT_CHARS) {
    payload["verified_scope"] = {
      omitted: true,
      reason: "The verified scope exceeded the safe request limit.",
    };
    context = JSON.stringify(payload);
  }
  if (context.length > COWORK_MAX_CONTEXT_CHARS) {
    context = JSON.stringify({
      live_repository: payload["live_repository"],
      selected_scope: payload["selected_scope"],
      evidence_sources: sources.slice(0, 12).map((source) => ({
        id: source.id,
        kind: source.kind,
        label: source.label,
        strength: source.strength,
        path: source.path ?? null,
        sha: source.sha ?? null,
        pull_request: source.pullRequest ?? null,
        url: source.url ?? null,
      })),
      evidence_boundaries: payload["evidence_boundaries"],
      note: "Detailed evidence was omitted to keep the request within the safe size limit.",
    });
  }

  return {
    context: redactSource(context),
    sources,
    exactSourceCount: exactFile ? 1 : 0,
    verifiedFileCount,
    repository,
    ref,
    ...(safeFileEvidence?.sha ? { blobSha: safeFileEvidence.sha } : {}),
  };
}

/** Keeps only citations that resolve to evidence actually supplied to the model. */
export function extractGroundedCitations(answer: string, sources: CoreAiSource[]) {
  const citedIds = new Set(
    [...answer.matchAll(/\[(S\d+)\]/gi)].map((match) => match[1]!.toUpperCase()),
  );
  const selected = sources.filter((source) => citedIds.has(source.id.toUpperCase()));
  return selected.map((source) => {
    const match = source.path
      ? answer.match(new RegExp(`${source.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(\\d+)`))
      : null;
    const candidateLine = Number(match?.[1]);
    const line =
      source.line ??
      (Number.isFinite(candidateLine) &&
      candidateLine > 0 &&
      (!source.lineCount || candidateLine <= source.lineCount)
        ? candidateLine
        : undefined);
    return {
      ...source,
      ...(source.path ? { line } : {}),
    };
  });
}

/** Returns citation IDs that do not exist in the supplied evidence envelope. */
export function unsupportedCoreAiCitations(answer: string, sources: CoreAiSource[]) {
  const known = new Set(sources.map((source) => source.id.toUpperCase()));
  return [
    ...new Set(
      [...answer.matchAll(/\[(S\d+)\]/gi)]
        .map((match) => match[1]!.toUpperCase())
        .filter((id) => !known.has(id)),
    ),
  ];
}

export function coreAiPrompt(args: {
  question: string;
  pillar: CoreAiPillar;
  sources: CoreAiSource[];
}) {
  const meta = CORE_AI_PILLAR_META[args.pillar];
  const sourceList = args.sources
    .map((source) => `${source.id}: ${source.kind} — ${source.label} (${source.strength})`)
    .join("\n");
  return [
    `Answer this question using only the LIVE_REPOSITORY_EVIDENCE envelope.`,
    `Primary lens: ${meta.label}. ${meta.prompt}`,
    "Start with the direct answer. Keep it concise, concrete, and calm.",
    "Cite every material factual claim with one or more supplied source IDs, for example [S1].",
    "Never invent a source ID, path, line, commit, pull request, behavior, owner, incident, test result, deployment state, or production outcome.",
    "Separate observed evidence from inference. State unknowns plainly.",
    "Do not give generic software advice and do not propose edits unless the user explicitly asks.",
    `Available evidence sources:\n${sourceList || "No source records are available."}`,
    `Question: ${args.question}`,
  ].join("\n\n");
}
