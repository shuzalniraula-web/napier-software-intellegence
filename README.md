# Napier — Software Intelligence 

**See what a change will break before it ships.**

Napier builds one living system model of your company's software — code,
dependencies, architecture, history, decisions, incidents, owners and signals —
so teams (and the AI agents they already use) know the consequences *before*
they change anything.

Programmable workflow infrastructure for engineering teams: it maps, reasons,
guards, remembers what actually happened, and serves that memory back to every
agent through MCP.

**Live product:** https://napier-software-intelligence.shuzalniraula.workers.dev/

> Naming note: the product is **Napier** — tool names, env vars, routes and
> copy all use it. A few *internal storage* names still carry the legacy
> `nykst_` prefix (database tables, cookies, browser storage keys); those
> are kept so existing data and sessions survive, and are invisible in the
> product. Old `nykst_*` MCP tool names and `NYKST_*` env vars remain
> accepted for compatibility.

## What it does

- **Connects GitHub** (OAuth / GitHub App), plus **Slack, Jira and Gmail**
  connectors, into one company graph.
- **Reads real code with deterministic Rust engines** — dependency graph,
  blast radius, silent drift, issue depth, closed-issue dossiers, cycles,
  entrypoints, tests and architecture layers. No fabricated health scores:
  the Scorecard is computed from real commit/PR/issue signals, and when there
  is no data it shows an honest empty state.
- **Five workspace views** for a connected repo: Overview, Issues, Co Work,
  Buildspace, Scorecard.
- **Buildspace — run your own coding agents inside Napier.** Connect the one
  subscription/API key you already have and run it in Napier's sandbox clone
  with repo evidence and blast context attached:
  - **Claude Code** — native subscription workspace (browser sign-in, login
    persists in the workspace)
  - **Cursor** — native subscription workspace
  - **Codex CLI, Gemini CLI, Qwen Code** — connect your credential, then run
  - **OpenCode** — provider API keys, or **OpenCode Free models with no key
    at all** (e.g. Big Pickle, with live fallback if a free model retires)

  A diff only becomes *Ready* after Napier's four gates pass. Napier never
  claims it deployed your change — your CI is authoritative.
- **Reviews changes before they merge**: server-side safety guard before any
  PR can be created, guarded drafts, PR comments and Slack posts.
- **Enforces itself in the pipeline**: `napier gate` (`gate/`) runs the
  blast-radius check on the exact before/after contents of every changed
  file as a required CI job or a local pre-push hook. A blocked change fails
  the build or the push — no web UI needed to onboard.
- **Co Work agents** with role lenses, Economy batching and Deep mode, plus
  an offline mode.
- **Measures real value** from real events (`GET /api/company/evaluation`)
  and produces a one-page, evidence-only company report at `/company/report`.

## The Neural Consequence Layer

The one thing a coding agent cannot build for itself: a shared,
outcome-verified memory of **what this company actually paid for**.

```
review (guard verdict + score)
   -> real CI / deploy outcome        <- GitHub webhook, exact changed files
   -> attributed to that path         <- exact ref, then causal path match
   -> lesson with confidence          <- Wilson lower bound + recency decay
   -> next guard score adjusted       <- learned multiplier, per path
   -> next agent inherits it          <- napier_consequence (MCP) + Co Work context
```

Every number comes from an observed review and an observed outcome. Nothing
is invented, and when there is not enough evidence Napier says so and stays
neutral (`unproven`).

| Module | Role |
|---|---|
| `src/lib/neural-consequence.ts` | Pure reasoning: lesson extraction, confidence, forecast, guard retune |
| `src/lib/consequence-ledger.ts` | Prediction/outcome join with exact / causal / repository attribution |
| `src/lib/consequence-memory.server.ts` | Persisted lesson store, workspace forecasts, refresh on outcome |
| `src/lib/production-signals.ts` | Extracts the exact files each GitHub event touched |

Lesson kinds: `protected-path`, `blind-spot`, `over-guard`, `stable-path`,
`unproven`. Only the first four change behaviour.

## MCP — Napier memory for any agent

Napier exposes **18 MCP tools** over HTTP (`/api/mcp`, tool list at
`/api/mcp/tools`) in `src/lib/mcp.server.ts`, so Claude Code, Codex, Cursor
or any MCP client starts from the company's memory:

`napier_begin`, `list_repositories`, `get_architecture`, `get_impact`,
`find_usages`, `search_files`, `napier_blast_radius`, `napier_pre_write`,
`napier_verify_fit`, `napier_repair_fit`, `napier_promote_what_if`, `napier_consequence`,
`napier_latest_artifact`, `napier_share_finding`, `napier_propose_change`,
`get_monitoring_status`, `list_incidents`, `trigger_health_check`.

(The pre-rebrand `nykst_*` tool names remain accepted as aliases.)

MCP is *not* the same as Buildspace: MCP gives an external agent Napier's
tools/memory, while Buildspace actually runs the agent CLI in Napier's
sandbox (see below).

