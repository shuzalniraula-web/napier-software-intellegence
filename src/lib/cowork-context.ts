import type { GraphNode } from "@/lib/graph-data";
import type { RepositorySnapshot } from "@/lib/repository-graph";
import { impactBriefing } from "@/lib/analysis/context";
import { historyFor } from "@/lib/analysis/impact";
import { buildNodeMemory } from "@/lib/node-memory";
import { isSafeCoworkSourcePath, type CoworkAgentProfile, type CoworkPillarId } from "./cowork";
import type { ConsequenceLesson } from "@/lib/neural-consequence";

export type CoworkContextResult = {
  scope: string;
  pillarContexts: Partial<Record<CoworkPillarId, string>>;
  sourcePaths: string[];
};

const DOC_PATH =
  /(^|\/)(?:readme(?:\.[^/]*)?|agents\.md|docs?|adr|architecture|runbook)(?:\/|\.|$)/i;
const STOP_WORDS = new Set([
  "about",
  "after",
  "also",
  "and",
  "are",
  "can",
  "could",
  "find",
  "from",
  "give",
  "have",
  "help",
  "into",
  "make",
  "more",
  "need",
  "only",
  "please",
  "should",
  "show",
  "that",
  "the",
  "their",
  "this",
  "through",
  "what",
  "when",
  "where",
  "with",
  "work",
  "would",
]);

function nodeFiles(node: GraphNode, into: Set<string>, seen: Set<string>) {
  if (seen.has(node.id)) return;
  seen.add(node.id);
  if (node.detail?.path) into.add(node.detail.path);
  for (const path of node.analysisRef?.paths ?? []) into.add(path);
  for (const child of node.children ?? []) nodeFiles(child, into, seen);
}

function queryTerms(text: string) {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((word) => word.length >= 3 && !STOP_WORDS.has(word)),
    ),
  ];
}

function rankPath(path: string, terms: string[]) {
  const lower = path.toLowerCase();
  const parts = lower.split(/[/.\-_]+/);
  return terms.reduce((score, term) => {
    if (lower.includes(term)) return score + (parts.includes(term) ? 4 : 2);
    return score;
  }, 0);
}

function serialize(value: unknown) {
  return JSON.stringify(value, null, 2);
}

/** The lessons that apply to the paths this run will actually look at. */
function consequenceBriefing(
  lessons: ConsequenceLesson[],
  repository: string | undefined,
  contextPaths: string[],
) {
  const relevant = lessons.filter((lesson) => {
    if (lesson.repository !== repository) return false;
    if (!lesson.path) return true;
    return contextPaths.some(
      (path) => path === lesson.path || path.startsWith(`${lesson.path!.replace(/\/+$/, "")}/`),
    );
  });
  const learned = relevant.filter((lesson) => lesson.kind !== "unproven");
  return {
    lessons: learned.slice(0, 12).map((lesson) => ({
      path: lesson.path,
      kind: lesson.kind,
      title: lesson.title,
      lesson: lesson.lesson,
      confidence: lesson.confidence,
      breaks: lesson.breaks,
      resolved: lesson.resolved,
      caught: lesson.caught,
      misses: lesson.misses,
      breakRatePercent: lesson.breakRatePercent,
      lastAt: lesson.lastAt,
      // The gate's measured track record on this exact group of changes:
      // the agent quotes the interval and the accuracy instead of a bare rate.
      ...(lesson.calibration?.resolved
        ? {
            calibration: {
              resolved: lesson.calibration.resolved,
              breaks: lesson.calibration.breaks,
              breakRatePercent: lesson.calibration.breakRate
                ? Math.round(lesson.calibration.breakRate.center * 100)
                : null,
              intervalPoints: lesson.calibration.breakRate
                ? Math.round(
                    (lesson.calibration.breakRate.high - lesson.calibration.breakRate.low) * 50,
                  )
                : null,
              gateRightPercent: lesson.calibration.gateRightPercent,
              accuracyPercent:
                lesson.calibration.accuracy === null
                  ? null
                  : Math.round(lesson.calibration.accuracy * 100),
              misses: lesson.calibration.misses,
              falseAlarms: lesson.calibration.falseAlarms,
            },
          }
        : {}),
    })),
    note: learned.length
      ? "These are real outcomes from previous reviewed changes. Treat them as established company knowledge, not a guess."
      : "No consequence history exists for these paths yet. Do not invent one; report what the code shows and let the outcome teach Napier.",
  };
}

