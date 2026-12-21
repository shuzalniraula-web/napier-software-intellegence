/**
 * The two structural facts that turn a map of files into a map of a system:
 * who inherits from whom, and which HTTP route serves which client call.
 *
 * Both are read from source text with per-language patterns. They live in
 * their own module because they are the same job for every language —
 * including JavaScript and TypeScript, whose AST parser captures imports and
 * calls but not route strings or inheritance targets.
 */

import type { LanguageId } from "./languages";
import type { HttpCall, QueueUse, RouteDef } from "./types";

export type { HttpCall, QueueUse, RouteDef } from "./types";

export interface HierarchyRef {
  /** The declaring class/struct/interface/trait. */
  name: string;
  /** The base or interface it references. */
  base: string;
  kind: "extends" | "implements";
  line: number;
}

export interface RelationshipScan {
  hierarchy: HierarchyRef[];
  routes: RouteDef[];
  httpCalls: HttpCall[];
  queueUses: QueueUse[];
}

type HierarchyRule = {
  pattern: RegExp;
  kind: "extends" | "implements";
  /** Group holding the declaring class (default 1) and the base names. */
  declGroup?: number;
  baseGroup: number;
};

const HIERARCHY: Partial<Record<LanguageId, HierarchyRule[]>> = {
  ts: [
    { pattern: /\bclass\s+(\w+)[^{]*?\bextends\s+([\w.]+)/, kind: "extends", baseGroup: 2 },
    {
      pattern: /\bclass\s+(\w+)[^{]*?\bimplements\s+([\w.,\s]+)/,
      kind: "implements",
      baseGroup: 2,
    },
    { pattern: /\binterface\s+(\w+)\s+extends\s+([\w.,\s]+)/, kind: "extends", baseGroup: 2 },
  ],
  tsx: [
    { pattern: /\bclass\s+(\w+)[^{]*?\bextends\s+([\w.]+)/, kind: "extends", baseGroup: 2 },
    {
      pattern: /\bclass\s+(\w+)[^{]*?\bimplements\s+([\w.,\s]+)/,
      kind: "implements",
      baseGroup: 2,
    },
  ],
  js: [{ pattern: /\bclass\s+(\w+)\s+extends\s+([\w.]+)/, kind: "extends", baseGroup: 2 }],
  jsx: [{ pattern: /\bclass\s+(\w+)\s+extends\s+([\w.]+)/, kind: "extends", baseGroup: 2 }],
  python: [{ pattern: /^\s*class\s+(\w+)\s*\(\s*([^)]+)\)/, kind: "extends", baseGroup: 2 }],
  java: [
    {
      pattern: /\b(?:class|interface)\s+(\w+)[^{]*?\bextends\s+([\w.]+)/,
      kind: "extends",
      baseGroup: 2,
    },
    {
      pattern: /\bclass\s+(\w+)[^{]*?\bimplements\s+([\w.,\s]+)/,
      kind: "implements",
      baseGroup: 2,
    },
  ],
  kotlin: [
    { pattern: /\b(?:class|interface)\s+(\w+)\s*:\s*([^{]+)/, kind: "extends", baseGroup: 2 },
  ],
  csharp: [
    {
      pattern: /\b(?:class|struct|interface)\s+(\w+)\s*:\s*([^{]+)/,
      kind: "extends",
      baseGroup: 2,
    },
  ],
  cpp: [{ pattern: /\bclass\s+(\w+)\s*:\s*([^{]+)/, kind: "extends", baseGroup: 2 }],
  objc: [{ pattern: /@interface\s+(\w+)\s*:\s*([\w]+)/, kind: "extends", baseGroup: 2 }],
  ruby: [{ pattern: /^\s*class\s+(\w+)\s*<\s*([\w:]+)/, kind: "extends", baseGroup: 2 }],
  php: [
    { pattern: /\bclass\s+(\w+)\s+extends\s+([\w\\]+)/, kind: "extends", baseGroup: 2 },
    {
      pattern: /\bclass\s+(\w+)[^{]*?\bimplements\s+([\w\\,\s]+)/,
      kind: "implements",
      baseGroup: 2,
    },
  ],
  go: [
    {
      pattern: /\btype\s+(\w+)\s+struct\s*\{\s*(?:[\w\s*]*\.)?(\w+)\s*$/,
      kind: "extends",
      baseGroup: 2,
    },
  ],
  rust: [
    // impl Trait for Type: the declaring type is the second group.
    {
      pattern: /\bimpl(?:<[^>]*>)?\s+([\w:]+)\s+for\s+(\w+)/,
      kind: "implements",
      declGroup: 2,
      baseGroup: 1,
    },
  ],
  scala: [
    {
      pattern: /\b(?:class|trait)\s+(\w+)[^{]*?\bextends\s+([\w.,\s]+)/,
      kind: "extends",
      baseGroup: 2,
    },
  ],
  swift: [
    { pattern: /\b(?:class|struct|enum)\s+(\w+)\s*:\s*([^{]+)/, kind: "extends", baseGroup: 2 },
  ],
  dart: [
    { pattern: /\bclass\s+(\w+)[^{]*?\bextends\s+(\w+)/, kind: "extends", baseGroup: 2 },
    { pattern: /\bclass\s+(\w+)[^{]*?\bimplements\s+([\w,\s]+)/, kind: "implements", baseGroup: 2 },
  ],
  solidity: [
    {
      pattern: /\b(?:contract|library|interface)\s+(\w+)\s+is\s+([\w,\s]+)/,
      kind: "extends",
      baseGroup: 2,
    },
  ],
};

/** C# convention: names starting with I are interfaces; first base is a class. */
function splitBases(raw: string, language: LanguageId): string[] {
  return raw
    .split(/[,\s]+/)
    .map((part) => part.replace(/[()]/g, "").trim())
    .filter(
      (part) => part && part !== "object" && !/^(public|private|protected|internal)$/.test(part),
    )
    .map((part) => (language === "csharp" ? part : (part.split(".").pop() ?? part)))
    .slice(0, 6);
}

type RouteRule = { pattern: RegExp; group: number; methodGroup?: number; handlerGroup?: number };

const ROUTES: Partial<Record<LanguageId, RouteRule[]>> = {
  ts: [
    {
      pattern: /\b(?:app|router|server)\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)/i,
      group: 2,
      methodGroup: 1,
    },
    { pattern: /\.route\(\s*["'`]([^"'`]+)/i, group: 1 },
  ],
  tsx: [
    {
      pattern: /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)/i,
      group: 2,
      methodGroup: 1,
    },
  ],
  js: [
    {
      pattern: /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)/i,
      group: 2,
      methodGroup: 1,
    },
  ],
  jsx: [
    {
      pattern: /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)/i,
      group: 2,
      methodGroup: 1,
    },
  ],
  python: [
    {
      pattern: /@(?:app|router|api)\.(get|post|put|patch|delete)\(\s*["']([^"']+)/i,
      group: 2,
      methodGroup: 1,
    },
    { pattern: /@(?:app|router)\.route\(\s*["']([^"']+)/i, group: 1, methodGroup: 2 },
  ],
  go: [
    { pattern: /\.(GET|POST|PUT|PATCH|DELETE)\(\s*["']([^"']+)/i, group: 2, methodGroup: 1 },
    { pattern: /HandleFunc\(\s*["']([^"']+)/i, group: 1 },
  ],
  java: [
    {
      pattern: /@(Get|Post|Put|Patch|Delete)Mapping\(\s*(?:value\s*=\s*)?["']([^"']+)/i,
      group: 2,
      methodGroup: 1,
    },
    { pattern: /@RequestMapping\(\s*(?:value\s*=\s*)?["']([^"']+)/i, group: 1 },
  ],
  kotlin: [
    { pattern: /\b(get|post|put|patch|delete)\(\s*["']([^"']+)/i, group: 2, methodGroup: 1 },
  ],
  csharp: [
    {
      pattern: /\[Http(Get|Post|Put|Patch|Delete)\(?\s*["']?([^"')\]]*)/i,
      group: 2,
      methodGroup: 1,
    },
    { pattern: /Map(Get|Post|Put|Delete)\(\s*["']([^"']+)/i, group: 2, methodGroup: 1 },
  ],
  ruby: [{ pattern: /\b(get|post|put|patch|delete)\s+["']([^"']+)/i, group: 2, methodGroup: 1 }],
  php: [
    { pattern: /Route::(get|post|put|patch|delete)\(\s*["']([^"']+)/i, group: 2, methodGroup: 1 },
  ],
  rust: [{ pattern: /\.route\(\s*["']([^"']+)["']\s*,\s*(?:get|post|put|delete)/i, group: 1 }],
  swift: [{ pattern: /\bapp\.(get|post|put|delete)\(\s*["']([^"']+)/i, group: 2, methodGroup: 1 }],
};

type CallRule = { pattern: RegExp; group: number; methodGroup?: number; fetchOptions?: boolean };

const HTTP_CALLS: CallRule[] = [
  { pattern: /\bfetch\(\s*["'`]([^"'`]+)/i, group: 1, fetchOptions: true },
  {
    pattern: /\b(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)/i,
    group: 2,
    methodGroup: 1,
  },
  {
    pattern: /\b(?:requests|httpx|client)\.(get|post|put|delete)\(\s*["']([^"']+)/i,
    group: 2,
    methodGroup: 1,
  },
  { pattern: /\bhttp\.(?:Get|Post)\(\s*["']([^"']+)/i, group: 1 },
  {
    pattern: /\b(?:reqwest|HttpClient)\b[\s\S]{0,40}?["'](https?:\/\/[^"']+|[^"']*\/[\w/-]+)["']/i,
    group: 1,
  },
];

/**
 * Queue/topic produce/consume detection. Deliberately conservative: only
 * recognized producer/consumer verbs with a string-literal topic/queue name
 * count, so a cross-repo match on the same literal is a real channel, not a
 * guessed one. Dynamic topic names (template expressions) are skipped.
 */
type QueueRule = {
  pattern: RegExp;
  role: "produce" | "consume";
  group: number;
  /** Extract every quoted string inside the captured group (Kafka topics list). */
  multi?: boolean;
  /** Topic is the last URL segment (SQS QueueUrl). */
  lastSegment?: boolean;
};

const QUEUE_RULES: QueueRule[] = [
  // publish("topic", ...) / sendMessage("queue", ...) / enqueue / produce
  {
    pattern:
      /\b(?:publishMessage|sendMessage|sendToQueue|publishToTopic|enqueue|produce|publish)\(\s*["'`]([^"'`]+)/i,
    role: "produce",
    group: 1,
  },
  // publish({ topic: "x" }) / send({ queue: "x" })
  {
    pattern:
      /\.(?:publish|send)\(\s*\{[^}\n]*?(?:topic|Topic|queue|Queue)\s*:\s*["'`]([^"'`]+)/i,
    role: "produce",
    group: 1,
  },
  // Kafka producer.send("topic", records)
  { pattern: /\bsend\(\s*["'`]([^"'`]+)["'`]\s*,/, role: "produce", group: 1 },
  // BullMQ producer handle
  { pattern: /\bnew\s+Queue\(\s*["'`]([^"'`]+)/, role: "produce", group: 1 },
  // SQS SendMessageCommand({ QueueUrl: "https://sqs.../<queue>" })
  { pattern: /QueueUrl\s*:\s*["'`]([^"'`]+)/, role: "produce", group: 1, lastSegment: true },
  // SNS publish({ TopicArn: "arn:..." })
  { pattern: /\bTopicArn\s*:\s*["'`]([^"'`]+)/, role: "produce", group: 1 },
  // subscribe("topic") / consume("queue") / receiveMessage / addConsumer
  {
    pattern: /\b(?:subscribe|consume|receiveMessage|addConsumer)\(\s*["'`]([^"'`]+)/i,
    role: "consume",
    group: 1,
  },
  // subscribe({ topic: "x" }) / consume({ queue: "x" })
  {
    pattern:
      /\.(?:subscribe|consume)\(\s*\{[^}\n]*?(?:topic|Topic|queue|Queue|topics?)\s*:\s*(?:\[([^\]]+)\]|["'`]([^"'`]+))/i,
    role: "consume",
    group: 1,
    multi: true,
  },
  // BullMQ Worker("queue", processor)
  { pattern: /\bnew\s+Worker\(\s*["'`]([^"'`]+)/, role: "consume", group: 1 },
];

/** Strips host, query and parameter spelling so /api/users/:id matches
 *  /api/users/{id} and a client call to /api/users/42 matches both. */
export function normalizePath(path: string): string {
  return path
    .split("?")[0]!
    .replace(/^https?:\/\/[^/]+/i, "")
    .trim()
    .replace(/\/$/, "")
    .replace(/\{[^}]+\}|:[\w]+|\$\{[^}]+\}|\d+/g, "*")
    .toLowerCase();
}

export function scanRelationships(
  path: string,
  content: string,
  language: LanguageId,
): RelationshipScan {
  const lines = content.split("\n");
  const result: RelationshipScan = { hierarchy: [], routes: [], httpCalls: [], queueUses: [] };
  const seenHierarchy = new Set<string>();
  const seenRoutes = new Set<string>();
  const seenQueue = new Set<string>();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const lineNumber = index + 1;
    for (const rule of HIERARCHY[language] ?? []) {
      const match = rule.pattern.exec(line);
      if (!match) continue;
      const declaring = match[rule.declGroup ?? 1];
      if (!declaring) continue;
      const bases = splitBases(match[rule.baseGroup] ?? "", language);
      for (const [index, base] of bases.entries()) {
        // C# `class X : Base, IThing` — first is the base class, rest are
        // interfaces; the convention is that interface names start with I.
        const kind: HierarchyRef["kind"] =
          language === "csharp" && index > 0 ? "implements" : rule.kind;
        const key = `${declaring}:${base}:${kind}`;
        if (seenHierarchy.has(key)) continue;
        seenHierarchy.add(key);
        result.hierarchy.push({ name: declaring, base, kind, line: lineNumber });
      }
    }
    let isRouteLine = false;
    for (const rule of ROUTES[language] ?? []) {
      const match = rule.pattern.exec(line);
      if (!match?.[rule.group]) continue;
      isRouteLine = true;
      const routePath = match[rule.group]!;
      const method = (
        (rule.methodGroup ? match[rule.methodGroup] : undefined) ?? "GET"
      ).toUpperCase();
      const handler = rule.handlerGroup ? match[rule.handlerGroup] : undefined;
      const key = `${method}:${normalizePath(routePath)}`;
      if (seenRoutes.has(key)) continue;
      seenRoutes.add(key);
      result.routes.push({
        method,
        path: normalizePath(routePath),
        line: lineNumber,
        ...(handler ? { handler } : {}),
      });
    }
    // A route declaration is an `app.get("...")` too — never count it as a
    // client call, or the graph would connect every endpoint to itself.
    if (isRouteLine) continue;
    for (const rule of HTTP_CALLS) {
      const match = rule.pattern.exec(line);
      if (!match?.[rule.group]) continue;
      let method = (
        (rule.methodGroup ? match[rule.methodGroup] : undefined) ?? "GET"
      ).toUpperCase();
      // fetch(url, { method: "POST" }) — the verb often sits a few lines below.
      if (rule.fetchOptions && !rule.methodGroup) {
        const ahead = lines.slice(index, index + 4).join("\n");
        const found = /method\s*:\s*["'](GET|POST|PUT|PATCH|DELETE)["']/i.exec(ahead);
        if (found) method = found[1]!.toUpperCase();
      }
      result.httpCalls.push({ method, path: normalizePath(match[rule.group]!), line: lineNumber });
    }
    for (const rule of QUEUE_RULES) {
      const match = rule.pattern.exec(line);
      if (!match) continue;
      const raws: string[] =
        rule.multi && match[1]
          ? [...match[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!)
          : [match[rule.group] ?? match[2] ?? ""];
      for (const rawTopic of raws) {
        let topic = rawTopic.trim();
        if (!topic || topic.includes("${")) continue;
        if (rule.lastSegment) topic = topic.split("/").filter(Boolean).pop() ?? topic;
        const key = `${rule.role}:${topic}`;
        if (seenQueue.has(key)) continue;
        seenQueue.add(key);
        result.queueUses.push({ topic, role: rule.role, line: lineNumber });
      }
    }
  }
  // Go embedding frequently sits on its own line inside the struct:
  //   type Server struct {\n       Base\n   }
  if (language === "go") {
    for (let index = 0; index < lines.length - 1; index += 1) {
      const declarationLine = lines[index] ?? "";
      // A one-line `type Base struct{}` has no body to scan.
      if (/\}\s*$/.test(declarationLine)) continue;
      const declaration = /^\s*type\s+(\w+)\s+struct\s*\{/.exec(declarationLine);
      if (!declaration) continue;
      for (let next = index + 1; next < Math.min(lines.length, index + 6); next += 1) {
        const line = lines[next] ?? "";
        if (/^\s*}/.test(line) || /^\s*type\s+\w+\s+struct\s*\{/.test(line)) break;
        const embedded = /^\s*(?:[\w*]+\s+)?\*?([\w.]+)\s*$/.exec(line)?.[1];
        if (!embedded || seenHierarchy.has(`${declaration[1]}:${embedded}:extends`)) continue;
        seenHierarchy.add(`${declaration[1]}:${embedded}:extends`);
        result.hierarchy.push({
          name: declaration[1]!,
          base: embedded.split(".").pop() ?? embedded,
          kind: "extends",
          line: next + 1,
        });
        break;
      }
    }
  }

  // File-based routing (Next, Nuxt, SvelteKit, Remix): the file path is the
  // route, and an exported GET/POST is the handler.
  if (/\/(?:routes?|pages|app)\//.test(path) && /\.(?:tsx?|jsx?|vue|svelte)$/.test(path)) {
    const routePath = `/${path
      .replace(/^.*\/(?:routes?|pages|app)\//, "")
      .replace(/\.(?:page|route|index)?\.[^.]+$/, "")
      .replace(/(?:^|\/)index$/, "")}`;
    const exported =
      /export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/.exec(content)?.[1];
    result.routes.push({
      method: exported ?? "GET",
      path: normalizePath(routePath || "/"),
      line: 1,
    });
  }
  return result;
}
