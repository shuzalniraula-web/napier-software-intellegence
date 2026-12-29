# Napier observability — OpenTelemetry → ClickHouse live graph

Real-time ingestion of OpenTelemetry spans into ClickHouse, projected into a
live service-dependency graph that feeds Napier's **Scorecard** and **Issues**
(single-repo Graph views and the team workspace Report/Issues), alongside the
static code analysis. No MockData: every number comes from persisted spans;
when ClickHouse is not configured the UI says so and static evidence remains.

## File tree

```
observability/
  schema.sql                        canonical ClickHouse DDL (otel_traces,
                                    service_dependency_edges, service_edges_mv)
  docker-compose.yml                clickhouse + gateway (+ collector/beyla profiles)
  examples/sample-traces.json       copy-paste OTLP batch (checkout→billing→payments)
  collector/
    otel-collector-config.yaml      customer collector (4317/4318, batch, tenant header)
    beyla-config.yaml               optional eBPF auto-instrumentation
  gateway/                          stateless OTLP ingestion service (TypeScript/Node)
    Dockerfile
    proto/                          minimal wire-compatible OTel trace protos
    src/config.ts                   env config + tenant key parsing (fail-closed)
    src/auth.ts                     X-API-Key / Bearer → tenant_id
    src/otlp.ts                     OTLP JSON + protobuf normalization → rows
    src/batcher.ts                  500ms / 1000-span in-memory batching, graceful flush
    src/clickhouse.ts               JSONEachRow bulk async insert client
    src/server.ts                   HTTP /v1/traces (JSON + protobuf) + /health
    src/grpc.ts                     gRPC TraceService.Export on 4317
    src/proto.ts                    proto loading (grpc + protobufjs)
    src/index.ts                    wiring + SIGTERM/SIGINT graceful shutdown
    tests/gateway.test.ts
clickhouse/schema.sql               main-stack schema (OTel DDL kept in sync)
src/lib/observability.ts            telemetry types + issue derivation (pure)
src/lib/observability.server.ts     ClickHouse queries (services, edges, fallback join)
src/routes/api.observability.live.ts  GET /api/observability/live
src/components/observability/TelemetryPanel.tsx
                                    Scorecard / team Report / team Issues sections
```

## 5-line quickstart

```bash
docker compose -f observability/docker-compose.yml up -d --build
curl -s -X POST localhost:4318/v1/traces -H "x-api-key: demo-key" \
  -H "content-type: application/json" -d @observability/examples/sample-traces.json
curl -s "localhost:8123/?query=SELECT SourceService,TargetService,sumMerge(request_count) FROM napier.service_dependency_edges GROUP BY 1,2 FORMAT JSON"
```

Expected: `checkout-api → payments` (and `payments` spans) become visible in
Napier's Scorecard/Issues as live telemetry once the Napier Worker points at
this ClickHouse via `CLICKHOUSE_URL` (locally: run the same API route in dev;
production needs a reachable ClickHouse endpoint + `CLICKHOUSE_DB=napier`).

## Zero-hosting deployment (recommended, $0)

No server, no PC, no card: the Napier Worker itself is the ingestion
endpoint and Supabase Postgres is the store.

1. Apply `supabase/migrations/20261229140000_otel_traces.sql`
   (Supabase SQL editor paste, or `supabase db push`) — creates
   `otel_traces` + `otel_service_stats`/`otel_service_edges` functions.
2. Set Worker secrets: `OTEL_API_KEYS="your-key:your-tenant"` (and keep
   `CLICKHOUSE_URL` unset for the Supabase path).
3. Point collectors/SDKs at
   `https://napier-software-intelligence.shuzalniraula.workers.dev/v1/traces`
   with header `x-api-key: your-key` (the collector config above does this
   via `OTEL_GATEWAY_URL` + `OTEL_API_KEY`).
4. The cron watchdog deletes spans older than 30 days, so the free-tier
   database stays bounded.

When `CLICKHOUSE_URL` is set on the Worker, queries use ClickHouse
instead (the compose stack below) — same API, same panels.

## Design notes

- **Schema:** `otel_traces` is `ReplacingMergeTree(Timestamp)` partitioned by
  day with a 30-day TTL, ordered by (tenant, service, trace, span) so re-sent
  spans deduplicate; bloom indexes serve trace joins. `service_edges_mv`
  projects parent→child pairs into the `AggregatingMergeTree`
  `service_dependency_edges`. The MV only sees pairs inside one insert block —
  out-of-order spans are covered by the API's bounded query-time span join
  (see `edgesSource` in the API response) and the backfill note in `schema.sql`.
- **Gateway:** stateless; per-tenant API keys map to `tenant_id`; spans are
  batched in memory (500ms / 1000 spans) and bulk-inserted; overload refuses
  with 503 instead of growing memory; SIGTERM flushes in-flight batches.
  Set `OTEL_API_KEYS="key:tenant,…"` (or `OTEL_API_KEY` + `OTEL_TENANT_ID`);
  `OTEL_ALLOW_UNAUTHENTICATED=1` exists for local loops only.
- **Zero-code option:** run the collector (or Beyla eBPF, `ebpf` compose
  profile) next to your services; apps only need standard OTLP exporter env
  vars pointing at localhost:4318. Stamp `napier.repository` on resources to
  scope single-repo views.
- **Napier side:** `/api/observability/live` aggregates error rates, p95
  latency and edges; `deriveTelemetryIssues` turns sustained error/latency
  signals into issues that rank beside static problems in Graph Issues, the
  single-repo Scorecard, the team Report, and the team Issues view. Nothing
  is shown unless spans actually arrived.

## Configuration

| Env | Where | Purpose |
| --- | --- | --- |
| `CLICKHOUSE_URL` | gateway + Napier Worker | ClickHouse HTTP endpoint |
| `CLICKHOUSE_DB` | both | database (default `napier`) |
| `CLICKHOUSE_USER` / `CLICKHOUSE_PASSWORD` | both | credentials |
| `CLICKHOUSE_TENANT_ID` | Napier Worker | tenant whose telemetry the UI shows (gateway keys decide writer tenants) |
| `OTEL_API_KEYS` | gateway | `key:tenantId,…` writer credentials |
| `OTEL_BATCH_MAX_SIZE` / `OTEL_FLUSH_MS` | gateway | batching (default 1000 / 500ms) |
| `OTEL_GATEWAY_URL` / `OTEL_API_KEY` | collector | export target + tenant key |
