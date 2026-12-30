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
import type { GraphQLFieldDef, GraphQLOperation, HttpCall, QueueUse, RouteDef } from "./types";

export type { GraphQLFieldDef, GraphQLOperation, HttpCall, QueueUse, RouteDef } from "./types";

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
  /** GraphQL operations sent from this file (root fields only). */
  graphqlOperations: GraphQLOperation[];
  /** GraphQL root fields defined/served by this file (SDL + resolver maps). */
  graphqlFields: GraphQLFieldDef[];
  /** Fragment definitions in this file, for cross-file spread expansion. */
  graphqlFragments: Array<{ name: string; fields: string[]; spreads: string[] }>;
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

/* ------------------------------------------------------------------ */
/* GraphQL: operations sent by a file, root fields served by a file.   */
/*                                                                     */
/* The contract GraphQL clients depend on is not an import and not a   */
/* URL — every operation arrives at one endpoint, and the field names  */
/* inside the document are the dependency. So the scan reads the       */
/* documents themselves: gql``/graphql`` templates, gql("...") calls,  */
/* fetch-body `query:` strings and .graphql files on the client side;  */
/* SDL root-type blocks and Query/Mutation/Subscription resolver maps  */
/* on the server side. Only ROOT fields are recorded — they are the    */
/* ones that map to a resolver — and documents built with template     */
/* interpolation are skipped entirely: a dynamic document is unknown,  */
/* never guessed.                                                      */
/* ------------------------------------------------------------------ */

function blankGraphQLStringsAndComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "#") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      if (text.startsWith('"""', i)) {
        out += "   ";
        i += 3;
        while (i < text.length && !text.startsWith('"""', i)) {
          out += text[i] === "\n" ? "\n" : " ";
          i += 1;
        }
        if (i < text.length) {
          out += "   ";
          i += 3;
        }
      } else {
        out += " ";
        i += 1;
        while (i < text.length && text[i] !== '"' && text[i] !== "\n") {
          if (text[i] === "\\") {
            out += "  ";
            i += 2;
          } else {
            out += " ";
            i += 1;
          }
        }
        if (text[i] === '"') {
          out += " ";
          i += 1;
        }
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function graphqlLineCounter(content: string): (index: number) => number {
  const starts = [0];
  for (let i = 0; i < content.length; i += 1) if (content[i] === "\n") starts.push(i + 1);
  return (index: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function braceDepthAt(text: string, index: number): number {
  let depth = 0;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") depth -= 1;
  }
  return depth;
}

/** GraphQL introspection meta-fields: valid in any selection set, served by
 *  the engine itself, and never resolver contracts — excluded from fields. */
const GRAPHQL_META_FIELDS = new Set(["__typename", "__schema", "__type"]);

/** Field names at the top level of the selection set opening at `openIdx`,
 *  plus any fragment spreads at that level (expanded by the caller). */
function selectionRootFields(
  clean: string,
  openIdx: number,
): { fields: Array<{ name: string; index: number }>; spreads: string[] } {
  const fields: Array<{ name: string; index: number }> = [];
  const spreads: string[] = [];
  let depth = 0;
  let paren = 0;
  for (let i = openIdx; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) break;
    } else if (ch === "@" && paren === 0) {
      // directive name (@defer, @include(if: …)): never a field — live
      // validation found @defer being collected as one.
      const m = /^@([A-Za-z_]\w*)/.exec(clean.slice(i));
      if (m) i += m[0].length - 1;
    } else if (depth === 1 && paren === 0) {
      if (clean.startsWith("...", i)) {
        const m = /^\.\.\.\s*([A-Za-z_]\w*)/.exec(clean.slice(i));
        if (m) {
          spreads.push(m[1]!);
          i += m[0].length - 1;
        }
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        const m = /^[A-Za-z_]\w*/.exec(clean.slice(i))!;
        let j = i + m[0].length;
        while (/\s/.test(clean[j] ?? "")) j += 1;
        if (clean[j] === ":") {
          // alias: the real field name follows the colon
          let k = j + 1;
          while (/\s/.test(clean[k] ?? "")) k += 1;
          const real = /^[A-Za-z_]\w*/.exec(clean.slice(k));
          if (real) {
            if (!GRAPHQL_META_FIELDS.has(real[0]!)) fields.push({ name: real[0], index: k });
            i = k + real[0].length - 1;
            continue;
          }
        } else if (!GRAPHQL_META_FIELDS.has(m[0]!)) {
          fields.push({ name: m[0], index: i });
        }
        i = j - 1;
      }
    }
  }
  return { fields, spreads };
}