## Technology — corrected and honest

> **Read this first:** the percentages below are an *engineering
> responsibility allocation*, enforced by `npm run verify:stack` — they are
> **not** GitHub's language-byte share. Tracked bytes are TypeScript-dominant
> (~91%; measured 2026-12-12 in `TECH-STACK.md`) because the product UI,
> server routes and tests live there. The Rust/Go share is small in bytes
> but authoritative in role: few lines, deterministic verdicts and services.

| Technology | Allocation | Responsibility |
|---|---|---|
| Rust | 30% | Code intelligence and deterministic analysis |
| Go | 20% | Distributed backend and orchestration |
| TypeScript + React | 12% | Product interface and visualization |
| PostgreSQL | 12% | Authoritative system model and transactions |
| ClickHouse | 10% | Runtime telemetry and historical analytics |
| Qdrant | 6% | Semantic retrieval |
| Python | 4% | ML experimentation and evaluation |
| Redis | 3% | Caching |
| Security, testing and reliability engineering | 3% | System-wide assurance |
| **Total** | **100%** | |

Full contract, wiring checks and interface boundaries: [TECH-STACK.md](TECH-STACK.md).

### What actually runs in production today

| Piece | Where | Notes |
|---|---|---|
| Main app | Cloudflare Worker `napier-software-intelligence` | TanStack Start + Nitro (cloudflare preset), React 19, Vite, Tailwind CSS v4, Radix UI, Motion. Built with `npm run build`, deployed with Wrangler. |
| Rust engines (WASM) | Cloudflare Worker `napier-issues` (`napier-worker/worker`) | classify / blast / drift / depth / closed verdicts via the `NAPIER_RUST` service binding. `requireRust: true` — no silent TypeScript fallback; if the engine is unavailable the verdict is withheld and labelled. |
| Rust sandbox server | `napier-worker/server` (`napier-issues-serve`, port 8080) | Native binary: tree-sitter source scan, sandbox gates, Buildspace agent runner, native Claude/Cursor/Codex PTY bridges, and the keyless `/free-gen` endpoint. Configured for Fly.io in `fly.toml` (app `napier-software-intellegence-ticwwa`, region `sin`) — until that Fly deployment is active/billed, run it on any host you control or locally behind a Cloudflare Tunnel (see sandbox section below). |
| Go backend | `go-backend/` | Job/MCP-analyze services and depth/closed orchestration (`/api/depth`, `/api/closed` -> Rust). Runs as a sidecar on the Fly sandbox host (port 8081); from the Cloudflare Worker it is env-gated via `GO_BACKEND_URL` and its status is reported honestly. |
| PostgreSQL | Supabase (`supabase/migrations/`) | Authoritative model: workspaces, repos, issues, memory, ledger. pgvector there is also the Qdrant fallback. |
| ClickHouse | `clickhouse/` + `src/lib/analytics.server.ts` | **Optional/env-gated** (`CLICKHOUSE_URL`); falls back to Supabase and reports which backend answered. Local stack in `docker-compose.yml`. |
| Qdrant | `qdrant/` + `src/lib/vector-stores.server.ts` | **Optional/env-gated** (`QDRANT_URL`); falls back to Supabase pgvector. |
| Redis | `src/lib/redis.server.ts` (Upstash REST) | **Optional/env-gated** (`UPSTASH_REDIS_REST_URL`/`TOKEN`); unconfigured means a clean cache miss, reported as `none` — never a silent in-memory substitute. |
| Python ML | `python-ml/evaluate_fixes.py` | CI evaluation only (false-positive/negative rates, guard thresholds). Not part of the production request path. |
| Agent CLIs (sandbox host) | Fly image / local sandbox host | Claude Code, Codex, Cursor Agent, Gemini CLI, Qwen Code, OpenCode installed on the sandbox host only. Users bring their own subscriptions/keys; Napier does not provide them. |

Local full stack (postgres, redis, clickhouse, qdrant, rust-engine,
go-backend): `docker compose up -d` — see [TECH-STACK.md](TECH-STACK.md).

## Buildspace sandbox — required for agent runs

Buildspace agent runs (including OpenCode Free and keyless chat fallback)
execute on a **reachable Rust sandbox server**, never in the browser or the
Cloudflare Worker. Configure the Worker with two secrets:

```bash
wrangler secret put NAPIER_SANDBOX_URL   # e.g. https://<your-sandbox-app>.fly.dev
wrangler secret put NAPIER_SANDBOX_KEY   # same value as the sandbox SANDBOX_SHARED_SECRET
```

Health/diagnosis: `GET /api/sandbox/health` reports a stage — `ready`,
`not_configured`, `dns_or_proxy` (Cloudflare 1016/530: the hostname does not
resolve), `auth`, `cli_missing`, `network`, or `upstream_error`.

- **Stable/public:** deploy `napier-worker/server` on Fly (see
  [napier-worker/README.md](napier-worker/README.md) and `fly.toml`) and point
  the secrets above at that stable URL.
