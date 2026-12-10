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
ORDER BY (verdict, event_time, repository)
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
