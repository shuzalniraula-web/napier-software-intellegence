import type { GraphNode } from "./graph-data";

/* ------------------------------------------------------------------ */
/* deterministic pseudo-randomness — same node always yields the same  */
/* intelligence readout, so the dashboard is stable across renders.    */
/* ------------------------------------------------------------------ */

function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: string) {
  let s = hash(seed) || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function between(r: () => number, a: number, b: number) {
  return a + Math.floor(r() * (b - a + 1));
}

function pick<T>(r: () => number, arr: T[]) {
  return arr[Math.floor(r() * arr.length)] as T;
}

function sample<T>(r: () => number, arr: T[], n: number) {
  const copy = [...arr];
  const out: T[] = [];
  while (out.length < Math.min(n, copy.length)) {
    out.push(copy.splice(Math.floor(r() * copy.length), 1)[0] as T);
  }
  return out;
}

function group(n: number) {
  return n.toLocaleString("en-US");
}

/* ------------------------------------------------------------------ */
/* types                                                               */
/* ------------------------------------------------------------------ */

export type MemoryTone =
  | "var(--node-domain)"
  | "var(--destructive)"
  | "var(--node-service)"
  | "var(--node-file)"
  | "var(--node-capability)";

export interface MemoryMetric {
  label: string;
  value: string;
  hint?: string;
}

export interface MemoryEntry {
  title: string;
  meta: string;
  /** small trailing tag, e.g. severity or state */
  tag?: string;
  tagTone?: string;
}

export interface MemorySystem {
  id: string;
  index: number;
  name: string;
  subtitle: string;
  tone: string;
  /** short chip word, e.g. "Immune System" */
  badge: string;
  whatItIs: string;
  itsWork: string;
  metrics: MemoryMetric[];
  feedLabel: string;
  feed: MemoryEntry[];
  /** 0..1 fill for the headline gauge */
  gauge: number;
  gaugeLabel: string;
}

export interface IntelligenceReadout {
  systems: MemorySystem[];
  summary: {
    totalMemories: string;
    freshness: string;
    coverage: string;
    autonomy: string;
  };
}

/* ------------------------------------------------------------------ */
/* content pools                                                       */
/* ------------------------------------------------------------------ */

const FAILURES = [
  "Retry storm during partner degradation",
  "Auth token expiry cascade",
  "Cache stampede after deploy",
  "Schema drift on a shared contract",
  "Null tenant context on cold start",
  "Connection pool exhaustion under load",
  "Unbounded pagination cursor",
  "Race on idempotency key write",
];

const PATCH_SIGNERS = [
  "maya.raines",
  "sam.okafor",
  "lin.chen",
  "arjun.iyer",
  "david.novak",
  "priya.nair",
  "kenji.tanaka",
];

const ACCEPTED_STYLES = [
  "Prefer explicit error codes over 500s",
  "Guard hot paths with deadlines",
  "Batch writes over per-row inserts",
  "Redact PII before structured logs",
  "Cache tenant lookups for 5 minutes",
  "Return typed results, never throw for control flow",
];

const REJECTED_STYLES = [
  "Silent catch-and-continue on writes",
  "Module-scope secret reads",
  "Unbounded in-memory accumulation",
  "Copy-pasted retry loop without jitter",
  "Global mutable singleton for state",
];

const CLEAN_SAMPLES = [
  "handlers/CreateHandler.ts",
  "persistence/Repository.ts",
  "resilience/CircuitBreaker.ts",
  "ratelimit/TokenBucket.ts",
  "auth/TokenVerifier.ts",
  "pipeline/Pipeline.ts",
];

const QUARANTINED_SAMPLES = [
  "legacy/v0Fallback.ts",
  "utils/misc.ts",
  "tmp/quickfix.ts",
  "scripts/patch-prod.ts",
  "helpers/untyped.ts",
];

const PROMPTS = [
  "How do I add idempotency to the write path?",
  "What is the safe way to rotate signing keys?",
  "Explain the blast radius of this service.",
  "Why did the last deploy trigger a rollback?",
  "Which team owns the reconciliation job?",
  "How is tenant isolation enforced here?",
];

const ADRS = [
  "ADR-014 Adopt outbox pattern for events",
  "ADR-021 Standardize on typed error codes",
  "ADR-028 Move rate limiting to the edge",
  "ADR-033 Postgres advisory locks for scheduling",
  "ADR-041 Per-tenant index isolation in search",
];

const CONTRACTS = [
  "billing.v2 → payments.gateway",
  "identity.session → api.gateway",
  "search.query → warehouse.models",
  "notifications.delivery → provider.bridge",
  "data.ingest → stream.processor",
];

/* ------------------------------------------------------------------ */
/* builder                                                             */
/* ------------------------------------------------------------------ */

export function intelligenceFor(node: GraphNode): IntelligenceReadout {
  const r = rng(`${node.id}#intelligence`);
  const scale =
    node.kind === "org"
      ? 1
      : node.kind === "domain"
        ? 0.24
        : node.kind === "capability"
          ? 0.06
          : 0.02;

  const b = node.blast;

  /* 1 — Intelligence Memory */
  const nodesTracked = Math.max(48, Math.round((b.files + b.modules * 6) * (0.8 + r() * 0.5)));
  const edges = Math.round(nodesTracked * (1.4 + r() * 0.7));
  const contracts = Math.max(6, Math.round(b.services * (1.6 + r() * 0.8)));
  const reposLinked = Math.max(1, Math.round(b.teams * (1.2 + r() * 1.4)));

  const s1: MemorySystem = {
    id: "structural",
    index: 1,
    name: "Intelligence Memory",
    subtitle: "Global Structural Baseline",
    tone: "var(--node-domain)",
    badge: "Live map",
    whatItIs:
      "The live 24/7 dependency graph, API contracts and multi-repo linkage map for this area.",
    itsWork:
      "Gives the model structural context so it understands how components connect across the enterprise — without hallucinating file boundaries.",
    metrics: [
      { label: "Nodes tracked", value: group(nodesTracked) },
      { label: "Dependency edges", value: group(edges) },
      { label: "API contracts", value: group(contracts) },
      { label: "Repos linked", value: group(reposLinked) },
    ],
    feedLabel: "Recently mapped linkages",
    feed: sample(r, CONTRACTS, 4).map((c) => ({
      title: c,
      meta: `resolved ${between(r, 2, 58)}m ago · ${pick(r, ["stable", "verified", "re-synced"])}`,
      tag: "contract",
      tagTone: "var(--node-domain)",
    })),
    gauge: 0.93 + r() * 0.06,
    gaugeLabel: "Graph freshness",
  };

  /* 2 — Failure & Resolution Vault */
  const breaks = Math.max(9, Math.round(b.services * (2.1 + r() * 1.3) * (scale < 1 ? 1 : 1.4)));
  const verifiedPatches = Math.round(breaks * (0.72 + r() * 0.2));
  const autoResolved = Math.round(verifiedPatches * (0.44 + r() * 0.3));
  const recovery = between(r, 3, 24);

  const s2: MemorySystem = {
    id: "vault",
    index: 2,
    name: "Failure & Resolution Vault",
    subtitle: "Immune System Data",
    tone: "var(--destructive)",
    badge: "Immune system",
    whatItIs:
      "The permanent log of historical software breaks, stack traces and verified human patches.",
    itsWork:
      "Acts as an automated immune response — when a past bug threatens the system again, it instantly retrieves the proven fix.",
    metrics: [
      { label: "Breaks logged", value: group(breaks) },
      { label: "Verified patches", value: group(verifiedPatches) },
      { label: "Auto-resolved", value: group(autoResolved) },
      { label: "Median recovery", value: `${recovery}m` },
    ],
    feedLabel: "Recent immune responses",
    feed: sample(r, FAILURES, 4).map((f) => {
      const resolved = r() > 0.28;
      return {
        title: f,
        meta: `${pick(r, PATCH_SIGNERS)} · patch #${between(r, 1200, 8900)} · ${between(r, 1, 40)}d ago`,
        tag: resolved ? "auto-patched" : "under review",
        tagTone: resolved ? "var(--node-file)" : "var(--destructive)",
      };
    }),
    gauge: verifiedPatches / breaks,
    gaugeLabel: "Coverage vs known breaks",
  };

  /* 3 — Behavioral Preference Memory */
  const accepted = Math.max(30, Math.round((b.files + 40) * (1.1 + r() * 0.6)));
  const rejected = Math.round(accepted * (0.28 + r() * 0.24));
  const acceptRate = accepted / (accepted + rejected);

  const s3: MemorySystem = {
    id: "preference",
    index: 3,
    name: "Behavioral Preference Memory",
    subtitle: "RLHF & Alignment Logs",
    tone: "var(--node-service)",
    badge: "Alignment",
    whatItIs:
      "The tracked record of human engineering choices — accepted versus rejected virtual-simulation patches.",
    itsWork:
      "Aligns the model's generation style and risk tolerance precisely with this team's custom coding standards.",
    metrics: [
      { label: "Accepted", value: group(accepted) },
      { label: "Rejected", value: group(rejected) },
      { label: "Acceptance rate", value: `${Math.round(acceptRate * 100)}%` },
      { label: "Alignment score", value: `${between(r, 82, 97)}` },
    ],
    feedLabel: "Learned team preferences",
    feed: [
      ...sample(r, ACCEPTED_STYLES, 2).map((t) => ({
        title: t,
        meta: `reinforced ${between(r, 3, 90)}× · ${pick(r, PATCH_SIGNERS)}`,
        tag: "accepted",
        tagTone: "var(--node-file)",
      })),
      ...sample(r, REJECTED_STYLES, 2).map((t) => ({
        title: t,
        meta: `rejected ${between(r, 2, 40)}× · negative weight`,
        tag: "rejected",
        tagTone: "var(--destructive)",
      })),
    ],
    gauge: acceptRate,
    gaugeLabel: "Patch acceptance",
  };

  /* 4 — Tree-Split Active Learning Memory */
  const cleanSamples = Math.max(60, Math.round((b.files + b.modules * 4) * (1.2 + r() * 0.7)));
  const quarantined = Math.round(cleanSamples * (0.16 + r() * 0.22));
  const splitRatio = cleanSamples / (cleanSamples + quarantined);

  const s4: MemorySystem = {
    id: "treesplit",
    index: 4,
    name: "Tree-Split Active Learning Memory",
    subtitle: "High- vs Low-Quality Logs",
    tone: "var(--node-file)",
    badge: "Self-cleaning",
    whatItIs:
      "A self-cleaning data pipeline that separates clean, production-ready code from messy workarounds.",
    itsWork:
      "Trains the active model on high-performance code while using quarantined bad code for negative reinforcement — teaching the model what not to do.",
    metrics: [
      { label: "Clean samples", value: group(cleanSamples) },
      { label: "Quarantined", value: group(quarantined) },
      { label: "Split ratio", value: `${Math.round(splitRatio * 100)}%` },
      { label: "Last sweep", value: `${between(r, 1, 12)}h ago` },
    ],
    feedLabel: "Pipeline classification",
    feed: [
      ...sample(r, CLEAN_SAMPLES, 2).map((t) => ({
        title: t,
        meta: `score ${between(r, 88, 99)} · training set`,
        tag: "high-quality",
        tagTone: "var(--node-file)",
      })),
      ...sample(r, QUARANTINED_SAMPLES, 2).map((t) => ({
        title: t,
        meta: `score ${between(r, 12, 44)} · quarantined`,
        tag: "negative",
        tagTone: "var(--destructive)",
      })),
    ],
    gauge: splitRatio,
    gaugeLabel: "Production-ready share",
  };

  /* 5 — Instruction-Tuning Memory */
  const prompts = Math.max(120, Math.round((b.files + 80) * (2.4 + r() * 1.2)));
  const adrs = Math.max(4, Math.round(b.services * (0.6 + r() * 0.5)));
  const docs = Math.max(20, Math.round(b.modules * (1.4 + r() * 0.8)));
  const qaPairs = Math.round(prompts * (0.7 + r() * 0.5));

  const s5: MemorySystem = {
    id: "instruction",
    index: 5,
    name: "Instruction-Tuning Memory",
    subtitle: "Contextual QA & Prompt Logs",
    tone: "var(--node-capability)",
    badge: "Senior architect",
    whatItIs:
      "The repository of developer prompts, architecture decision records (ADRs) and internal documentation.",
    itsWork:
      "Powers the system to act as an expert senior architect, answering deep internal codebase questions instantly.",
    metrics: [
      { label: "Prompts logged", value: group(prompts) },
      { label: "ADRs indexed", value: group(adrs) },
      { label: "Docs embedded", value: group(docs) },
      { label: "QA pairs", value: group(qaPairs) },
    ],
    feedLabel: "Indexed context",
    feed: [
      ...sample(r, ADRS, 2).map((t) => ({
        title: t,
        meta: `embedded · cited ${between(r, 3, 60)}×`,
        tag: "ADR",
        tagTone: "var(--node-capability)",
      })),
      ...sample(r, PROMPTS, 2).map((t) => ({
        title: t,
        meta: `answered · ${between(r, 1, 30)}d ago`,
        tag: "QA",
        tagTone: "var(--node-service)",
      })),
    ],
    gauge: 0.7 + r() * 0.25,
    gaugeLabel: "Knowledge coverage",
  };

  const systems = [s1, s2, s3, s4, s5];
  const total =
    nodesTracked + edges + breaks + accepted + rejected + cleanSamples + quarantined + prompts;

  return {
    systems,
    summary: {
      totalMemories: group(total),
      freshness: `${between(r, 2, 40)}s ago`,
      coverage: `${between(r, 88, 99)}%`,
      autonomy: `${Math.round(((autoResolved / breaks) * 0.6 + acceptRate * 0.4) * 100)}%`,
    },
  };
}
