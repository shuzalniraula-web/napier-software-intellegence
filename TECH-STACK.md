# Nykst Technology Stack — Engineering Allocation

Nykst is engineered as a polyglot, distributed system. Each language and technology
is chosen for a specific responsibility. There is no compromise on the allocation
below — it defines the system boundary and ownership.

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

---

## Rust — 30% — Code intelligence and deterministic analysis

Located in `rust-engine/`. Owns:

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

Located in `go-backend/`. Owns:

- Job queue and worker orchestration (repo ingestion, self-heal, analysis)
- Durable job state machine (pending → running → done → failed)
- GitHub App OAuth flow and installation management
- Webhook ingestion from GitHub
- Rate limiting and backpressure
- MCP server transport (stdio + SSE + streamable HTTP)
- Service discovery and health checks

Communication: gRPC to Rust engine, PostgreSQL for state, Redis for cache, ClickHouse for telemetry.

---

## TypeScript + React — 12% — Product interface and visualization

Located in `src/`. Owns:

- Landing page, workspace dashboard, graph navigator
- Issue detail panels with Impact-style template
- Self-heal UI, floating Nykst widget
- MCP guide and token connect pages
- TanStack Router routes

Communication: REST/gRPC-JSON to Go backend, direct PostgreSQL reads for read-only views.

---

## PostgreSQL — 12% — Authoritative system model and transactions

Located in Supabase (`supabase/migrations/`). Owns:

- Workspaces, members, roles, capabilities
- Repository mappings and ingestion records
- Issue records, fix plans, consequence memory
- Payment submissions and subscription state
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

---

## Qdrant — 6% — Semantic retrieval

Owns:

- Code embedding search ("find retry logic without knowing file names")
- Issue similarity search ("find past incidents like this one")
- Natural language query over the codebase graph

Communication: gRPC from Go backend, Rust engine for embedding generation.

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

---

## Security, testing and reliability engineering — 3% — System-wide assurance

Owns:

- Penetration test cadence and remediation tracking
- Deterministic test suite (every finding must be reproducible)
- CI gate: type-impact check, break-rate comparison, guard verdict verification
- Incident runbook and post-mortem process

---

## Interface contracts

| Boundary | Protocol | Owner |
|----------|----------|-------|
| Frontend → Go backend | REST / gRPC-JSON | TypeScript ↔ Go |
| Go backend → Rust engine | gRPC | Go ↔ Rust |
| Go backend → Qdrant | gRPC | Go ↔ Qdrant |
| Go backend → ClickHouse | HTTP | Go ↔ ClickHouse |
| Go backend → Redis | RESP | Go ↔ Redis |
| MCP client → Go server | stdio / SSE / Streamable HTTP | Any ↔ Go |
| Rust engine → filesystem | direct file read | Rust |

---

## Deployment topology

```
┌─────────────┐      ┌──────────────────┐      ┌─────────────┐
│   React UI  │─────▶│   Go Backend     │─────▶│  Rust Engine│
│  (12%)      │      │   (20%)          │      │   (30%)     │
└─────────────┘      └──────────────────┘      └─────────────┘
         │                   │                   │
         │                   ▼                   │
         │            ┌──────────────────┐      │
         └───────────▶│ PostgreSQL (12%) │      │
                      └──────────────────┘      │
         │                   │                   │
         ▼                   ▼                   ▼
    ┌──────────┐    ┌──────────┐    ┌──────────┐
    │ ClickHouse│    │  Qdrant  │    │  Redis   │
    │  (10%)   │    │   (6%)   │    │  (3%)    │
    └──────────┘    └──────────┘    └──────────┘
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