type SelectionEntry = { name: string; index: number; openIdx: number };

/** Like selectionRootFields, but each entry also carries the index of its
 *  own nested selection block when the field has one — the raw material for
 *  dotted selection paths. Same token rules (aliases resolve to the real
 *  field, arguments and directives skipped, __typename ignored). */
function selectionEntries(clean: string, openIdx: number): SelectionEntry[] {
  const entries: SelectionEntry[] = [];
  let depth = 0;
  let paren = 0;
  for (let i = openIdx; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) break;
    } else if (ch === "@" && paren === 0) {
      const m = /^@([A-Za-z_]\w*)/.exec(clean.slice(i));
      if (m) i += m[0].length - 1;
    } else if (depth === 1 && paren === 0 && clean.startsWith("...", i)) {
      // fragment spread: not a field; nested paths through fragments are
      // deliberately not collected (root fields still expand via fragments)
      const m = /^\.\.\.\s*[A-Za-z_]\w*/.exec(clean.slice(i));
      if (m) i += m[0].length - 1;
    } else if (depth === 1 && paren === 0 && /[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_]\w*/.exec(clean.slice(i))!;
      let fieldName = m[0];
      let fieldIndex = i;
      let tokenEnd = i + m[0].length;
      let j = tokenEnd;
      while (/\s/.test(clean[j] ?? "")) j += 1;
      if (clean[j] === ":") {
        let k = j + 1;
        while (/\s/.test(clean[k] ?? "")) k += 1;
        const real = /^[A-Za-z_]\w*/.exec(clean.slice(k));
        if (real) {
          fieldName = real[0];
          fieldIndex = k;
          tokenEnd = k + real[0].length;
          j = tokenEnd;
        }
      }
      if (!GRAPHQL_META_FIELDS.has(fieldName)) {
        // Skip this field's arguments and directives; a `{` right after
        // them opens its nested selection set.
        let p = j;
        for (;;) {
          while (/\s/.test(clean[p] ?? "")) p += 1;
          if (clean[p] === "(") {
            p = skipBalancedParens(clean, p);
            continue;
          }
          if (clean[p] === "@") {
            p += 1;
            const d = /^[A-Za-z_]\w*/.exec(clean.slice(p));
            if (d) p += d[0].length;
            continue;
          }
          break;
        }
        entries.push({ name: fieldName, index: fieldIndex, openIdx: clean[p] === "{" ? p : -1 });
      }
      i = tokenEnd - 1;
    }
  }
  return entries;
}

/** Dotted paths for every selection literally nested in this selection set,
 *  e.g. ["user", "user.posts", "user.posts.title"]. Fragment spreads are not
 *  expanded here — their root fields are already in the operation's fields. */
function collectSelectionPaths(
  clean: string,
  openIdx: number,
  prefix: string,
  out: string[],
  depth: number,
): void {
  if (depth > 12 || out.length > 200) return;
  for (const entry of selectionEntries(clean, openIdx)) {
    const path = prefix ? `${prefix}.${entry.name}` : entry.name;
    if (!out.includes(path)) out.push(path);
    if (entry.openIdx >= 0) collectSelectionPaths(clean, entry.openIdx, path, out, depth + 1);
  }
}

/** Index of the `{` opening an operation/fragment selection set, skipping
 *  variable definitions and directives. -1 when none is found nearby. */
