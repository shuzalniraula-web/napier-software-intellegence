-- Optional ClickHouse sink for high-volume Nykst analytics.
-- Configure CLICKHOUSE_URL (+ optional user/password) to activate.
create table if not exists nykst_events
(
    event_date Date default today(),
    created_at DateTime default now(),
    owner_github_user_id String,
    workspace_id String,
    event String,
    repository String,
    path String,
    verdict String,
    score UInt16,
    broke UInt8 default 0,
    provider String,
    tokens UInt32 default 0
)
engine = MergeTree
partition by toYYYYMM(event_date)
order by (owner_github_user_id, event_date, event);
