import { historyFor, indexAnalysis, levelFor } from "./analysis/impact";
import { languageLabel } from "./analysis/languages";
import type { AnalysisIndex } from "./analysis/impact";
import type { AnalyzedFile, RepoAnalysis, RepoHistory } from "./analysis/types";
import type { FileDetail, GraphNode, NodeKind } from "./graph-data";
import type { RepositorySnapshot } from "./repository-graph";

type SystemContext = {
  repoName: string;
  analysis: RepoAnalysis;
  history?: RepoHistory;
  index: AnalysisIndex;
};

type EntrySubfeature = {
  key: string;
  label: string;
  entries: AnalyzedFile[];
};

type FeatureArea = {
  key: string;
  label: string;
  subfeatures: Map<string, EntrySubfeature>;
};

const ROUTE_ROLES = new Set<AnalyzedFile["role"]>(["route", "api"]);
const ROUTE_MARKERS = new Set(["routes", "pages", "app"]);
const ROUTE_METADATA = new Set([
  "index",
  "page",
  "route",
  "layout",
  "loading",
  "error",
  "not-found",
  "__root",
]);
const ACRONYMS: Record<string, string> = {
  ai: "AI",
  api: "API",
  ci: "CI",
  cli: "CLI",
  github: "GitHub",
  jira: "Jira",
  mcp: "MCP",
  oauth: "OAuth",
  sdk: "SDK",
  slack: "Slack",
  ui: "UI",
};

function titleCase(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ACRONYMS[word.toLowerCase()] ?? `${word[0]!.toUpperCase()}${word.slice(1)}`)
    .join(" ");
}

function stableId(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "root"
  );
}

function graphNodeId(parentId: string, kind: NodeKind, key: string) {
  return `${parentId}/${kind}:${stableId(key)}|`;
}

function baseName(path: string) {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.[^.]+$/, "");
}

function routeTokens(path: string) {
  const withoutExtension = path.replace(/\.[^/.]+$/, "");
  const parts = withoutExtension.split("/");
  let markerIndex = -1;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (ROUTE_MARKERS.has(parts[index]!.toLowerCase())) {
      markerIndex = index;
      break;
    }
  }
  const routeParts = markerIndex >= 0 ? parts.slice(markerIndex + 1) : [parts.at(-1) ?? path];
  return routeParts.flatMap((part) => part.split(".")).filter(Boolean);
}

function visibleRouteTokens(tokens: string[]) {
  return tokens.filter((token) => {
    const lower = token.toLowerCase();
    return !ROUTE_METADATA.has(lower) && !lower.startsWith("_") && !lower.startsWith("$");
  });
}

function routeGrouping(file: AnalyzedFile) {
  const tokens = routeTokens(file.path);
  const lower = tokens.map((token) => token.toLowerCase());
  const apiIndex = lower.findIndex((token) => token === "api" || token.startsWith("api-"));
  const isApi = file.role === "api" || apiIndex >= 0;

  if (isApi) {
    const afterApi = visibleRouteTokens(tokens.slice(apiIndex >= 0 ? apiIndex + 1 : 0));
    const areaToken = afterApi[0] ?? "api";
    const subfeatureToken = afterApi[1];
    return {
      areaKey: areaToken.toLowerCase(),
      areaLabel: areaToken.toLowerCase() === "api" ? "API" : titleCase(areaToken),
      subfeatureKey: subfeatureToken?.toLowerCase() ?? "endpoints",
      subfeatureLabel: subfeatureToken ? titleCase(subfeatureToken) : "API endpoints",
    };
  }

  const visible = visibleRouteTokens(tokens);
  const areaToken =
    visible[0] ??
    (tokens.some((token) => token.toLowerCase() === "index") ? "home" : "application");
  const subfeatureToken = visible.slice(1).slice(0, 2).join("-");
  const areaLabel = areaToken === "application" ? "Application shell" : titleCase(areaToken);
  return {
    areaKey: areaToken.toLowerCase(),
    areaLabel,
    subfeatureKey: subfeatureToken ? subfeatureToken.toLowerCase() : "entrypoint",
    subfeatureLabel: subfeatureToken
      ? titleCase(subfeatureToken)
      : file.role === "route"
        ? `${areaLabel} page`
        : "Entry point",
  };
}

