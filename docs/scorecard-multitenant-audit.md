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

## Remaining external blockers

- **GitHub App credentials** (`GITHUB_APP_ID`/`GITHUB_APP_PRIVATE_KEY`) must be
  set on the deployment for the PR gate + webhook outcome capture to fire.
- **Historical CI before webhook install** cannot be reconstructed from the
  snapshot (history stores commits/PRs, not check conclusions) — backfill
  honestly reports only stored outcomes.
- ClickHouse `guard_verdicts` has no `tenant_id` yet (unused by Scorecard;
  add before any CH-backed rollup).
