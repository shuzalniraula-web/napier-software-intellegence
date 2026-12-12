# napier-issues — Rust issue-intelligence worker (Option 2)

A standalone Rust Cloudflare Worker that classifies repository issues for
the graph workspace **Issue panel only**. The main Napier worker is
untouched by this deployment.

## Crates

| Crate | Role |
|---|---|
| `crates/napier-core` | Typed domain schemas (`IntelligenceIssue`, `BlastRadiusReport`, `SilentDriftReport`, `ResolutionOutcome`, …), shared petgraph graph construction (Tarjan SCCs, fan-out). |
| `crates/napier-blast` | Blast-risk engine: petgraph `Bfs` over the reversed import graph, per-hop distances, deterministic confidence, one grouped issue per `(origin file, symbol)`. Native `--features tree-sitter`: AST symbol extraction (Rust + TypeScript grammars) and before/after symbol diffs. |
| `crates/napier-drift` | Silent-drift engine: Tarjan SCC cycle delta vs baseline, layer-boundary rules (upward / skipped-layer), fan-out regression vs baseline. Native `--features tree-sitter`: call-in-loop (N+1) and unbounded-loop source scan over Rust/TS ASTs. |
| `crates/napier-orchestrator` | Resolution routing: ambiguity gate (schema migrations, conflicting contracts) blocks immediately with structured human options; `Ready` requires a non-empty diff **and** all four verification gates. Native `--features sandbox`: runs the gates in an isolated `git worktree` via tokio and always cleans up. |
| `worker/` | The wasm32 worker (`worker-build` + wrangler). `POST /classify` runs the pure pipeline; `GET /health` reports real capabilities. |

## API

- `GET /health` — `{ ok, service, engines, treeSitterSourceScan, sandboxExecution }`
- `POST /classify` — a `napier_core::ClassifyRequest` (files, import edges,
  changed symbols, ordered layers, optional baselines/sources/open issues/
  candidate patches) → issues partitioned into `open`, `blastRisk`,
  `silentDrift`, `ready`, `blocked`, plus `engine` counts and honest
  `limitations`.

## Honest platform limits (wasm worker build)

- **No tree-sitter source scan in the deployed worker.** The C grammars do
  not build into the wasm32 worker bundle used here; the scan runs in the
  native crates (`--features tree-sitter`, covered by tests and CI). When
  sources are supplied to a build without the scan, the limitation is
  reported in the response — nothing is silently skipped.
- **No sandbox execution in the worker.** Workers have no filesystem, git,
  or processes. `Ready` therefore requires the caller to supply a verified
  diff and a complete four-gate proof; everything else routes to `Blocked`
  naming the missing gates. The native sandbox feature runs the gates for
  real in a disposable worktree.

## Build & test (native)

```sh
cargo test --workspace
cargo test -p napier-blast -p napier-drift --features tree-sitter
cargo test -p napier-orchestrator --features sandbox
cargo test -p napier-issues-worker --features tree-sitter
```

## Deploy

```sh
cd worker
worker-build --release   # or: npx wrangler deploy --config ./wrangler.toml (runs the build)
npx wrangler deploy --config ./wrangler.toml
```

Live at `https://napier-issues.shuzalniraula.workers.dev`. The frontend
calls it from the Issue panel (`src/lib/issue-intelligence.ts`); override
with `VITE_NAPIER_ISSUES_WORKER_URL` at build time.

## Native server (Fly.io) — tree-sitter scan + sandbox gates

`server/` is the same pipeline as a native binary with both features on:
`POST /classify` (source scan included) and `POST /gates/run` (clone →
apply patch → commit → run gate commands in a disposable git worktree →
proof, optionally folded with a post-patch classification). `/gates/run`
fails closed without `SANDBOX_SHARED_SECRET`.

Deploy (one time, from this directory):

```sh
# install flyctl once (Windows): winget install FlyLabs.flyctl  — or see fly.io/docs
fly auth login
fly apps create napier-software-intellegence -r sin   # skip if the app already exists (toml app must match)
fly secrets set SANDBOX_SHARED_SECRET=$(openssl rand -hex 32)
fly secrets set GITHUB_TOKEN=<read-only fine-grained PAT: Contents read>
# Optional, only for the Buildspace coding-agent runner (your keys, your billing):
fly secrets set ANTHROPIC_API_KEY=<key>     # enables the Claude Code agent
fly secrets set OPENAI_API_KEY=<key>        # enables the Codex agent (and OpenCode with an OpenAI model)
fly deploy                                  # uses fly.toml + Dockerfile here
```

Then point the main Napier worker at it (browser never holds the key;
`src/routes/api.issues.gates.ts` proxies with these secrets):

```sh
# from the repository root
wrangler secret put NAPIER_SANDBOX_URL     # value: https://napier-software-intellegence.fly.dev
wrangler secret put NAPIER_SANDBOX_KEY     # same value as SANDBOX_SHARED_SECRET above
```

And point the panel's classify at the native server (enables the
tree-sitter source scan for seed files fetched via `/api/issues/sources`):
set the build-time default in `src/lib/issue-intelligence.ts`
(`ISSUES_WORKER_URL` fallback) to the Fly URL, rebuild, redeploy main.

Gate commands auto-detect from cloned manifests (`package.json` scripts
`typecheck`/`build` + `test`, `cargo check/test`, `go vet/test`); callers
may override with explicit `gateCommands`/`setupCommands`. The Docker
image includes git + Node.js; Go/Cargo toolchains are not included, so
their gate commands record a failed gate with the spawn error as evidence
instead of pretending to pass.