function findSelectionOpen(clean: string, from: number): number {
  let i = from;
  while (i < clean.length && i < from + 2000) {
    const ch = clean[i]!;
    if (ch === "{") return i;
    if (ch === "(") {
      let depth = 0;
      while (i < clean.length) {
        if (clean[i] === "(") depth += 1;
        else if (clean[i] === ")") {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        i += 1;
      }
      continue;
    }
    if (ch === "@") {
      i += 1;
      const m = /^[A-Za-z_]\w*/.exec(clean.slice(i));
      if (m) i += m[0].length;
      continue;
    }
    if (ch === ";" || ch === "}") return -1;
    i += 1;
  }
  return -1;
}

function expandFragmentSpreads(
  fields: Array<{ name: string; index: number }>,
  spreads: string[],
  fragments: Map<string, { fields: string[]; spreads: string[] }>,
): string[] {
  const out: string[] = [];
  const push = (name: string) => {
    if (!out.includes(name)) out.push(name);
  };
  for (const f of fields) push(f.name);
  const seen = new Set<string>();
  const queue = [...spreads];
  while (queue.length) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const frag = fragments.get(name);
    if (!frag) continue;
    for (const f of frag.fields) push(f);
    queue.push(...frag.spreads);
  }
  return out;
}

type GraphQLDoc = { text: string; start: number };

type GraphQLFragmentMap = Map<string, { fields: string[]; spreads: string[] }>;

function fragmentMapOf(clean: string): GraphQLFragmentMap {
  const fragments: GraphQLFragmentMap = new Map();
  for (const m of clean.matchAll(/fragment\s+([A-Za-z_]\w*)\s+on\s+[A-Za-z_]\w*/g)) {
    const open = findSelectionOpen(clean, m.index + m[0].length);
    if (open < 0) continue;
    const root = selectionRootFields(clean, open);
    fragments.set(m[1]!, {
      fields: root.fields.map((f) => f.name),
      spreads: root.spreads,
    });
  }
  return fragments;
}

function parseGraphQLOperations(
  doc: GraphQLDoc,
  lineOf: (index: number) => number,
  sharedFragments?: GraphQLFragmentMap,
): GraphQLOperation[] {
  const clean = blankGraphQLStringsAndComments(doc.text);
  // A fragment is commonly defined in its own gql`` template and spread into
  // an operation in another, so file-wide fragments seed the map and this
  // document's own definitions win on a name clash.
  const fragments: GraphQLFragmentMap = new Map(sharedFragments);
  for (const [name, frag] of fragmentMapOf(clean)) fragments.set(name, frag);
  const ops: GraphQLOperation[] = [];
  const shorthandAt = clean.search(/\S/);
  if (clean[shorthandAt] === "{") {
    const root = selectionRootFields(clean, shorthandAt);
    const fields = expandFragmentSpreads(root.fields, root.spreads, fragments);
    if (fields.length) {
      const selections: string[] = [];
      collectSelectionPaths(clean, shorthandAt, "", selections, 0);
      ops.push({
        operation: "query",
        fields: fields.slice(0, 100),
        ...(selections.length > fields.length ? { selections: selections.slice(0, 200) } : {}),
        ...(root.spreads.length ? { spreads: root.spreads } : {}),
        line: lineOf(doc.start + shorthandAt),
      });
    }
  }
  for (const m of clean.matchAll(/\b(query|mutation|subscription)\b/g)) {
    if (braceDepthAt(clean, m.index) !== 0) continue;
    let j = m.index + m[0].length;
    while (/\s/.test(clean[j] ?? "")) j += 1;
    let name: string | undefined;
    const nameMatch = /^[A-Za-z_]\w*/.exec(clean.slice(j));
    if (nameMatch) {
      let k = j + nameMatch[0].length;
      while (/\s/.test(clean[k] ?? "")) k += 1;
      if (clean[k] === "(" || clean[k] === "@" || clean[k] === "{") {
        name = nameMatch[0];
        j = k;
      }
    }
    const open = findSelectionOpen(clean, j);
    if (open < 0) continue;
    const root = selectionRootFields(clean, open);
    const fields = expandFragmentSpreads(root.fields, root.spreads, fragments);
    if (!fields.length) continue;
    const selections: string[] = [];
    collectSelectionPaths(clean, open, "", selections, 0);
    ops.push({
      operation: m[1] as GraphQLOperation["operation"],
      ...(name ? { name } : {}),
      fields: fields.slice(0, 100),
      ...(selections.length > fields.length ? { selections: selections.slice(0, 200) } : {}),
      ...(root.spreads.length ? { spreads: root.spreads } : {}),
      line: lineOf(doc.start + m.index),
    });
  }
  return ops;
}

