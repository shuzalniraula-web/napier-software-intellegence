# Napier Technology Stack — Engineering Allocation

Napier is engineered as a polyglot, distributed system. Each language and technology
is chosen for a specific responsibility. There is no compromise on the allocation
below — it defines the system boundary and ownership.

| Technology                                    | Allocation | Responsibility                               |
| --------------------------------------------- | ---------- | -------------------------------------------- |
| Rust                                          | 30%        | Code intelligence and deterministic analysis |
| Go                                            | 20%        | Distributed backend and orchestration        |
| TypeScript + React                            | 12%        | Product interface and visualization          |
| PostgreSQL                                    | 12%        | Authoritative system model and transactions  |
| ClickHouse                                    | 10%        | Runtime telemetry and historical analytics   |
| Qdrant                                        | 6%         | Semantic retrieval                           |
| Python                                        | 4%         | ML experimentation and evaluation            |
| Redis                                         | 3%         | Caching                                      |
| Security, testing and reliability engineering | 3%         | System-wide assurance                        |

> **Allocation ≠ language-byte share.** The percentages above govern
> engineering responsibility and ownership — enforced by
> `scripts/verify-stack.mjs` wiring checks and per-layer CI jobs — not
> GitHub's language bar, which counts tracked bytes. Measured tracked
> bytes (2026-12-12, excluding generated vendor output): TypeScript
> ~91% (the product UI, server routes, tests, and the TypeScript
> analysis engine all live there by design), Rust ~6%, PLpgSQL ~2%,
> CSS ~1%, Go and Python <1% each. A small Rust/Go byte share is the
> honest shape of this system: few lines, authoritative roles (Rust
> verdicts/classification, Go job services). Rewriting the product
> into Rust/Go merely to move a byte bar would be dishonest churn.

---

## Rust — 30% — Code intelligence and deterministic analysis

Located in `rust-engine/` (native gRPC engine + bench/gate binaries) and
`napier-worker/` (the issue-intelligence engines: `napier-core`,
`napier-blast`, `napier-drift`, `napier-orchestrator`, shipped both as a
wasm32 Cloudflare Worker and as the native Fly.io server
`napier-issues-serve`). Owns:

- Dependency graph construction and traversal
- Blast radius computation (`nykst_blast_radius`)
- Detection rules engine (deterministic finding of bugs, secrets, anti-patterns)
- Consequence memory analysis
- Self-heal deterministic fix generation
- Type-impact analysis (async→sync, removed exports, signature drift)
- AST parsing for TypeScript/JavaScript, Python, Go, Rust, Java, C++

Communication: Exposes a gRPC/JSON API consumed by the Go backend and the MCP server.

### Key invariants

- Zero false positives are acceptable — a finding must name file, line, and evidence.
- Deterministic: same input always produces same output.
- No AI key required for any Rust analysis path.

---

## Go — 20% — Distributed backend and orchestration

Located in `go-backend/`. Owns (verified routes in `internal/api/router.go`):

- Job queue endpoints: `POST /api/self/jobs/heal`, `/api/team/workspaces/…`
- MCP analyze endpoint: `POST /api/mcp/analyze`
- Health endpoint: `GET /health` (probed by the TypeScript worker when
  `GO_BACKEND_URL` is configured; status reported honestly at
  `/api/company/infrastructure`)

Live issue-depth path (no LLM, no model key): the panel calls the
TypeScript worker `POST /api/issues/depth` → Fly native server
`POST /go/depth` → **Go** `POST /api/depth` (orchestration boundary,
`go-backend/internal/api/depth.go`) → **Rust** `POST /depth`
(`napier-core::depth`). When Fly secrets are not configured the worker
falls back explicitly to the Rust/WASM worker and labels the response
`rust-wasm`; TypeScript never computes depth and never claims the Go path
when it did not run.

Communication (docker-compose): PostgreSQL for state (`DATABASE_URL`),
Redis for cache (`REDIS_ADDR`), Rust engine via gRPC (`RUST_ENGINE_ADDR`).
GitHub OAuth, webhooks and the MCP HTTP transport live in the TypeScript
worker (`src/routes/api.integrations.github.*`, `src/lib/mcp.server.ts`),
not in Go — this allocation owns the Go job/MCP-analyze services.

---

## TypeScript + React — 12% — Product interface and visualization

