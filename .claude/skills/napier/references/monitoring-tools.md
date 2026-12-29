# Monitoring tools — detail

## `get_monitoring_status`

Args: `{ repository?: "owner/repo" }` (defaults to the caller's latest
analyzed repository). Returns the persisted snapshot:

- `generatedAt` — when this answer was built. Always quote it; the data is
  only as fresh as the rows below.
- `github.lastEventAt` — newest stored webhook event time, or `null`.
- `github.lastSyncAt`, `github.latestCommitSha/Message/Date` — fallback
  API-sync state (runs when webhooks are silent).
- `github.events[]` — newest first: `eventType`, `occurredAt`, `severity`
  (`info` | `error`), `title`, `summary`, `ref` (commit/PR ref when known).
- `liveHealth.targets[]` — one entry per probed URL: `url`, `repository`,
  `ok`, `status` (HTTP code or `null` on connection failure), `latencyMs`,
  `error`, `checkedAt`, `openIncidentSince`, `lastRecoveryAt`.
- `liveHealth.openIncidents[]` — `url`, `since` (exact streak start),
  `lastError`, `lastStatus`.

Absence is information: no target row = never probed; `null` timestamps =
no event/probe has ever been stored. Say that instead of guessing.

## `list_incidents`

Args: `{ repository?, limit? }` (limit clamped 1–50, default 20). Returns
`openIncidents`, `failingTargets` (targets whose newest probe failed),
`recentErrorEvents` (error-severity GitHub events), `totalTargets`, and
`generatedAt`. An incident opens at the first failure of the current streak
and closes at the first success after it; both come from probe timestamps,
never from a human closing a ticket.

## `trigger_health_check`

Args: `{ repository, url }`, both required. Runs a real GET probe (10s
timeout, body capped) on an already-registered target and persists the
result as a watchdog probe row, so the snapshot and incidents update
truthfully. Unregistered URLs are refused with the registration instruction
— register via `POST /api/monitoring/live { repository, url }` first.
The watchdog de-duplicates probes inside the same minute bucket, so a
second probe in that minute returns a fresh measurement that may not
create a second stored row.

## CLI equivalents

- `napier monitoring --repo owner/repo --json` → `GET /api/monitoring/live`
- `napier incidents [--repo owner/repo] --json` → `GET /api/monitoring/incidents`
- `napier check <url> --repo owner/repo --json` → `POST /api/monitoring/check`
- `napier health --json` → `GET /api/health`

All four print pure JSON with `--json` and nothing else on stdout, so
`napier monitoring --repo o/r --json | jq .liveHealth.openIncidents` works
inside sandboxes and CI.