function skipBalancedParens(clean: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < clean.length; i += 1) {
    if (clean[i] === "(") depth += 1;
    else if (clean[i] === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return clean.length;
}

/** SDL field names at the top level of the type block opening at `openIdx`:
 *  an identifier followed by optional arguments and a `:`, plus the named
 *  return type after the colon (wrappers like [Post!]! stripped to Post). */
function schemaFieldNames(
  clean: string,
  openIdx: number,
): Array<{ name: string; index: number; returnType?: string }> {
  const fields: Array<{ name: string; index: number; returnType?: string }> = [];
  let depth = 0;
  let paren = 0;
  for (let i = openIdx; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) break;
    } else if (depth === 1 && paren === 0 && /[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_]\w*/.exec(clean.slice(i))!;
      let j = i + m[0].length;
      while (/\s/.test(clean[j] ?? "")) j += 1;
      if (clean[j] === "(") {
        j = skipBalancedParens(clean, j);
        while (/\s/.test(clean[j] ?? "")) j += 1;
      }
      if (clean[j] === ":") {
        const rt = /^\s*\[?\s*([A-Za-z_]\w*)/.exec(clean.slice(j + 1))?.[1];
        fields.push({ name: m[0], index: i, ...(rt ? { returnType: rt } : {}) });
      }
      i = j - 1;
    }
  }
  return fields;
}