- **Local development (Windows):** run `scripts\connect-local-sandbox.bat` —
  it starts `napier-issues-serve`, opens a Cloudflare Tunnel, updates the
  Worker secrets and verifies health. Tunnel (`*.trycloudflare.com`) URLs are
  **ephemeral**: if the tunnel restarts the URL changes and the old one dies
  with error 1016 until you re-run the script. Keep the PC awake and both
  processes running while using agents.

Without a reachable sandbox, graph/code analysis still works, but agent runs
fail closed with a structured error naming the problem.

## Configuration

Public vars live in `wrangler.jsonc` (`SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_APP_SLUG`,
`GITHUB_REDIRECT_URI`, `NAPIER_RUST_URL`, `NAPIER_ADMIN_GITHUB_ID`).
Secrets (never commit values): `SUPABASE_SERVICE_ROLE_KEY`,
`GITHUB_CLIENT_SECRET` (or `CLIENT_SECRET`), `NAPIER_BYOK_SECRET` (encrypts
BYOK keys and Buildspace agent connections), `NAPIER_SANDBOX_URL`,
`NAPIER_SANDBOX_KEY`, and optionally `GO_BACKEND_URL`, `CLICKHOUSE_URL`,
`QDRANT_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
See [LAUNCH.md](LAUNCH.md) for the full runbook and
[GITHUB-APP-SETUP.md](GITHUB-APP-SETUP.md) for the GitHub App.

## Run it

Prerequisites: Node.js + npm, Bun (for `npm test`), and — only for the
Rust/Go checks — Cargo and Go.

```bash
npm install
npm run dev              # Vite dev server
npm test                 # 496 tests across 85 files (Bun test, verified 2026-12-26)
npx tsc --noEmit         # typecheck
npm run verify:stack     # exact 100% allocation + every layer wired
npm run verify:rust      # build + test the Rust engines (30%)
npm run verify:go        # build + test the Go backend (20%)
npm run verify:all       # stack + rust + go + tests + typecheck
npm run ship             # build -> Cloudflare deploy -> live verification
```

No AI key is required for the core analysis value. Chat/code intelligence
uses a user BYOK key, an operator platform key, or — with no key — the
sandbox's OpenCode free models via `/free-gen`. CI builds and tests the
Rust and Go layers on every push; see [AUTOMATION.md](AUTOMATION.md).

## Engine benchmark — measured, not claimed

[BENCHMARK.md](BENCHMARK.md) is generated by `npm run benchmark:engines`.
It runs the compiled Rust engine and an equivalent TypeScript harness over
this repository, checks that their blast-radius outputs are identical, and
publishes outputs and timings side by side. Re-run the command to reproduce
it with current numbers instead of trusting the committed snapshot.

## Supabase migrations

Apply in order from `supabase/migrations/`. Recent additions include:

- `20261202000000_neural_consequence_memory.sql` — consequence lesson store
- `20261203000000_industry_memory.sql`
- `20261213000000_user_agent_connections.sql` — encrypted per-user agent credentials
- `20261214000000_opencode_agent_connections.sql`,
  `20261214000000_team_org_units.sql`
- `20261215000000_gemini_qwen_agent_connections.sql`
- `20261216000000_agent_connections_all_agents.sql`
- `20261217000000_terms_acceptances.sql`
- `20261218000000_github_app_installations.sql`
- `20261219000000_consequence_memories.sql`,
  `20261219010000_history_backfill_tables.sql`

The consequence layer works **before** its migration is applied: lessons are
derived from the raw review/outcome stream, and the migration only makes
that memory durable and queryable.

## Honest limitations

- Napier does **not** claim to run your tests or deploy your code. Sandbox
  gates run the configured gate commands in a disposable clone for proof,
  but your CI remains authoritative for merging and shipping.
- Buildspace agent runs need a reachable sandbox host and **your own**
  provider subscription/API key (except OpenCode Free models). Napier is the
  workspace, memory and guard layer on top of the agent — it does not
  replace Claude/Codex/Gemini/etc. accounts.
- ClickHouse, Qdrant, Redis and the Go backend are env-gated adapters:
  when their env vars are absent Napier falls back explicitly and reports
  it at `/api/company/infrastructure` — it never pretends they ran.
- The membership checkout in this deployment is simulated in-browser; no
  real card is charged and no payment data is stored.

## More docs

- [TECH-STACK.md](TECH-STACK.md) — technology contract and deployment topology
- [AUTOMATION.md](AUTOMATION.md) — CI automation
- [BENCHMARK.md](BENCHMARK.md) — generated Rust vs TypeScript benchmark
- [LAUNCH.md](LAUNCH.md) — launch runbook and optional service config
- [GITHUB-APP-SETUP.md](GITHUB-APP-SETUP.md) — GitHub App setup
- [gate/README.md](gate/README.md) — `napier gate` CI/pre-push enforcement
- [napier-worker/README.md](napier-worker/README.md) — Rust engines and sandbox server
