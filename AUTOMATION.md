# Nykst Stack Automation

The entire polyglot stack is verified **automatically** on every push and pull
request via `.github/workflows/verify-stack.yml`. A failure in any layer blocks
the merge — there is no manual step that can silently skip a layer.

## The non-negotiable allocation

| Technology | Allocation | Responsibility |
|------------|-----------|----------------|
| Rust | 30% | Code intelligence and deterministic analysis |
| Go | 20% | Distributed backend and orchestration |
| TypeScript + React | 12% | Product interface and visualization |
| PostgreSQL | 12% | Authoritative system model and transactions |
| ClickHouse | 10% | Runtime telemetry and historical analytics |
| Qdrant | 6% | Semantic retrieval |
| Python | 4% | ML experimentation and evaluation |
| Redis | 3% | Caching |
| Security, testing and reliability engineering | 3% | System-wide assurance |

Total: exactly **100%**. Enforced by `scripts/verify-stack.mjs`.

## What runs automatically

On every change, CI runs 7 independent jobs — one per allocation group:

1. **Rust 30%** — `cargo fmt --check`, `cargo clippy -D warnings`,
   `cargo build --release`, `cargo test --release`
2. **Go 20%** — `go mod tidy`, `gofmt` check, `go vet`, `go build`, `go test`
3. **TypeScript + React 12%** — `tsc --noEmit`, `bun test`, `vite build`,
   re-check `tsc` after route generation
4. **Data & infra (12%+10%+6%+3%)** — validates every PostgreSQL migration,
   ClickHouse schema, Qdrant collection JSON, and all 6 docker-compose services
5. **Python 4%** — runs `evaluate_fixes.py`
6. **Assurance 3%** — runs `npm run verify:stack` (allocation contract) and
   `npm run gate` (deterministic gate)

## Local commands

```bash
npm run verify:stack   # verify the exact 100% allocation and all layers
npm run verify:rust    # build + test the Rust engine
npm run verify:go      # build + test the Go backend
npm run verify:all     # one command: allocation + Rust + Go + TS tests + tsc
npm test               # TypeScript unit tests
npm run ship           # build + deploy the product + live verification

**Do you need to do anything manually for Go?** No. Go 1.21+ is installed on the
machine, `go.sum` is committed, and CI installs Go itself. Every push runs
`go mod tidy`, `gofmt`, `go vet`, `go build` and `go test` automatically. Locally
you only run `npm run verify:go` if you want an immediate check before pushing.
```

All commands are non-interactive and exit non-zero on failure, so they can be
composed into any external automation.