function sourceArea(file: AnalyzedFile) {
  const parts = file.path.split("/");
  const srcIndex = parts.lastIndexOf("src");
  const start = srcIndex >= 0 ? srcIndex + 1 : 0;
  const directories = parts.slice(start, -1);
  const pathPrefix = srcIndex > 1 ? `${parts.slice(0, srcIndex).join("/")} · ` : "";
  const bucket = directories.length ? directories.slice(0, 2).join("/") : "repository-root";
  return `${pathPrefix}${bucket}`;
}

function readablePathArea(area: string) {
  return area
    .split(" · ")
    .map((part) => part.split("/").map(titleCase).join(" / "))
    .join(" · ");
}

function unique(values: string[]) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function languageOf(files: AnalyzedFile[]) {
  const counts = new Map<string, number>();
  for (const file of files) {
    const label = languageLabel(file.language);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  if (!counts.size) return undefined;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const [first, second] = sorted;
  if (first && second) return `Mixed ${first[0]} / ${second[0]}`;
  return first?.[0];
}

function pathMetrics(paths: string[], ctx: SystemContext) {
  const cleanPaths = unique(paths).filter((path) => ctx.index.files.has(path));
  const inside = new Set(cleanPaths);
  const records = cleanPaths.map((path) => ctx.index.files.get(path)!);
  const dependencies = new Set<string>();
  const dependents = new Set<string>();
  const runtimeDependents = new Set<string>();
  const runtimeEntryPoints = new Set<string>();
  let importEdges = 0;
  for (const path of cleanPaths) {
    for (const edge of ctx.index.dependencies.get(path) ?? []) {
      importEdges += 1;
      if (!inside.has(edge.path)) dependencies.add(edge.path);
    }
    for (const edge of ctx.index.dependents.get(path) ?? []) {
      if (inside.has(edge.path)) continue;
      dependents.add(edge.path);
      if (!edge.typeOnly && ctx.index.files.get(edge.path)?.role !== "test") {
        runtimeDependents.add(edge.path);
        if (
          ctx.index.files.get(edge.path)?.role === "route" ||
          ctx.index.files.get(edge.path)?.role === "api"
        )
          runtimeEntryPoints.add(edge.path);
      }
    }
  }
  const services = new Set(records.flatMap((file) => file.services));
  const directories = new Set(cleanPaths.map((path) => path.split("/").slice(0, -1).join("/")));
  const owners = ctx.history
    ? historyFor(ctx.history, cleanPaths)
        .authors.slice(0, 3)
        .map((author) => `@${author.name}`)
    : [];
  const loc = records.reduce((total, file) => total + file.loc, 0);
  return {
    paths: cleanPaths,
    records,
    dependencies: [...dependencies].sort(),
    dependents: [...dependents].sort(),
    importEdges,
    owners,
    loc,
    language: languageOf(records),
    blast: {
      services: services.size,
      modules: directories.size,
      files: cleanPaths.length + runtimeDependents.size,
      teams: 0,
      level: levelFor(runtimeDependents.size, runtimeEntryPoints.size, ctx.analysis.files.length),
    } as const,
  };
}

function fileNode(path: string, parentId: string, ctx: SystemContext): GraphNode | null {
  const file = ctx.index.files.get(path);
  if (!file) return null;
  const metrics = pathMetrics([path], ctx);
  const fileHistory = ctx.history ? historyFor(ctx.history, [path]) : null;
  const importedBy = (ctx.index.dependents.get(path) ?? []).map((edge) => edge.path);
  const testPaths = unique(importedBy).filter(
    (dependent) => ctx.index.files.get(dependent)?.role === "test",
  );
  const detail: FileDetail = {
    path,
    language: languageLabel(file.language),
    loc: file.loc,
    classes: file.classes,
    functions: file.functions,
    tests: testPaths,
    history: (fileHistory?.commits ?? []).slice(0, 10).map((commit) => ({
      when: commit.date.slice(0, 10),
      who: commit.author,
      what: commit.message,
    })),
  };
  return {
    id: `${parentId}/file:${stableId(path)}|`,
    kind: "file",
    label: path.split("/").at(-1) ?? path,
    summary: `${file.role} file · ${file.loc.toLocaleString("en-US")} LOC · ${file.exports.length} exports · ${(ctx.index.dependencies.get(path) ?? []).length} analyzed imports.`,
    metrics: [
      { label: "LOC", value: String(file.loc) },
      { label: "Imports", value: String((ctx.index.dependencies.get(path) ?? []).length) },
      { label: "Imported by", value: String(importedBy.length) },
      { label: "Exports", value: String(file.exports.length) },
    ],
    owners: metrics.owners,
    dependencies: metrics.dependencies,
    dependents: metrics.dependents,
    blast: metrics.blast,
    repo: ctx.repoName,
    ...(metrics.language ? { language: metrics.language } : {}),
    detail,
    expandable: false,
    analysisRef: { type: "file", key: path, paths: [path] },
  };
}

function fileNodes(paths: string[], parentId: string, ctx: SystemContext) {
  return unique(paths)
    .map((path) => fileNode(path, parentId, ctx))
    .filter((node): node is GraphNode => node !== null);
}

function groupNode(
  parentId: string,
  key: string,
  kind: NodeKind,
  label: string,
  paths: string[],
  children: GraphNode[],
  summary: string,
  refType: NonNullable<GraphNode["analysisRef"]>["type"],
  ctx: SystemContext,
): GraphNode {
  const metrics = pathMetrics(paths, ctx);
  const id = graphNodeId(parentId, kind, key);
  const entryPoints = metrics.records.filter((file) => ROUTE_ROLES.has(file.role)).length;
  return {
    id,
    kind,
    label,
    summary,
    metrics: [
      { label: "Source files", value: String(metrics.paths.length) },
      { label: "Lines of code", value: metrics.loc.toLocaleString("en-US") },
      { label: "Import edges", value: String(metrics.importEdges) },
      { label: "Entry points", value: String(entryPoints) },
    ],
    owners: metrics.owners,
    dependencies: metrics.dependencies.slice(0, 200),
    dependents: metrics.dependents.slice(0, 200),
    blast: metrics.blast,
    repo: ctx.repoName,
    ...(metrics.language ? { language: metrics.language } : {}),
    children,
    expandable: children.length > 0,
    analysisRef: { type: refType, key, paths: metrics.paths },
  };
}

function directoryNodes(paths: string[], parentId: string, ctx: SystemContext) {
  const buckets = new Map<string, string[]>();
  for (const path of unique(paths)) {
    const file = ctx.index.files.get(path);
    if (!file) continue;
    const bucket = sourceArea(file);
    const members = buckets.get(bucket) ?? [];
    members.push(path);
    buckets.set(bucket, members);
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([bucket, members]) => {
      const nodeId = graphNodeId(parentId, "module", bucket);
      const cleanMembers = unique(members);
      return groupNode(
        parentId,
        bucket,
        "module",
        readablePathArea(bucket),
        cleanMembers,
        fileNodes(cleanMembers, nodeId, ctx),
        `${cleanMembers.length} analyzed source file${cleanMembers.length === 1 ? "" : "s"} from the GitHub path area ${bucket}.`,
        "directory",
        ctx,
      );
    });
}

function pathsFromEntries(
  entries: AnalyzedFile[],
  ctx: SystemContext,
  cache: Map<string, string[]>,
) {
  const seedPaths = unique(entries.map((entry) => entry.path));
  const cacheKey = seedPaths.join("\u0000");
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const visited = new Set<string>();
  const queue = [...seedPaths];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const path = queue[cursor]!;
    if (visited.has(path)) continue;
    const file = ctx.index.files.get(path);
    if (!file || file.role === "test" || file.role === "generated") continue;
    visited.add(path);
    for (const edge of ctx.index.dependencies.get(path) ?? []) {
      const target = ctx.index.files.get(edge.path);
      if (
        target &&
        target.role !== "test" &&
        target.role !== "generated" &&
        !visited.has(edge.path)
      )
        queue.push(edge.path);
    }
  }
  const result = [...visited].sort();
  cache.set(cacheKey, result);
  return result;
}

