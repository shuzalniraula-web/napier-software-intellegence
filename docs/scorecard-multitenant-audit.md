# Scorecard multi-tenancy audit (Phase 1) + Phase 2 notes

Date: 2026-12-29 · Scope: Learning Record + Consequence Summary per (user/org, repo)

## Per-tenant readiness (before Phase 2)

| Store / surface | Tenant key | Repo key | Verdict |
| --- | --- | --- | --- |
| `nykst_activation_events` (Supabase, predictions+outcomes) | `github_user_id`, `workspace_id` (nullable) | `props.repository` (JSONB) | Present but unindexed JSONB access; scoped reads exist per workspace |
| `nykst_consequence_memory` lessons | `workspace_id` | `repository` column | Present |
| `guard_verdicts` / rollups (ClickHouse schema) | `workspace_id` only (no tenant_id) | `repository` | Not used by Scorecard today (Supabase ledger is the source); tenant column recommended before any CH-backed scorecard |
| `otel_traces` / edges (ClickHouse) | `TenantId` | `napier.repository` resource attr (optional) | Present (this session) |
| Phase2 route `/api/team/workspaces/:id/phase2` | workspace membership required | **ignored — workspace-wide counts shown on single-repo Scorecard** | **Fixed Phase 2: `?repo=` strict filtering** |
| Personal (no team workspace) Scorecard | — | — | **Phase2 never loaded → all zeros. Fixed: `/api/scorecard/ledger` per-user path** |

## Findings (root causes of “1000 / 0 / 0 / 0”)

1. **1000-row truncation:** ledger reads used `.limit(5000)`, but PostgREST
   returns at most 1,000 rows per response server-side. “CI outcomes
   recorded = 1000” was the page size, not a count; older predictions were
   cut off entirely. → Paginated `.range()` reads (1,000/page, up to 20 pages).
2. **Caught breaks always 0 for PR-gate predictions:** gate records verdicts
   as `clear|warn|block`; the ledger only counted `risk|breaking` as
   predicted breaks. → `predictedBreakOf()` unifies vocabularies + the
   gate's explicit `predictedBreak` flag.
3. **Exact-ref joins miss squash merges:** outcome ref is the merge commit,
   prediction ref is the head SHA — never equal after squash. → PR-number
   fallback tier (webhook + gate now record `prNumber`), SHA comparison
   normalized to lowercase.
4. **Outcome noise:** every webhook event becomes a `change_outcome` row
   (pushes included); only severity/summary-decidable ones resolve.
   Resolved counting already handles this via `outcomeBreak()`.
5. **Lesson labels at n≥2:** `classify()` labeled paths “stable/protected”
   after just 2 resolved outcomes. → `MIN_RESOLVED_FOR_LABEL = 3`.
6. **Hardcoded repo slugs:** only in self-health (`api.self.*`), demo issue
   page, and docs placeholders — **not** in the Scorecard/ledger path.
   No per-repo hardcoding found in scorecard computation after Phase 2.
7. **Webhook auto-provisioning:** outcomes land for any repo the GitHub App
   observes (repository-keyed), and workspace scoping happens at read time
   via `team_workspace_repositories` links — a newly connected repo starts
   capturing outcomes as soon as the App webhook delivers, no per-repo
   binding step exists or is needed. PR gate fires only when
   `GITHUB_APP_ID` + `GITHUB_APP_PRIVATE_KEY` are configured.
8. **Join-key coverage:** SHA (lowercased) ✓, PR number ✓ (Phase 2),
   path-overlap ✓, 72h window ✓. Check-suite id is not recorded — PR+SHA
   cover the same joins today.

## Phase 2 implemented

- Paginated ledger reads (`fetchAllEventPages`) in workspace + personal paths
- `repoLedgerRollup()` pure per-(tenant, repo) rollup; zero cross-repo rows by construction
- Phase2 route `?repo=` strict filtering (learning + lessons)
- Personal endpoint `GET /api/scorecard/ledger` with repo-access authorization
  (own ingestion OR workspace membership linking the repo)