Located in `src/`. Owns:

- Landing page, workspace dashboard, graph navigator
- Issue detail panels with Impact-style template
- Self-heal UI, floating Napier widget
- MCP guide and token connect pages
- TanStack Router routes

Communication: direct PostgreSQL (Supabase) reads/writes; env-gated
adapters to Go backend (`GO_BACKEND_URL`), ClickHouse (`CLICKHOUSE_URL`),
Qdrant (`QDRANT_URL`) and Redis (Upstash REST) with explicit fallbacks
reported by `/api/company/infrastructure` — never silent substitution.

---

## PostgreSQL — 12% — Authoritative system model and transactions

Located in Supabase (`supabase/migrations/`). Owns:

- Workspaces, members, roles, capabilities
- Repository mappings and ingestion records
- Issue records, fix plans, consequence memory
- Membership tier catalogue display (checkout is simulated in-browser;
  no payment or subscription data is stored anywhere)
- Audit ledger for all system transactions

### Key invariants

- Every system mutation is a transactional row write.
- Row-level security enforces workspace isolation.
- Foreign keys maintain referential integrity across workspaces, repos, and issues.

---

## ClickHouse — 10% — Runtime telemetry and historical analytics

Owns:

- Ingestion latency and duration histograms
- Guard verdict distribution (block/warn/allow)
- Self-heal fix success/failure rates
- MCP tool call volumes and error rates
- Repository mapping growth over time

### Key invariants

- Append-only, columnar storage.
- Retention: 90 days hot, 1 year cold.

### Runtime wiring

`src/lib/analytics.server.ts` queries ClickHouse when `CLICKHOUSE_URL`
is configured (production secret present), falling back to Supabase
otherwise; the active backend is reported, never implied.

---

## Qdrant — 6% — Semantic retrieval

Owns:

- Code embedding search ("find retry logic without knowing file names")
- Issue similarity search ("find past incidents like this one")
- Natural language query over the codebase graph

Communication: gRPC from Go backend, Rust engine for embedding generation.

### Runtime wiring

`src/lib/vector-stores.server.ts` upserts/searches Qdrant from
`workspace-memory-vector.server.ts` when `QDRANT_URL` is configured,
with Supabase pgvector fallback otherwise.

---

## Python — 4% — ML experimentation and evaluation

Located in `python-ml/`. Owns:

- Embedding model evaluation and comparison
- Fix suggestion ranking experiments
- False positive/negative rate measurement
- A/B test analysis for guard thresholds

Communication: Batch jobs, not on the critical path. Results feed back into Rust detection rules and Qdrant collections.

---

## Redis — 3% — Caching

Owns:

- Hot repository metadata cache
- Session and rate-limit counters
- MCP tool response cache (short TTL)

### Runtime wiring

`src/lib/redis.server.ts` (Upstash REST) backs analytics caching when
`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` are configured;
unconfigured means a clean cache miss, reported as fallback — not a
silent in-memory substitute.

---

## Security, testing and reliability engineering — 3% — System-wide assurance

Owns:

- Penetration test cadence and remediation tracking
- Deterministic test suite (every finding must be reproducible)
- CI gate: type-impact check, break-rate comparison, guard verdict verification
- Incident runbook and post-mortem process

---

## Declared platform & supporting technologies

The nine allocation rows above are the non-negotiable split (total 100%).
Everything actually in use also runs **inside** one of those rows — this
section declares it so nothing in production is undeclared. Percentages
do not change.

