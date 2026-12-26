/**
 * verify-stack — enforces the non-negotiable Technology Engineering allocation
 * and checks that every layer actually exists and is wired.
 *
 * Run: npm run verify:stack
 * Used locally and in CI (.github/workflows/verify-stack.yml).
 */

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const exists = (p) => existsSync(join(ROOT, p));

// The exact, non-negotiable allocation. Any drift is a hard failure.
const ALLOCATION = [
  {
    tech: "Rust",
    pct: 30,
    role: "Code intelligence and deterministic analysis",
    dir: "rust-engine",
    marker: "detect",
  },
  {
    tech: "Go",
    pct: 20,
    role: "Distributed backend and orchestration",
    dir: "go-backend",
    marker: "ProcessJobs",
  },
  {
    tech: "TypeScript + React",
    pct: 12,
    role: "Product interface and visualization",
    dir: "src",
    marker: "createFileRoute",
  },
  {
    tech: "PostgreSQL",
    pct: 12,
    role: "Authoritative system model and transactions",
    dir: "supabase/migrations",
    marker: "CREATE TABLE",
  },
  {
    tech: "ClickHouse",
    pct: 10,
    role: "Runtime telemetry and historical analytics",
    dir: "clickhouse",
    marker: "guard_verdicts",
  },
  { tech: "Qdrant", pct: 6, role: "Semantic retrieval", dir: "qdrant", marker: "code_embeddings" },
  {
    tech: "Python",
    pct: 4,
    role: "ML experimentation and evaluation",
    dir: "python-ml",
    marker: "def evaluate",
  },
  { tech: "Redis", pct: 3, role: "Caching", dir: "docker-compose.yml", marker: "redis:" },
  {
    tech: "Security, testing and reliability engineering",
    pct: 3,
    role: "System-wide assurance",
    dir: "gate",
    marker: "gate",
  },
];

const failures = [];
const rows = [];

// 1. Allocation must total exactly 100%.
const total = ALLOCATION.reduce((sum, a) => sum + a.pct, 0);
if (total !== 100) failures.push(`Allocation totals ${total}%, expected exactly 100%`);
rows.push(`Allocation total: ${total}%`);

// 2. TECH-STACK.md must document the exact allocation (contract).
let stackDoc = "";
if (exists("TECH-STACK.md")) stackDoc = read("TECH-STACK.md");
else failures.push("TECH-STACK.md missing — the allocation contract is not documented");

for (const a of ALLOCATION) {
  // Simple literal check: look for the tech name followed later by "| <pct>%"
  // on the same line. Avoids regex escaping headaches with "+" and commas.
  if (stackDoc) {
    const line = stackDoc.split("\n").find((l) => l.includes(a.tech));
    if (!line || !line.includes(`| ${a.pct}%`)) {
      failures.push(`TECH-STACK.md does not state ${a.tech} ${a.pct}%`);
    }
  }
}

// 2b. Platform/supporting technologies actually in use must be DECLARED
// in TECH-STACK.md. Anything running in production or CI that is not
// declared there fails this contract — declare it under its allocation
// row (percentages never change) instead of deleting the check.
const REQUIRED_DECLARATIONS = [
  "Cloudflare Workers",
  "Fly.io",
  "TanStack Start",
  "Nitro",
  "Vite",
  "Tailwind CSS",
  "Docker",
  "tree-sitter",
  "petgraph",
  "tokio",
  "axum",
  "Claude Code",
  "Codex",
  "Cursor",
  "Gemini CLI",
  "Qwen Code",
  "OpenCode",
  "Anthropic",
  "OpenAI",
  "Supabase",
  "Upstash",
  "Bun",
];
for (const declaration of REQUIRED_DECLARATIONS) {
  if (!stackDoc.includes(declaration))
    failures.push(`TECH-STACK.md does not declare in-use technology: ${declaration}`);
}
rows.push(
  `Declared platforms/supporting tech: ${REQUIRED_DECLARATIONS.length} checked in TECH-STACK.md`,
);

// 3. Every layer must exist on disk and contain its marker.
function collectFiles(dir, out = []) {
  if (!existsSync(join(ROOT, dir))) return out;
  const stat = readdirSync(join(ROOT, dir), { withFileTypes: true });
  for (const e of stat) {
    const full = join(dir, e.name);
    if (e.isDirectory()) collectFiles(full, out);
    else out.push(full);
  }
  return out;
}

for (const a of ALLOCATION) {
  if (!exists(a.dir)) {
    failures.push(`Missing layer directory/file: ${a.dir} (${a.tech})`);
    rows.push(`${a.tech.padEnd(32)} ${String(a.pct).padStart(2)}%  MISSING`);
    continue;
  }
  const files = a.dir.endsWith(".yml") ? [a.dir] : collectFiles(a.dir);
  const hasMarker = files.some((f) => {
    try {
      return read(f).includes(a.marker);
    } catch {
      return false;
    }
  });
  if (!hasMarker) failures.push(`${a.tech}: marker "${a.marker}" not found under ${a.dir}`);
  rows.push(
    `${a.tech.padEnd(32)} ${String(a.pct).padStart(2)}%  ${hasMarker ? "OK" : "NO MARKER"}  ${a.role}`,
  );
}