function featureAreas(files: AnalyzedFile[]) {
  const areas = new Map<string, FeatureArea>();
  for (const file of files.filter((item) => ROUTE_ROLES.has(item.role))) {
    const route = routeGrouping(file);
    let area = areas.get(route.areaKey);
    if (!area) {
      area = { key: route.areaKey, label: route.areaLabel, subfeatures: new Map() };
      areas.set(route.areaKey, area);
    }
    let subfeature = area.subfeatures.get(route.subfeatureKey);
    if (!subfeature) {
      subfeature = { key: route.subfeatureKey, label: route.subfeatureLabel, entries: [] };
      area.subfeatures.set(route.subfeatureKey, subfeature);
    }
    subfeature.entries.push(file);
  }
  return [...areas.values()].map((area) => ({
    ...area,
    subfeatures: new Map(
      [...area.subfeatures.entries()].map(([key, subfeature]) => [
        key,
        { ...subfeature, entries: subfeature.entries.sort((a, b) => a.path.localeCompare(b.path)) },
      ]),
    ),
  }));
}

function featureNode(
  area: FeatureArea,
  parentId: string,
  sharedPaths: Set<string>,
  ctx: SystemContext,
  closureCache: Map<string, string[]>,
): { node: GraphNode; paths: string[] } {
  const areaId = graphNodeId(parentId, "domain", `feature:${area.key}`);
  const subfeatureData = [...area.subfeatures.values()].map((subfeature) => ({
    subfeature,
    paths: pathsFromEntries(subfeature.entries, ctx, closureCache),
  }));
  const localCounts = new Map<string, number>();
  for (const item of subfeatureData) {
    for (const path of item.paths) {
      if (sharedPaths.has(path)) continue;
      localCounts.set(path, (localCounts.get(path) ?? 0) + 1);
    }
  }
  const localShared = new Set(
    [...localCounts.entries()].filter(([, count]) => count > 1).map(([path]) => path),
  );

  const children = subfeatureData.map(({ subfeature, paths }) => {
    const uniquePaths = paths.filter((path) => !sharedPaths.has(path) && !localShared.has(path));
    const subfeatureId = graphNodeId(areaId, "capability", `subfeature:${subfeature.key}`);
    const entryPaths = subfeature.entries.map((entry) => entry.path);
    const routeNames = entryPaths.slice(0, 3).join(", ");
    const summary = `${subfeature.entries.length} route/API entry point${subfeature.entries.length === 1 ? "" : "s"} (${routeNames}${entryPaths.length > 3 ? `, +${entryPaths.length - 3} more` : ""}); ${uniquePaths.length} source files reachable through analyzed internal imports.`;
    return groupNode(
      areaId,
      `subfeature:${subfeature.key}`,
      "capability",
      subfeature.label,
      uniquePaths,
      directoryNodes(uniquePaths, subfeatureId, ctx),
      summary,
      "group",
      ctx,
    );
  });
  if (localShared.size) {
    const paths = [...localShared];
    const sharedId = graphNodeId(areaId, "capability", "subfeature:shared-modules");
    children.push(
      groupNode(
        areaId,
        "subfeature:shared-modules",
        "capability",
        "Shared modules",
        paths,
        directoryNodes(paths, sharedId, ctx),
        `${paths.length} analyzed files are imported by multiple entry-point groups in this area.`,
        "group",
        ctx,
      ),
    );
  }

  const areaPaths = unique(subfeatureData.flatMap((item) => item.paths)).filter(
    (path) => !sharedPaths.has(path),
  );
  const entries = [...area.subfeatures.values()].flatMap((subfeature) => subfeature.entries);
  return {
    node: groupNode(
      parentId,
      `feature:${area.key}`,
      "domain",
      area.label,
      areaPaths,
      children,
      `${entries.length} route/API entry point${entries.length === 1 ? "" : "s"}; ${areaPaths.length} distinct analyzed files are reachable through internal imports.`,
      "group",
      ctx,
    ),
    paths: unique(subfeatureData.flatMap((item) => item.paths)),
  };
}