function parseGraphQLSchemaFields(
  doc: GraphQLDoc,
  lineOf: (index: number) => number,
): GraphQLFieldDef[] {
  const clean = blankGraphQLStringsAndComments(doc.text);
  const roots: Record<GraphQLOperation["operation"], string> = {
    query: "Query",
    mutation: "Mutation",
    subscription: "Subscription",
  };
  const schemaBlock = /\bschema\s*\{([^}]*)\}/.exec(clean);
  if (schemaBlock) {
    for (const m of schemaBlock[1]!.matchAll(/\b(query|mutation|subscription)\s*:\s*([A-Za-z_]\w*)/g)) {
      roots[m[1] as GraphQLOperation["operation"]] = m[2]!;
    }
  }
  const owner = new Map<string, GraphQLOperation["operation"]>(
    Object.entries(roots).map(([op, typeName]) => [typeName, op as GraphQLOperation["operation"]]),
  );
  const out: GraphQLFieldDef[] = [];
  for (const m of clean.matchAll(/(?<!\w)(?:extend\s+type|type)\s+([A-Za-z_]\w*)\s*(?:implements\s+[^{]+?)?\{/g)) {
    const operation = owner.get(m[1]!);
    const openIdx = m.index + m[0].length - 1;
    for (const f of schemaFieldNames(clean, openIdx)) {
      out.push({
        ...(operation ? { operation } : {}),
        typeName: m[1]!,
        field: f.name,
        path: `${m[1]!}.${f.name}`,
        ...(f.returnType ? { returnType: f.returnType } : {}),
        line: lineOf(doc.start + f.index),
      });
    }
  }
  return out;
}

/** Index of the `)` matching the `(` at openIdx, string-aware. */
function findMatchingParen(content: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < content.length) {
    const ch = content[i]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < content.length) {
        if (content[i] === "\\") i += 2;
        else if (content[i] === quote) { i += 1; break; }
        else i += 1;
      }
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function skipWsAndComments(content: string, from: number): number {
  let i = from;
  for (;;) {
    while (/\s/.test(content[i] ?? "")) i += 1;
    if (content.startsWith("//", i)) {
      while (i < content.length && content[i] !== "\n") i += 1;
      continue;
    }
    if (content.startsWith("/*", i)) {
      const close = content.indexOf("*/", i + 2);
      i = close < 0 ? content.length : close + 2;
      continue;
    }
    return i;
  }
}

/** Balanced-paren decorator call parse: args text between the parens after a
 *  decorator name like @Query/@Subscription/@Resolver. Handles Nest/TypeGraphQL
 *  shapes a flat regex cannot: `@Subscription(() => T, { filter(p) { … } })`. */
function parseDecoratorCall(
  content: string,
  nameEnd: number,
): { argsText: string; closeIdx: number } | null {
  const open = skipWsAndComments(content, nameEnd);
  if (content[open] !== "(") return null;
  const close = findMatchingParen(content, open);
  if (close < 0) return null;
  return { argsText: content.slice(open + 1, close), closeIdx: close };
}

function decoratorStringArg(argsText: string): string | null {
  return /^\s*["']([A-Za-z_]\w*)["']/.exec(argsText)?.[1] ?? null;
}

/** Named return type from a code-first decorator's arrow argument:
 *  `@Query(() => Recipe)` → Recipe, `@Field(() => [String])` → String. */
function decoratorReturnType(argsText: string): string | undefined {
  return /(?:\(\s*\)|[\w$]+)\s*=>\s*\[?\s*([A-Za-z_]\w*)/.exec(argsText)?.[1];
}

/** The method a decorator sits on: skip any further decorators, an optional
 *  `async`, then require an identifier followed by `(`, `<` or `:`. */
function methodAfterDecorator(content: string, closeIdx: number): string | null {
  let p = closeIdx + 1;
  for (let guard = 0; guard < 10; guard += 1) {
    p = skipWsAndComments(content, p);
    if (content[p] !== "@") break;
    p += 1;
    const nm = /^[A-Za-z_$][\w$]*/.exec(content.slice(p));
    if (!nm) break;
    p += nm[0].length;
    p = skipWsAndComments(content, p);
    if (content[p] === "(") {
      const c = findMatchingParen(content, p);
      if (c < 0) break;
      p = c + 1;
    }
  }
  p = skipWsAndComments(content, p);
  if (content.startsWith("async", p) && !/[\w$]/.test(content[p + 5] ?? "")) {
    p = skipWsAndComments(content, p + 5);
  }
  const m = /^[A-Za-z_$][\w$]*/.exec(content.slice(p));
  if (!m) return null;
  const next = content[skipWsAndComments(content, p + m[0].length)];
  if (next !== "(" && next !== "<" && next !== ":") return null;
  return m[0];
}

/** Resolver definitions in code, three shapes:
 *  - maps: `Query: { user: getUser }`, `User: { posts: ... }` — read with a
 *    brace-tracking pass so nested function bodies are not mistaken for
 *    fields. Only scanned in files that mention a resolver context
 *    (resolvers/typeDefs/createSchema/ApolloServer/makeExecutableSchema),
 *    so ordinary PascalCase-keyed objects are not read as GraphQL.
 *  - decorators: `@Query("user") getUser(...)` (Nest/TypeGraphQL) and
 *    `@query.field("user")` (Ariadne) — the string argument, or the method
 *    name when no argument is given, is the field.
 *  Keys may be identifiers or quoted strings; shorthand methods count, with
 *  the method name as the handler. */
function scanGraphQLResolverMaps(
  content: string,
  lineOf: (index: number) => number,
): GraphQLFieldDef[] {
  const out: GraphQLFieldDef[] = [];
  const spans = commentSpans(content);
  // Root-field decorators, balanced-paren parsed so Nest/TypeGraphQL shapes
  // (@Query(() => Recipe), @Subscription(() => T, { filter… })) resolve:
  // a string argument is the field name, otherwise the method name is.
  for (const m of content.matchAll(/@(Query|Mutation|Subscription)\b/g)) {
    if (indexInSpans(spans, m.index)) continue;
    const call = parseDecoratorCall(content, m.index + m[0].length);
    if (!call) continue;
    const method = methodAfterDecorator(content, call.closeIdx);
    if (!method) continue;
    const operation = m[1]!.toLowerCase() as GraphQLOperation["operation"];
    const field = decoratorStringArg(call.argsText) ?? method;
    const returnType = decoratorReturnType(call.argsText);
    out.push({
      operation,
      typeName: m[1]!,
      field,
      path: `${m[1]!}.${field}`,
      ...(returnType ? { returnType } : {}),
      handler: method,
      line: lineOf(m.index),
    });
  }
  // Nested field resolvers: @ResolveField/@FieldResolver inside an
  // @Resolver class, typed by the class's declared object type (string arg,
  // arrow return, bare identifier, or the Resolver-suffix convention).
  const resolverStarts = [...content.matchAll(/@Resolver\b/g)].filter(
    (m) => !indexInSpans(spans, m.index),
  );
  for (let r = 0; r < resolverStarts.length; r += 1) {
    const m = resolverStarts[r]!;
    const blockStart = m.index;
    const blockEnd = resolverStarts[r + 1]?.index ?? content.length;
    const call = parseDecoratorCall(content, m.index + m[0].length);
    let typeName: string | undefined;
    if (call) {
      typeName =
        decoratorStringArg(call.argsText) ??
        /(?:\(\s*\)|[\w$]+)\s*=>\s*\[?\s*([A-Za-z_]\w*)/.exec(call.argsText)?.[1] ??
        /^\s*([A-Za-z_]\w*)\s*$/.exec(call.argsText)?.[1];
    }
    if (!typeName) {
      const cls = /(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(
        content.slice(blockStart, Math.min(blockEnd, blockStart + 600)),
      )?.[1];
      if (cls) typeName = cls.replace(/Resolver$/, "") || cls;
    }
    if (!typeName) continue;
    const blockText = content.slice(blockStart, blockEnd);
    for (const fm of blockText.matchAll(/@(ResolveField|FieldResolver)\b/g)) {
      const absIndex = blockStart + fm.index;
      if (indexInSpans(spans, absIndex)) continue;
      const fcall = parseDecoratorCall(content, absIndex + fm[0].length);
      if (!fcall) continue;
      const method = methodAfterDecorator(content, fcall.closeIdx);
      if (!method) continue;
      const field = decoratorStringArg(fcall.argsText) ?? method;
      const returnType = decoratorReturnType(fcall.argsText);
      out.push({
        typeName,
        field,
        path: `${typeName}.${field}`,
        ...(returnType ? { returnType } : {}),
        handler: method,
        line: lineOf(absIndex),
      });
    }
  }
  for (const m of content.matchAll(
    /@(query|mutation|subscription)\.field\(\s*["']([A-Za-z_]\w*)["']/g,
  )) {
    if (indexInSpans(spans, m.index)) continue;
    const typeName = m[1]![0]!.toUpperCase() + m[1]!.slice(1);
    out.push({
      operation: m[1] as GraphQLOperation["operation"],
      typeName,
      field: m[2]!,
      path: `${typeName}.${m[2]!}`,
      line: lineOf(m.index),
    });
  }
  if (!/\b(?:resolvers?|typeDefs|makeExecutableSchema|ApolloServer|createSchema)\b/.test(content))
    return out;
  const skipString = (i: number): number => {
    const quote = content[i]!;
    i += 1;
    while (i < content.length) {
      if (content[i] === "\\") i += 2;
      else if (content[i] === quote) return i + 1;
      else i += 1;
    }
    return i;
  };
  for (const m of content.matchAll(/\b([A-Z][A-Za-z0-9_]*)\s*:\s*\{/g)) {
    if (indexInSpans(spans, m.index)) continue;
    const operation =
      m[1] === "Query" || m[1] === "Mutation" || m[1] === "Subscription"
        ? (m[1].toLowerCase() as GraphQLOperation["operation"])
        : undefined;
    let i = content.indexOf("{", m.index + m[0].length - 1);
    let depth = 0;
    let paren = 0;
    while (i < content.length) {
      const ch = content[i]!;
      if (ch === "'" || ch === '"' || ch === "`") {
        const end = skipString(i);
        if (depth === 1 && paren === 0 && ch !== "`") {
          const key = content.slice(i + 1, Math.max(i + 1, end - 1));
          let j = end;
          while (/\s/.test(content[j] ?? "")) j += 1;
          if (/^[A-Za-z_]\w*$/.test(key) && content[j] === ":") {
            out.push({
              ...(operation ? { operation } : {}),
              typeName: m[1]!,
              field: key,
              path: `${m[1]!}.${key}`,
              line: lineOf(i),
            });
          }
        }
        i = end;
        continue;
      }
      if (content.startsWith("//", i)) {
        while (i < content.length && content[i] !== "\n") i += 1;
        continue;
      }
      if (content.startsWith("/*", i)) {
        const close = content.indexOf("*/", i + 2);
        i = close < 0 ? content.length : close + 2;
        continue;
      }
      if (ch === "(") paren += 1;
      else if (ch === ")") paren = Math.max(0, paren - 1);
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) break;
      } else if (depth === 1 && paren === 0 && /[A-Za-z_$]/.test(ch)) {
        const word = /^[A-Za-z_$][\w$]*/.exec(content.slice(i))!;
        let j = i + word[0].length;
        while (/\s/.test(content[j] ?? "")) j += 1;
        if (content[j] === ":") {
          let k = j + 1;
          while (/\s/.test(content[k] ?? "")) k += 1;
          const handler = /^[A-Za-z_$][\w$]*/.exec(content.slice(k))?.[0];
          out.push({
            ...(operation ? { operation } : {}),
            typeName: m[1]!,
            field: word[0],
            path: `${m[1]!}.${word[0]}`,
            ...(handler && handler !== "async" && handler !== "function" ? { handler } : {}),
            line: lineOf(i),
          });
          i = j;
        } else if (
          content[j] === "(" &&
          word[0] !== "async" &&
          word[0] !== "function"
        ) {
          out.push({
            ...(operation ? { operation } : {}),
            typeName: m[1]!,
            field: word[0],
            path: `${m[1]!}.${word[0]}`,
            handler: word[0],
            line: lineOf(i),
          });
          i = j;
        } else {
          // Advance to the peeked character itself: this is a while loop
          // with no update step, so i = j - 1 + continue would re-read the
          // same character forever.
          i = j;
        }
        continue;
      }
      i += 1;
    }
  }
  return out;
}

function unescapeGraphQLString(raw: string): string {
  return raw.replace(/\\(.)/gs, (_m, c: string) =>
    c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "\r" : c,
  );
}

/** Spans of // and /* *\/ comments, string/template aware. Live validation
 *  found example gql`` templates inside JSDoc being extracted as real
 *  operations — documents starting inside a comment are not code. */
function commentSpans(content: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let state: "normal" | "single" | "double" | "template" | "line" | "block" = "normal";
  let start = 0;
  let i = 0;
  while (i < content.length) {
    const ch = content[i]!;
    if (state === "normal") {
      if (content.startsWith("//", i)) { state = "line"; start = i; i += 2; }
      else if (content.startsWith("/*", i)) { state = "block"; start = i; i += 2; }
      else if (ch === "'") { state = "single"; i += 1; }
      else if (ch === '"') { state = "double"; i += 1; }
      else if (ch === "`") { state = "template"; i += 1; }
      else i += 1;
    } else if (state === "line") {
      if (ch === "\n") { spans.push([start, i]); state = "normal"; }
      i += 1;
    } else if (state === "block") {
      if (content.startsWith("*/", i)) { spans.push([start, i + 2]); state = "normal"; i += 2; }
      else i += 1;
    } else {
      const quote = state === "single" ? "'" : state === "double" ? '"' : "`";
      if (ch === "\\") i += 2;
      else if (ch === quote) { state = "normal"; i += 1; }
      else if (state !== "template" && ch === "\n") { state = "normal"; i += 1; }
      else i += 1;
    }
  }
  if (state === "line" || state === "block") spans.push([start, content.length]);
  return spans;
}

function indexInSpans(spans: Array<[number, number]>, index: number): boolean {
  return spans.some(([a, b]) => index >= a && index < b);
}

function extractGraphQLDocuments(path: string, content: string): GraphQLDoc[] {
  if (/\.(graphql|gql)$/i.test(path)) return [{ text: content, start: 0 }];
  const spans = commentSpans(content);
  const byStart = new Map<number, GraphQLDoc>();
  const add = (text: string, start: number) => {
    if (!text.trim() || text.includes("${")) return;
    if (indexInSpans(spans, start)) return;
    if (!byStart.has(start)) byStart.set(start, { text, start });
  };
  for (const m of content.matchAll(/\b(?:gql|graphql)\s*`([^`]*)`/g)) {
    add(m[1]!, m.index + m[0].indexOf("`") + 1);
  }
  for (const m of content.matchAll(/\b(?:gql|graphql)\s*\(\s*(["'])((?:\\.|(?!\1)[\s\S])*?)\1\s*\)/g)) {
    add(unescapeGraphQLString(m[2]!), m.index + m[0].indexOf(m[2]!));
  }
  for (const m of content.matchAll(/\bquery\s*:\s*`([^`]*)`/g)) {
    add(m[1]!, m.index + m[0].indexOf("`") + 1);
  }
  for (const m of content.matchAll(/\bquery\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    add(unescapeGraphQLString(m[1]!), m.index + m[0].indexOf(m[1]!));
  }
  // Untagged operation templates (graphql-request's request(url, `query …`),
  // raw fetch bodies): a template whose literal text opens with an operation
  // keyword or a selection set is a GraphQL document wherever it sits.
  // Plain-template SDL (const typeDefs = `type Query { … }` with no gql tag,
  // buildSchema(`…`)) is the other large real-world shape live validation
  // found missing — a template defining types is a schema document.
  for (const m of content.matchAll(/`([^`]*)`/g)) {
    const text = m[1]!;
    const trimmed = text.trimStart();
    if (
      /^(query|mutation|subscription|fragment)([\s(]|@|$)/.test(trimmed) ||
      /^\{\s*[A-Za-z_]/.test(trimmed) ||
      /(^|\n)\s*(type|extend\s+type|schema|interface|union|enum|scalar|input|directive)\b/.test(text)
    ) {
      add(text, m.index + 1);
    }
  }
  // SDL in plain quoted strings (typeDefs: "type Query { … }").
  for (const m of content.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
    const text = unescapeGraphQLString(m[1]!);
    if (/(?:^|\s)type\s+[A-Za-z_]\w*\s*\{[^}]*[A-Za-z_]\w*\s*:/.test(text))
      add(text, m.index + 1);
  }
  for (const m of content.matchAll(/'((?:\\.|[^'\\])*)'/g)) {
    const text = unescapeGraphQLString(m[1]!);
    if (/(?:^|\s)type\s+[A-Za-z_]\w*\s*\{[^}]*[A-Za-z_]\w*\s*:/.test(text))
      add(text, m.index + 1);
  }
  return [...byStart.values()];
}

function scanGraphQL(
  path: string,
  content: string,
): {
  operations: GraphQLOperation[];
  fields: GraphQLFieldDef[];
  fragments: Array<{ name: string; fields: string[]; spreads: string[] }>;
} {
  const lineOf = graphqlLineCounter(content);
  const operations: GraphQLOperation[] = [];
  const fields: GraphQLFieldDef[] = [];
  const docs = extractGraphQLDocuments(path, content);
  const sharedFragments: GraphQLFragmentMap = new Map();
  for (const doc of docs) {
    for (const [name, frag] of fragmentMapOf(blankGraphQLStringsAndComments(doc.text)))
      sharedFragments.set(name, frag);
  }
  for (const doc of docs) {
    operations.push(...parseGraphQLOperations(doc, lineOf, sharedFragments));
    fields.push(...parseGraphQLSchemaFields(doc, lineOf));
  }
  if (!/\.(graphql|gql)$/i.test(path)) {
    fields.push(...scanGraphQLResolverMaps(content, lineOf));
  }
  const seenOps = new Set<string>();
  // One def per Type.field. SDL is scanned before resolver maps, so a later
  // resolver def only replaces an earlier one when it carries the handler
  // name the SDL def lacks — the richer evidence wins, never a duplicate.
  const fieldIndexByPath = new Map<string, number>();
  const dedupedFields: GraphQLFieldDef[] = [];
  for (const f of fields) {
    const key = f.path ?? `${f.typeName}.${f.field}`;
    const existing = fieldIndexByPath.get(key);
    if (existing === undefined) {
      fieldIndexByPath.set(key, dedupedFields.length);
      dedupedFields.push(f);
    } else if (f.handler && !dedupedFields[existing]!.handler) {
      dedupedFields[existing] = f;
    }
  }
  return {
    operations: operations.filter((op) => {
      const key = `${op.operation}:${op.name ?? ""}:${op.fields.join(",")}`;
      if (seenOps.has(key)) return false;
      seenOps.add(key);
      return true;
    }),
    fields: dedupedFields,
    fragments: [...sharedFragments.entries()].map(([name, frag]) => ({
      name,
      fields: frag.fields,
      spreads: frag.spreads,
    })),
  };
}

export function scanRelationships(
  path: string,
  content: string,
  language: LanguageId,
): RelationshipScan {
  const lines = content.split("\n");
  const result: RelationshipScan = {
    hierarchy: [],
    routes: [],
    httpCalls: [],
    queueUses: [],
    graphqlOperations: [],
    graphqlFields: [],
    graphqlFragments: [],
  };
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
  const graphql = scanGraphQL(path, content);
  result.graphqlOperations = graphql.operations;
  result.graphqlFields = graphql.fields;
  result.graphqlFragments = graphql.fragments;
  return result;
}
