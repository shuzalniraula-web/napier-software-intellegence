-- ClickHouse schema (10% of stack) — Runtime telemetry and historical analytics
-- Append-only, columnar storage for observability and break-rate analytics.

CREATE TABLE IF NOT EXISTS ingestion_events (
    event_time DateTime64(3) DEFAULT now64(),
    event_type LowCardinality(String),          -- repo_mapped, analysis_completed, heal_run, guard_check
    workspace_id String,
    repository String,
    duration_ms Int64,
    files_analyzed Int64,
    findings_count Int64,
    fixes_applied Int64,
    status LowCardinality(String),              -- success, failed, partial
    user_id String
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(event_time)
ORDER BY (event_type, event_time, workspace_id)
TTL toDateTime(event_time) + toIntervalDay(90);

CREATE TABLE IF NOT EXISTS guard_verdicts (
    event_time DateTime64(3) DEFAULT now64(),
    tenant_id LowCardinality(String) DEFAULT '',  -- additive: per-tenant scoping for future CH-backed rollups
    workspace_id String,
    repository String,
    file_path String,
    verdict LowCardinality(String),             -- allow, warn, block
    blast_level LowCardinality(String),         -- low, moderate, high, critical
    runtime_dependents Int32,
    ci_passed Bool,
    pr_number UInt32,
    actor String
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(event_time)
ORDER BY (tenant_id, verdict, event_time, repository)
TTL toDateTime(event_time) + toIntervalDay(90);

CREATE TABLE IF NOT EXISTS heal_outcomes (
    event_time DateTime64(3) DEFAULT now64(),
    workspace_id String,
    repository String,
    file_path String,
    rule_id String,
    fix_source LowCardinality(String),          -- deterministic, memory, llm
    fix_applied Bool,
    ci_passed Bool,
    pr_number UInt32,
    actor String
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(event_time)
ORDER BY (fix_source, event_time, repository)
TTL toDateTime(event_time) + toIntervalDay(90);

CREATE TABLE IF NOT EXISTS mcp_tool_calls (
    event_time DateTime64(3) DEFAULT now64(),
    tool_name LowCardinality(String),           -- find_usages, get_impact, get_blast_radius, etc.
    workspace_id String,
    duration_ms Int64,
    status LowCardinality(String),              -- success, error, timeout
    agent_id String,
    error_message String
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(event_time)
ORDER BY (tool_name, event_time, status)
TTL toDateTime(event_time) + toIntervalDay(90);

-- Materialized view for break-rate trend (guard effectiveness)
CREATE MATERIALIZED VIEW IF NOT EXISTS guard_break_rate_mv
ENGINE = AggregateFunctionMergeTree()
PARTITION BY toYYYYMM(event_time)
ORDER BY (repository, event_time)
POPULATE
AS SELECT
    repository,
    toStartOfHour(event_time) AS hour,
    count() AS total_checks,
    countIf(verdict = 'block') AS blocked,
    countIf(ci_passed = 0) AS ci_failures,
    avg(runtime_dependents) AS avg_dependents
FROM guard_verdicts
GROUP BY repository, hour;

-- ===== OpenTelemetry pipeline (canonical: observability/schema.sql) =====

-- Napier observability: OpenTelemetry traces + live service-dependency edges.
-- Canonical schema for the OTel pipeline. The same DDL is appended to
-- clickhouse/schema.sql for the main docker-compose stack (keep in sync;
-- tests/observability.test.ts guards that both define these objects).
--
-- Apply to a ClickHouse server with:
--   clickhouse-client --multiquery < observability/schema.sql
-- or let docker-compose mount it into /docker-entrypoint-initdb.d/.
--
-- Design:
--  * otel_traces — raw spans, append-only ingestion from the OTLP gateway.
--    ReplacingMergeTree deduplicates re-sent spans on (TenantId, ServiceName,
--    TraceId, SpanId) keeping the newest Timestamp version. Daily partitions
--    + 30-day TTL keep storage bounded; bloom indexes serve trace lookups.
--  * service_dependency_edges — AggregatingMergeTree fed by the
--    service_edges_mv materialized view: parent→child span pairs projected
--    to (source, target, protocol, endpoint) with request/error counts and
--    last-seen. Known MV limit: pairs split across insert blocks (parent
--    and child arriving in different batches) are missed by the MV; the
--    Napier API falls back to a bounded query-time span join when the MV
--    table is empty, and the backfill INSERT below can rebuild any window.

CREATE DATABASE IF NOT EXISTS napier;

CREATE TABLE IF NOT EXISTS napier.otel_traces
(
    TenantId             LowCardinality(String) DEFAULT 'default',
    Timestamp            DateTime64(9) CODEC(Delta(8), ZSTD(1)),
    TraceId              FixedString(32),
    SpanId               FixedString(16),
    ParentSpanId         FixedString(16) DEFAULT '',
    TraceFlags           UInt8 DEFAULT 0,
    ServiceName          LowCardinality(String),
    SpanName             String,
    SpanKind             LowCardinality(String) DEFAULT 'INTERNAL',  -- SERVER|CLIENT|PRODUCER|CONSUMER|INTERNAL
    DurationMs           Float64,
    StatusCode           Int8 DEFAULT 0,                              -- OTel: 0 unset, 1 ok, 2 error
    StatusMessage        String DEFAULT '',
    HttpMethod           LowCardinality(String) DEFAULT '',
    HttpRoute            String DEFAULT '',
    HttpStatusCode       Int16 DEFAULT 0,
    RpcSystem            LowCardinality(String) DEFAULT '',
    RpcService           String DEFAULT '',
    RpcMethod            String DEFAULT '',
    MessagingSystem      LowCardinality(String) DEFAULT '',
    MessagingDestination String DEFAULT '',
    PeerServiceName      LowCardinality(String) DEFAULT '',
    ResourceAttributes   Map(LowCardinality(String), String),
    SpanAttributes       Map(LowCardinality(String), String),
    INDEX idx_trace_id   TraceId TYPE bloom_filter GRANULARITY 4,
    INDEX idx_parent_id  ParentSpanId TYPE bloom_filter GRANULARITY 4,
    INDEX idx_service    ServiceName TYPE bloom_filter GRANULARITY 4
)
ENGINE = ReplacingMergeTree(Timestamp)
PARTITION BY toYYYYMMDD(Timestamp)
ORDER BY (TenantId, ServiceName, TraceId, SpanId)
TTL Timestamp + INTERVAL 30 DAY
SETTINGS index_granularity = 8192;

CREATE TABLE IF NOT EXISTS napier.service_dependency_edges
(
    TenantId        LowCardinality(String) DEFAULT 'default',
    SourceService   LowCardinality(String),
    TargetService   LowCardinality(String),
    Protocol        LowCardinality(String),  -- http | grpc | messaging
    EndpointOrTopic String DEFAULT '',
    Day             Date,
    request_count   AggregateFunction(sum, UInt64),
    error_count     AggregateFunction(sum, UInt64),
    last_seen       AggregateFunction(max, DateTime64(9))
)
ENGINE = AggregatingMergeTree()
PARTITION BY toYYYYMM(Day)
ORDER BY (TenantId, SourceService, TargetService, Protocol, EndpointOrTopic, Day)
TTL Day + INTERVAL 30 DAY;

-- Real-time projection: every inserted child span joins its parent span
-- (same trace) into a dependency edge CLIENT→SERVER / PRODUCER→CONSUMER.
CREATE MATERIALIZED VIEW IF NOT EXISTS napier.service_edges_mv
TO napier.service_dependency_edges
AS SELECT
    child.TenantId AS TenantId,
    parent.ServiceName AS SourceService,
    child.ServiceName AS TargetService,
    multiIf(parent.MessagingDestination != '', 'messaging', parent.RpcService != '', 'grpc', 'http') AS Protocol,
    multiIf(
        parent.MessagingDestination != '', parent.MessagingDestination,
        child.HttpRoute != '', child.HttpRoute,
        child.SpanName
    ) AS EndpointOrTopic,
    toDate(child.Timestamp) AS Day,
    sumState(toUInt64(1)) AS request_count,
    sumState(toUInt64(child.StatusCode = 2 OR parent.StatusCode = 2 OR child.HttpStatusCode >= 500 OR parent.HttpStatusCode >= 500)) AS error_count,
    maxState(child.Timestamp) AS last_seen
FROM napier.otel_traces AS child
INNER JOIN napier.otel_traces AS parent
    ON child.TenantId = parent.TenantId
   AND child.TraceId = parent.TraceId
   AND child.ParentSpanId = parent.SpanId
WHERE child.ServiceName != parent.ServiceName
GROUP BY TenantId, SourceService, TargetService, Protocol, EndpointOrTopic, Day;

-- Backfill for spans the streaming MV missed (out-of-order parent/child):
--   INSERT INTO napier.service_dependency_edges
--   SELECT ... same projection as service_edges_mv ...
--   FROM napier.otel_traces child JOIN ... WHERE child.Timestamp >= now() - INTERVAL 7 DAY
-- (The Napier API runs the equivalent bounded join at query time when the
-- MV table is empty for the window, so the UI never depends on backfills.)