| Technology                                              | Allocation row                        | Where it runs / is used                                                                              |
| ------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Cloudflare Workers + Wrangler                           | TypeScript + React (hosting)          | Production runtime of the main app (`napier-software-intelligence` worker)                           |
| Fly.io                                                  | Rust (hosting)                        | Native server app (`napier-software-intellegence`) for tree-sitter scan, sandbox gates, agent runner |
| TanStack Start + Nitro (cloudflare preset)              | TypeScript + React                    | SSR/server-route framework and build target                                                          |
| Vite + @vitejs/plugin-react                             | TypeScript + React                    | Build tooling                                                                                        |
| Tailwind CSS v4                                         | TypeScript + React                    | Styling system                                                                                       |
| Motion (`motion/react`)                                 | TypeScript + React                    | Spring-physics UI animation vocabulary                                                               |
| Radix UI + Zod                                          | TypeScript + React                    | Accessible primitives, schema validation                                                             |
| Supabase (Postgres hosting, Auth, pgvector)             | PostgreSQL                            | Authoritative DB; pgvector is the Qdrant fallback                                                    |
| Upstash (serverless Redis REST)                         | Redis                                 | Production Redis hosting when configured                                                             |
| Docker + docker-compose                                 | Security (local topology)             | Local full stack: postgres, redis, clickhouse, qdrant, rust-engine, go-backend                       |
| Bun                                                     | Security (test runtime)               | `bun test` suite locally and in CI                                                                   |
| Node.js                                                 | TypeScript + React (build)            | npm scripts and CI                                                                                   |
| tree-sitter + tree-sitter-rust / tree-sitter-typescript | Rust                                  | Native AST extraction and source scan (`napier-blast`, `napier-drift`)                               |
| petgraph (`StableDiGraph`, `Bfs`, `tarjan_scc`)         | Rust                                  | Blast walks and cycle detection                                                                      |
| tokio                                                   | Rust                                  | Async sandbox gates and agent runner (native server)                                                 |
| tonic + prost (gRPC)                                    | Rust                                  | `rust-engine` transport                                                                              |
| axum + tower-http                                       | Rust                                  | `napier-issues-serve` HTTP API                                                                       |
| serde / serde_json / chrono / thiserror                 | Rust                                  | Typed schemas, timestamps, errors (`napier-core`)                                                    |
| GitHub API + GitHub App (OAuth)                         | TypeScript + React                    | Repo connection, ingestion, live issues, PR creation                                                 |
| Slack + Jira connectors                                 | TypeScript + React                    | Connectors panel integrations                                                                        |
| Anthropic API (BYOK)                                    | TypeScript + React; Rust agent runner | User-supplied keys only — Co Work agents and the Claude Code agent                                   |
| OpenAI API (BYOK)                                       | TypeScript + React; Rust agent runner | User-supplied keys only — Co Work agents and the Codex agent                                         |
| Claude Code CLI (`@anthropic-ai/claude-code`)           | Rust (Fly image)                      | Buildspace coding-agent runner (headless, sandbox clone)                                             |
| Codex CLI (`@openai/codex`)                             | Rust (Fly image)                      | Buildspace coding-agent runner (headless, sandbox clone)                                             |
| OpenCode CLI (`opencode-ai`)                            | Rust (Fly image)                      | Buildspace coding-agent runner (headless, sandbox clone)                                             |
| Cursor Agent CLI (`cursor-agent`)                       | Rust (Fly image)                      | Buildspace coding-agent runner (headless, sandbox clone; per-user CURSOR_API_KEY)                    |
| Gemini CLI (`@google/gemini-cli`)                       | Rust (Fly image)                      | Buildspace coding-agent runner (headless, sandbox clone; per-user GEMINI_API_KEY)                    |
| Qwen Code CLI (`@qwen-code/qwen-code`)                  | Rust (Fly image)                      | Buildspace coding-agent runner (headless, sandbox clone; per-user DashScope key)                     |

Undeclared-by-design: nothing else. If a technology is used in
production or CI, it appears above or in the nine rows. `scripts/verify-stack.mjs`
enforces the headline declarations below.

---

## Closed-issue intelligence

A GitHub close is only a status change. Napier computes a Rust dossier
(`napier-core::closed`, `POST /closed`) through the Go orchestrator and
classifies each closed issue as `recurred`, `fix_linked`, `commit_only` or
`unlinked`. It joins the stored issue text to affected files, PRs that
explicitly close it, commits touching those paths, later closed issues and
still-open issues on the same paths, architecture layers, direct and hop-2
importers, cycles, entrypoints/tests/services, legacy churn/co-change, and
cross-repository importers. Without a joined CI outcome it never claims
"verified" — the outcome section says so explicitly. No LLM is involved.

---

## Buildspace agent connections (your own plan)