function sourceAreaNodes(paths: string[], parentId: string, ctx: SystemContext) {
  const buckets = new Map<string, string[]>();
  for (const path of unique(paths)) {
    const file = ctx.index.files.get(path);
    if (!file) continue;
    const bucket = sourceArea(file);
    const members = buckets.get(bucket) ?? [];
    members.push(path);
    buckets.set(bucket, members);
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([bucket, members]) => {
      const areaId = graphNodeId(parentId, "domain", bucket);
      const areaPaths = unique(members);
      return groupNode(
        parentId,
        bucket,
        "domain",
        readablePathArea(bucket),
        areaPaths,
        fileNodes(areaPaths, areaId, ctx),
        `${areaPaths.length} analyzed source file${areaPaths.length === 1 ? "" : "s"} located in ${bucket}; grouped by GitHub path, not inferred runtime behavior.`,
        "directory",
        ctx,
      );
    });
}

function serviceNodes(parentId: string, ctx: SystemContext) {
  return ctx.analysis.services.map((service) => {
    const paths = unique(service.files).filter((path) => ctx.index.files.has(path));
    const serviceId = graphNodeId(parentId, "service", service.id);
    const reasons = unique(service.evidence.map((evidence) => evidence.reason)).slice(0, 3);
    return groupNode(
      parentId,
      service.id,
      "service",
      service.name,
      paths,
      fileNodes(paths, serviceId, ctx),
      `${service.category} dependency evidenced in ${service.evidence.length} source/configuration reference${service.evidence.length === 1 ? "" : "s"}${reasons.length ? `: ${reasons.join("; ")}` : ""}.`,
      "service",
      ctx,
    );
  });
}