- `POST /api/scorecard/backfill` — re-joins stored predictions × outcomes with
  normalized keys, persists lessons to the caller's workspace; fabricates nothing
- `GET /api/scorecard/evidence` — causal drill-down pairs for “Tap to understand”
- Scorecard UI: backfill button in the accuracy empty state, evidence list under tapped stats
- PR number recorded on gate predictions and webhook outcomes

## Route & Gap Matrix (Causal Artifact Explorer)

| Surface | Before | After (this change) |
| --- | --- | --- |
| Predictions made | Tap toggled inline explanation only | `/scorecard/predictions?repo=` full page (`api/scorecard/inspect?metric=predictions`) |
| Resolved outcomes | Inline panel, top-10 evidence list | `/scorecard/resolved?repo=` pairs with join method + time delta |
| Caught breaks | Inline panel | `/scorecard/caught-breaks?repo=` true positives with predicted ∩ failed paths |
| CI outcomes recorded | Inline count only | `/scorecard/ci-outcomes?repo=` deduped runs, paginated past 1,000 (cursor) |
| Lessons learned | Inline panel | `/scorecard/lessons?repo=` per-path lessons (resolved ≥ 1) |
| Protected paths | Inline panel | `/scorecard/protected-paths?repo=` baseline vs observed, n, gating |
| Blind spots | Inline panel | `/scorecard/blind-spots?repo=` misses with attribution + fix guidance |
| Stable paths | Inline panel | `/scorecard/stable-paths?repo=` zero-break proof per path |
| Path drill-down | none | `/scorecard/paths/:encodedPath?repo=` lesson + every touching verdict |
| Back to Scorecard | n/a | `/graph?mode=scorecard` deep link (mode param honored on load) |

Gaps accepted honestly: graph slice hash, rule triggers, CI duration/branch
and log excerpts are **not captured** by the ledger today — explorer records
carry them as `null` ("not recorded") instead of invented values. Export is
redacted JSON/CSV of the current page (max 200). Individual artifact pages
remain the existing `/artifact/:id` board; explorer rows expand raw evidence
inline and offer Send-to-Co Work with the artifact payload.

## Ingestion capture + artifact resolution (follow-up)

- Webhook outcomes now persist `branch`, `durationMs` (computed from
  started/completed timestamps when both exist), and `logExcerpt`
  (check-run output, secret-redacted, ≤2,000 chars) via
  `normalizeGithubWebhook`. Verdict rows from the PR gate, MCP blast
  radius, MCP propose-change, and drafts-act now persist
  `graphSliceHash` (sha256 of the changed-files + importers slice pinned
  to the analysis ref; see `src/lib/graph-slice-hash.ts`) and PR-gate
  rows also carry `branch` + `prNumber`.
- **Migration status: none required for the ledger** — `props` is JSONB,
  new fields are additive keys. Historical rows keep absent keys and the
  Explorer renders them as “not recorded” nulls; nothing is backfilled
  with invented values. ClickHouse `guard_verdicts` gained a `tenant_id`
  column for fresh installs only.
- `/artifact/:id` now resolves three families: MCP capability artifacts
  (unchanged, unauthenticated by design), ledger session records, and
  lesson stable ids — the latter two under GitHub sign-in +
  `(tenant, repo)` authorization identical to `/api/scorecard/inspect`,
  with secret-redacted payloads and an Explorer deep link.

## Remaining external blockers

- **GitHub App credentials** (`GITHUB_APP_ID`/`GITHUB_APP_PRIVATE_KEY`) must be
  set on the deployment for the PR gate + webhook outcome capture to fire.
- **Historical CI before webhook install** cannot be reconstructed from the
  snapshot (history stores commits/PRs, not check conclusions) — backfill
  honestly reports only stored outcomes.
- ClickHouse `guard_verdicts` has no `tenant_id` yet (unused by Scorecard;
  add before any CH-backed rollup).
