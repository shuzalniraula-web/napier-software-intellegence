# Nykst

**The operating system for your company's software.**

Nykst builds one living model of everything your teams build — dependencies, architecture, legacy code, decisions, incidents, owners, signals and changes — so you can know the consequences before you change anything.

It is programmable workflow infrastructure for engineering teams and companies: it senses, remembers, reasons, predicts, acts, learns and governs in one loop.

[Live product →](https://nykst-software-intellegence.shuzalniraula.workers.dev/)

## What it does

- Connects GitHub, Gmail, Jira and coding agents into one company graph
- Reads real code with compiler-level analysis: code, architecture, impact, history and memory
- Answers `why is this code like this?` with citations from commits, PRs, decisions and signals in under two minutes
- Runs unlimited named Co Work agents with role lenses, Economy batching and a keyless offline mode
- Reviews changes before deployment, blocks unsafe ones, and produces guarded drafts, PR comments and Slack posts
- Learns from real outcomes and retunes its own risk guard automatically
- Records every guarded decision in a hash-linked, append-only ledger
- Inherits one risk budget across all workspaces in a company graph
- Measures efficiency, economy and value from real events (`GET /api/company/evaluation`)
- Produces a one-page, evidence-only company EEV report at `/company/report`
- Enforces the safety guard server-side before any PR can be created

Note: Nykst does **not** claim to run tests or deploy. CI is authoritative.

## Current architecture

This is a hybrid system. Earlier commits in this repository were TypeScript-only; the current `main` branch is the architecture below.

| Layer | Technology | Role |
|---|---|---|
| Product shell | TypeScript, React 19, TanStack Start/Router/Query, Tailwind, Radix | UI, APIs, OAuth, SSE, MCP, policy and orchestration |
| Compute core | **Rust → WASM** (`rust-engine/`) | Fast dependency/impact traversal; TypeScript engine is the automatic fallback |
| Learning layer | **Python** (`python/`) | Offline risk-model training and DuckDB analytics; never in the request path |
| Primary data | Supabase Postgres | Signals, graph snapshots, ledger, policies, drafts, tokens, pgvector memory |
| Deployment | Cloudflare Workers via Nitro | `npm run ship` builds, deploys and verifies live |

### Optional scale services (all adapter-based, all with fallbacks)

| Service | Env | Fallback |
|---|---|---|
| Qdrant / Milvus | `QDRANT_URL` | Supabase pgvector |
| ClickHouse | `CLICKHOUSE_URL` | Supabase event counts |
| Durable Go worker | `NYKST_DURABLE_WORKER=1` + `go-worker/` | In-Worker learning |
| DuckDB | `python -m pip install -r python/requirements.txt` | Pure-Python trainer |

No AI key is required for the core value. BYOK providers, local runtimes and a platform fallback add model-written prose and generated previews.

## Run it

```bash
npm install
npm run dev
npm test                 # Bun tests
python -m unittest discover -s python/tests
npm run build:engine     # Rust → public/engine.wasm (optional)
npm run ship             # build → Cloudflare deploy → live verification
```

## Supabase migrations

Apply in order from `supabase/migrations/`. The latest additions are:

- `20261128000000_workspace_policies.sql`
- `20261128010000_decision_ledger.sql`
- `20261128020000_company_graph.sql`
- `20261128030000_workspace_memory_vectors.sql`
- `20261128040000_worker_jobs.sql`

`LAUNCH.md` has the full runbook and optional service configuration.