function resourceNodes(parentId: string, ctx: SystemContext) {
  return ctx.analysis.resources
    .filter((resource) => resource.uses.length || resource.definedIn.length)
    .map((resource) => {
      const paths = unique([...resource.definedIn, ...resource.uses.map((use) => use.path)]).filter(
        (path) => ctx.index.files.has(path),
      );
      const resourceId = graphNodeId(parentId, "module", resource.id);
      const details = resource.definedIn.length
        ? `Defined in ${resource.definedIn.join(", ")}`
        : "No definition file was detected";
      return groupNode(
        parentId,
        resource.id,
        "module",
        resource.name,
        paths,
        fileNodes(paths, resourceId, ctx),
        `${resource.kind} resource · ${details} · ${resource.uses.length} analyzed code reference${resource.uses.length === 1 ? "" : "s"}.`,
        "resource",
        ctx,
      );
    });
}

/**
 * Build a code-derived, repository-wide system map. It only includes features
 * evidenced by analyzed route/API entry points, internal imports, service use,
 * and data-resource definitions; it does not use demo catalogue data.
 */
export function buildSystemGraph(repoName: string, snapshot: RepositorySnapshot): GraphNode | null {
  const analysis = snapshot.analysis;
  if (!analysis?.files.length) return null;

  const ctx: SystemContext = {
    repoName,
    analysis,
    ...(snapshot.history ? { history: snapshot.history } : {}),
    index: indexAnalysis(analysis),
  };
  const rootId = `system:${repoName}|`;
  const closureCache = new Map<string, string[]>();
  const areas = featureAreas(analysis.files);
  const areaPaths = new Map<string, string[]>();
  for (const area of areas) {
    const entries = [...area.subfeatures.values()].flatMap((subfeature) => subfeature.entries);
    areaPaths.set(area.key, pathsFromEntries(entries, ctx, closureCache));
  }

  const pathAreaUseCount = new Map<string, number>();
  for (const paths of areaPaths.values()) {
    for (const path of paths) pathAreaUseCount.set(path, (pathAreaUseCount.get(path) ?? 0) + 1);
  }
  const sharedPaths = new Set(
    [...pathAreaUseCount.entries()].filter(([, count]) => count > 1).map(([path]) => path),
  );
  const routeCoverage = new Set([...areaPaths.values()].flat());
  let topLevel: GraphNode[];
  if (areas.length) {
    const rankedAreas = areas
      .map((area) => ({ area, paths: areaPaths.get(area.key) ?? [] }))
      .sort((a, b) => b.paths.length - a.paths.length || a.area.label.localeCompare(b.area.label));
    const primary = rankedAreas.slice(0, 8);
    const overflow = rankedAreas.slice(8);
    topLevel = primary.map(
      ({ area }) => featureNode(area, rootId, sharedPaths, ctx, closureCache).node,
    );
    if (overflow.length) {
      const overflowId = graphNodeId(rootId, "domain", "other-entry-points");
      const overflowNodes = overflow.map(
        ({ area }) => featureNode(area, overflowId, sharedPaths, ctx, closureCache).node,
      );
      topLevel.push(
        groupNode(
          rootId,
          "other-entry-points",
          "domain",
          "Other entry points",
          overflow.flatMap((item) => item.paths),
          overflowNodes,
          `${overflow.length} additional route-derived areas grouped to keep the system overview readable.`,
          "group",
          ctx,
        ),
      );
    }
    if (sharedPaths.size) {
      const paths = [...sharedPaths];
      const sharedId = graphNodeId(rootId, "domain", "shared-modules");
      topLevel.push(
        groupNode(
          rootId,
          "shared-modules",
          "domain",
          "Shared modules",
          paths,
          directoryNodes(paths, sharedId, ctx),
          `${paths.length} analyzed files are reachable from multiple route/API areas.`,
          "group",
          ctx,
        ),
      );
    }
    const unassigned = analysis.files
      .map((file) => file.path)
      .filter((path) => !routeCoverage.has(path));
    if (unassigned.length) {
      const otherId = graphNodeId(rootId, "domain", "other-source-areas");
      topLevel.push(
        groupNode(
          rootId,
          "other-source-areas",
          "domain",
          "Other source areas",
          unassigned,
          sourceAreaNodes(unassigned, otherId, ctx),
          `${unassigned.length} analyzed source files are not reached by the detected route/API entry points; grouped by actual repository paths.`,
          "group",
          ctx,
        ),
      );
    }
  } else {
    topLevel = sourceAreaNodes(
      analysis.files.map((file) => file.path),
      rootId,
      ctx,
    );
  }

  const serviceGroupId = graphNodeId(rootId, "domain", "external-services");
  const externalServices = serviceNodes(serviceGroupId, ctx);
  if (externalServices.length) {
    const paths = externalServices.flatMap((node) => node.analysisRef?.paths ?? []);
    topLevel.push(
      groupNode(
        rootId,
        "external-services",
        "domain",
        "External services",
        paths,
        externalServices,
        `${externalServices.length} external service${externalServices.length === 1 ? "" : "s"} detected from package, host, environment-variable or configuration evidence.`,
        "group",
        ctx,
      ),
    );
  }

  const dataGroupId = graphNodeId(rootId, "domain", "data-resources");
  const dataResources = resourceNodes(dataGroupId, ctx);
  if (dataResources.length) {
    const paths = dataResources.flatMap((node) => node.analysisRef?.paths ?? []);
    topLevel.push(
      groupNode(
        rootId,
        "data-resources",
        "domain",
        "Data resources",
        paths,
        dataResources,
        `${dataResources.length} table, RPC, bucket or model resource${dataResources.length === 1 ? "" : "s"} found in source references and definitions.`,
        "group",
        ctx,
      ),
    );
  }

  const rootPaths = analysis.files.map((file) => file.path);
  const root = groupNode(
    rootId,
    repoName,
    "org",
    titleCase(repoName.split("/").filter(Boolean).at(-1) ?? repoName),
    rootPaths,
    topLevel,
    `${analysis.stats.analyzedFiles.toLocaleString("en-US")} analyzed JavaScript/TypeScript source files · ${analysis.stats.internalEdges.toLocaleString("en-US")} internal import edges · ${analysis.services.length} detected external services · ${analysis.resources.length} detected data resources. This view describes repository code structure, not runtime topology.`,
    "repository",
    ctx,
  );
  root.id = rootId;
  root.metrics = [
    { label: "Source files", value: analysis.stats.analyzedFiles.toLocaleString("en-US") },
    { label: "LOC", value: analysis.stats.loc.toLocaleString("en-US") },
    { label: "Import edges", value: analysis.stats.internalEdges.toLocaleString("en-US") },
    {
      label: "Route/API entries",
      value: String(analysis.files.filter((file) => ROUTE_ROLES.has(file.role)).length),
    },
    { label: "Detected services", value: String(analysis.services.length) },
  ];
  return root;
}