// 4. Build scripts must be wired for Rust + Go automation.
const pkg = JSON.parse(read("package.json"));
for (const script of ["verify:stack", "verify:rust", "verify:go"]) {
  if (!pkg.scripts?.[script]) failures.push(`package.json missing script: ${script}`);
}
if (!exists(".github/workflows/verify-stack.yml")) failures.push("CI workflow missing");

// 5. The allocation must be used, not merely present. Each of these pairs is
//    a live call site: removing the wiring fails this contract.
const WIRING = [
  {
    file: "src/lib/rust-engine.ts",
    marker: "requireRust: true",
    label: "Rust authoritative guard",
  },
  {
    file: "src/components/graph/NodeInspector.tsx",
    marker: "authoritativeImpactLevel",
    label: "Rust used by live UI",
  },
  { file: "src/lib/redis.server.ts", marker: "UPSTASH_REDIS_REST_URL", label: "Redis adapter" },
  { file: "src/lib/analytics.server.ts", marker: "cacheGet<", label: "Redis used by live metrics" },
  {
    file: "src/lib/infrastructure-status.server.ts",
    marker: "redisStatus",
    label: "Redis status visible",
  },
  {
    file: "src/lib/issue-intelligence.ts",
    marker: "napier-issues",
    label: "Rust issue engines used by Issue panel",
  },
  {
    file: "src/routes/api.integrations.github.latest.ts",
    marker: "supabaseAdmin",
    label: "PostgreSQL (Supabase) live path",
  },
  {
    file: "src/lib/analytics.server.ts",
    marker: "clickhouseEnabled",
    label: "ClickHouse analytics path",
  },
  { file: "src/lib/vector-stores.server.ts", marker: "qdrantEnabled", label: "Qdrant vector path" },
  {
    file: "src/lib/infrastructure-status.server.ts",
    marker: "GO_BACKEND_URL",
    label: "Go backend wired into worker/status path",
  },
  {
    file: ".github/workflows/verify-stack.yml",
    marker: "evaluate_fixes.py",
    label: "Python evaluation runs in CI",
  },
  {
    file: "scripts/gate-offline.mjs",
    marker: "Rust gate binary missing",
    label: "Tokenless security gate",
  },
  {
    file: "fly.toml",
    marker: "napier-software-intellegence",
    label: "Fly.io native Rust server declared",
  },
  {
    file: "go-backend/main.go",
    marker: "ListenAndServe",
    label: "Go backend actually serves (not just logs)",
  },
  {
    file: "go-backend/internal/api/depth.go",
    marker: "handleDepth",
    label: "Go orchestrates Rust depth",
  },
  {
    file: "src/routes/api.issues.depth.ts",
    marker: 'fetchRustWorker(context, "/depth"',
    label: "Panel reaches Rust depth through the Cloudflare wasm worker",
  },
  {
    file: "napier-worker/crates/napier-core/src/closed.rs",
    marker: "compute_closed",
    label: "Rust closed-issue dossiers",
  },
  {
    file: "go-backend/internal/api/closed.go",
    marker: "handleClosed",
    label: "Go orchestrates closed-issue dossiers",
  },
  {
    file: "src/routes/api.issues.closed.ts",
    marker: 'fetchRustWorker(context, "/closed"',
    label: "Panel reaches closed-issue Rust path through the Cloudflare wasm worker",
  },
  {
    file: "src/lib/agent-connections.server.ts",
    marker: "user_agent_connections",
    label: "Per-user Buildspace agent connections (encrypted storage)",
  },
  {
    file: "src/routes/api.issues.agent.ts",
    marker: "loadAgentCredential",
    label: "Agent runs load the user's connected credential server-side",
  },
  {
    file: "napier-worker/server/src/agent.rs",
    marker: "plan_user_credential",
    label: "Rust runner applies per-user credential plans (subscription/API key)",
  },
];
console.log("Real-usage wiring (allocation must be used, not only present)");
for (const wiring of WIRING) {
  const ok = exists(wiring.file) && read(wiring.file).includes(wiring.marker);
  if (!ok)
    failures.push(
      `Not actually wired: ${wiring.label} (${wiring.file} missing "${wiring.marker}")`,
    );
  console.log(`  ${ok ? "OK" : "MISSING"}  ${wiring.label}`);
}

console.log("Napier Technology Engineering Allocation");
console.log("=".repeat(70));
console.log(rows.join("\n"));
console.log("=".repeat(70));

if (failures.length) {
  console.error(`FAILED (${failures.length}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log("PASS — allocation exact (100%), all 9 layers present and wired.");