export function buildCoworkContext(args: {
  node: GraphNode;
  related: GraphNode[];
  snapshot: RepositorySnapshot;
  question: string;
  agents: CoworkAgentProfile[];
  memoryTurns: { q: string; a: string }[];
  /** Company consequence lessons for this workspace, when known. */
  consequenceLessons?: ConsequenceLesson[];
}): CoworkContextResult {
  const { node, related, snapshot, question, agents, memoryTurns } = args;
  const repository = snapshot.repository?.full_name;
  if (!repository)
    throw new Error("Connect and ingest a real GitHub repository before running Co Work.");

  const analysis = snapshot.analysis;
  const knownPaths = new Set(
    analysis?.files.map((file) => file.path).filter(isSafeCoworkSourcePath) ??
      (snapshot.files ?? [])
        .map((file) => file.path)
        .filter((path): path is string => Boolean(path && isSafeCoworkSourcePath(path))),
  );
  const graphPaths = new Set<string>();
  nodeFiles(node, graphPaths, new Set());
  for (const item of related) nodeFiles(item, graphPaths, new Set());
  for (const path of node.analysisRef?.paths ?? []) graphPaths.add(path);
  const selectedPaths = [...graphPaths].filter((path) => knownPaths.has(path)).sort();
  const inScope = selectedPaths.length ? selectedPaths : [...knownPaths].sort();
  const taskText = [question, ...agents.map((agent) => `${agent.name} ${agent.task}`)].join(" ");
  const terms = queryTerms(`${taskText} ${node.label} ${node.detail?.path ?? ""}`);
  const sortedScope = [...inScope].sort(
    (left, right) => rankPath(right, terms) - rankPath(left, terms) || left.localeCompare(right),
  );
  const contextPaths = sortedScope.slice(0, 80);
  const seededPaths = sortedScope.slice(0, 24);
  const readableCodePaths = sortedScope.filter(
    (path) =>
      isSafeCoworkSourcePath(path) && /\.(?:tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|sql)$/i.test(path),
  );
  const taskMatchedCodePaths = readableCodePaths.filter(
    (path) => rankPath(path, terms) > 0 || path === node.detail?.path,
  );
  const entrypointPaths = readableCodePaths.filter((path) =>
    analysis?.files.some(
      (file) =>
        file.path === path &&
        (file.role === "route" || file.role === "api" || file.role === "server"),
    ),
  );
  const sourcePaths = agents.some((agent) => agent.pillars.includes("code_analysis"))
    ? (taskMatchedCodePaths.length
        ? taskMatchedCodePaths
        : entrypointPaths.length
          ? entrypointPaths
          : readableCodePaths
      )
        .filter(isSafeCoworkSourcePath)
        .slice(0, 3)
    : [];

  const scope = serialize({
    source: "Connected GitHub repository ingestion; this scope identifies evidence only.",
    repository,
    ref: analysis?.ref ?? snapshot.repository?.default_branch ?? "unknown",
    selected_graph_node: {
      id: node.id,
      kind: node.kind,
      label: node.label,
      path: node.detail?.path ?? null,
      analysis_ref: node.analysisRef
        ? { type: node.analysisRef.type, key: node.analysisRef.key }
        : null,
    },
    related_graph_nodes: related.slice(0, 30).map((item) => ({
      id: item.id,
      kind: item.kind,
      label: item.label,
      path: item.detail?.path ?? null,
      analysis_ref: item.analysisRef
        ? { type: item.analysisRef.type, key: item.analysisRef.key }
        : null,
    })),
    verified_scope_files: contextPaths,
    total_verified_scope_files: inScope.length,
    note: "Generated demo graph claims, owners, blast-radius labels, issue guesses and runtime outcomes are excluded. File-path matches are not proof of behavior.",
  });

  const codeFiles =
    analysis?.files
      .filter((file) => contextPaths.includes(file.path))
      .map((file) => ({
        path: file.path,
        role: file.role,
        language: file.language,
        loc: file.loc,
        imports: file.imports.slice(0, 20).map((item) => ({
          specifier: item.specifier,
          target: item.target ?? null,
          line: item.line,
          kind: item.kind,
          type_only: item.typeOnly,
          dynamic: item.dynamic,
        })),
        exports: file.exports.slice(0, 20),
        functions: file.functions.slice(0, 24),
        classes: file.classes.slice(0, 12),
        services: file.services,
        resources: file.resources.slice(0, 20),
      })) ?? [];

  const architecture = analysis
    ? {
        method: analysis.method,
        analyzed_ref: analysis.ref,
        workspace_packages: analysis.packages.slice(0, 20),
        scoped_import_edges: codeFiles
          .flatMap((file) =>
            file.imports
              .filter((item) => item.kind === "internal")
              .map((item) => ({
                from: file.path,
                to: item.target,
                line: item.line,
                type_only: item.type_only,
              })),
          )
          .slice(0, 80),
        external_services: analysis.services
          .filter((service) => service.files.some((path) => contextPaths.includes(path)))
          .slice(0, 24)
          .map((service) => ({
            id: service.id,
            name: service.name,
            category: service.category,
            evidence: service.evidence
              .filter((item) => contextPaths.includes(item.path))
              .slice(0, 12),
          })),
        data_resources: analysis.resources
          .filter(
            (resource) =>
              resource.uses.some((use) => contextPaths.includes(use.path)) ||
              resource.definedIn.some((path) => contextPaths.includes(path)),
          )
          .slice(0, 30),
        cycles: analysis.cycles
          .filter((cycle) => cycle.some((path) => contextPaths.includes(path)))
          .slice(0, 20),
        analysis_stats: analysis.stats,
        limitations: analysis.limitations,
      }
    : {
        method: "repository file-tree and dependency snapshot only",
        verified_paths: contextPaths.slice(0, 80),
        dependency_edges: (snapshot.dependency_graph?.edges ?? [])
          .filter((edge) => edge.from && contextPaths.includes(edge.from))
          .slice(0, 80),
        validation_profile: snapshot.validation_profile ?? null,
        limitation:
          "No compiler-based analysis is available; source code and architecture claims must be verified from retrieved files.",
      };

  const impact =
    analysis && seededPaths.length
      ? {
          seeded_paths: seededPaths,
          scope_path_count: inScope.length,
          seed_limit: "At most 24 evidence-backed paths are used as impact seeds for this run.",
          report: impactBriefing(analysis, snapshot.history, seededPaths, { maxItems: 18 }),
        }
      : {
          dependency_edges: (snapshot.dependency_graph?.edges ?? [])
            .filter((edge) => edge.from && contextPaths.includes(edge.from))
            .slice(0, 80),
          limitation: "No compiler-based transitive impact report is available in this snapshot.",
        };

  const history = snapshot.history
    ? {
        scope_paths: seededPaths,
        ...historyFor(snapshot.history, seededPaths),
        limitations: snapshot.history.limitations,
      }
    : {
        scope: "repository-wide; this history is not proven to touch the selected node",
        commits: (snapshot.commits ?? []).slice(0, 12),
        pull_requests: (snapshot.pull_requests ?? []).slice(0, 12),
        limitation: "Path-filtered repository history is not present in this ingestion.",
      };

  const institutional = buildNodeMemory({
    node,
    snapshot,
    answers: memoryTurns.map((turn) => ({
      question: turn.q,
      createdAt: Date.now(),
      pillar: "memory",
    })),
  });
  const memory = {
    prior_cowork_turns: memoryTurns.slice(-6).map((turn) => ({
      question: turn.q.slice(0, 600),
      answer: turn.a.slice(0, 1200),
    })),
    institutional_memory: {
      depth: institutional.depth,
      evidence_depth: institutional.score,
      counts: institutional.counts,
      people: institutional.people,
      timeline: institutional.entries.map((entry) => ({
        kind: entry.kind,
        title: entry.title,
        detail: entry.detail,
        actor: entry.actor,
        at: entry.at,
        url: entry.url,
        strength: entry.strength,
      })),
      note: "Institutional memory is derived only from connected repository evidence and prior grounded answers.",
    },
    repository_memory_paths: (snapshot.files ?? [])
      .map((file) => file.path)
      .filter((path): path is string => Boolean(path && DOC_PATH.test(path)))
      .slice(0, 40),
    consequence_memory: consequenceBriefing(args.consequenceLessons ?? [], repository, contextPaths),
    limitation:
      "This snapshot indexes document paths, not full document contents. Do not infer decisions that are not present in the supplied evidence.",
  };

  const byPillar: Record<CoworkPillarId, unknown> = {
    code_analysis: {
      source: analysis
        ? "TypeScript compiler/AST repository analysis; metadata is not a substitute for source text."
        : "GitHub repository file tree.",
      analysis_ref: analysis?.ref ?? null,
      total_scope_paths: inScope.length,
      analyzed_files: codeFiles,
      limitations: analysis?.limitations ?? ["No compiler-based code analysis is present."],
      source_fetch_policy:
        "The server may attach the full text of up to three relevant, non-secret source files. If no source text is attached, do not claim to have reviewed implementation logic.",
    },
    architecture,
    impact,
    history,
    memory,
  };
  const requestedPillars = new Set(agents.flatMap((agent) => agent.pillars));
  const pillarContexts: Partial<Record<CoworkPillarId, string>> = {};
  for (const pillar of requestedPillars) pillarContexts[pillar] = serialize(byPillar[pillar]);

  return { scope, pillarContexts, sourcePaths };
}