A signed-in user can connect their own coding-agent credential in
Buildspace: a Claude subscription OAuth token (`claude setup-token` →
`CLAUDE_CODE_OAUTH_TOKEN`) or Anthropic API key, a Codex access token /
`~/.codex/auth.json` (ChatGPT plan sign-in) or OpenAI API key, a Cursor
API key (Cursor's documented headless credential; there is no Cursor
subscription-token option), an OpenCode provider API key (Anthropic, OpenAI,
Google, DeepSeek, OpenRouter, Groq, xAI, Mistral, Moonshot, Alibaba, Z.AI, OpenCode Zen, or OpenCode Free — the $0 models
(big-pickle, muse-ember-1.1-free, hy4-flash-free, iceman-free, …) which need
no key at all; subscription tokens cannot be used through OpenCode), a Gemini
CLI AI Studio API key, or a Qwen Code DashScope API key (interactive OAuth
logins for Gemini/Qwen are not paste-in credentials). Credentials are stored AES-256-GCM encrypted in
`user_agent_connections` (service-role only), decrypted only server-side,
and forwarded to the Fly Rust runner only for that user's run. The runner
applies exactly one credential plan per process and removes every other
credential env var — an operator `ANTHROPIC_API_KEY` must never shadow a
user's Claude subscription token — stages Codex logins into a throwaway
`CODEX_HOME` via stdin, redacts secrets from all output, and reports
`credentialSource` (`user-subscription` / `user-api-key` / `operator`) with
every result. Without a connection, operator Fly secrets are the fallback;
without either, runs fail closed naming what to connect. A Free Model
Library (models.dev + OpenRouter $0 catalogs, snapshot in
`src/lib/model-catalog.ts`) in both the landing dashboard and Buildspace
lets users pick a free/OpenAI-compatible model and work immediately:
no-key OpenCode free models preselect in the runner via a one-shot
intent, free-key providers (OpenRouter, NVIDIA, Google, Groq, Mistral)
open the connection UI.

---

## Interface contracts

| Boundary                              | Protocol               | Owner                                          |
| ------------------------------------- | ---------------------- | ---------------------------------------------- |
| Frontend → Go backend                 | REST / gRPC-JSON       | TypeScript ↔ Go (`GO_BACKEND_URL`, env-gated)  |
| TypeScript worker → Rust WASM         | in-process WebAssembly | TypeScript ↔ Rust (authoritative classify)     |
| TypeScript worker → Fly native server | HTTPS JSON (proxied)   | TypeScript ↔ Rust (sources, gates, agent runs) |
| Go backend → Rust engine              | gRPC                   | Go ↔ Rust                                      |
| Go backend → Qdrant                   | gRPC                   | Go ↔ Qdrant                                    |
| Go backend → ClickHouse               | HTTP                   | Go ↔ ClickHouse                                |
| Go backend → Redis                    | RESP                   | Go ↔ Redis                                     |
| MCP client → TypeScript worker        | HTTP (MCP)             | Any ↔ TypeScript (`src/lib/mcp.server.ts`)     |
| Fly native server → GitHub            | HTTPS clone            | Rust → GitHub (sandbox clones)                 |
| Fly native server → agent CLIs        | subprocess             | Rust → Claude Code / Codex / OpenCode          |
| Rust engine → filesystem              | direct file read       | Rust                                           |

---

## Deployment topology

```
Cloudflare Worker — TypeScript + React (12%) + Nitro server routes
 ├─ PostgreSQL / Supabase (12%) ........ authoritative model (+ pgvector fallback)
 ├─ Rust WASM in-worker (30%) .......... authoritative classify, never silent TS fallback
 ├─ HTTPS ─▶ Fly.io native Rust server (30%)
 │     treesitter source scan · sandbox gates · Claude Code/Codex/OpenCode runner
 ├─ Env-gated adapters (reported honestly at /api/company/infrastructure):
 │     Go backend (20%, GO_BACKEND_URL) · ClickHouse (10%) · Qdrant (6%) · Redis/Upstash (3%)
 └─ GitHub API/App · Slack/Jira connectors · Anthropic/OpenAI (BYOK only)

Local docker-compose mirrors the supporting services:
postgres · redis · clickhouse · qdrant · rust-engine · go-backend
Python (4%) runs in CI evaluation only; Security/testing (3%) is the
tokenless Rust gate + deterministic suites in CI.
```

---

## Build commands

```bash
# Rust engine
cd rust-engine && cargo build --release

# Go backend
cd go-backend && go build ./...

# TypeScript product
npm run build

# Python ML
cd python-ml && pip install -r requirements.txt

# Full system
docker-compose up -d
```
