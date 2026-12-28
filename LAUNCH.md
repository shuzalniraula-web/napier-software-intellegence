# Nykst launch runbook

## One deploy path

```bash
npm run ship     # build → wrangler deploy → verify live matches local
npm run verify:live
```

`verify:live` fails if the live bundle hash differs from `.output/public` or if a
feature string is missing. If a second deployment process overwrites the Worker,
run `npm run ship` again and re-verify. **Never judge live state by deploy output alone.**

### Git checks and deploy ownership

**Vercel is not used and has been disconnected.** It must not post any commit checks. If a red Vercel check ever reappears, remove the project/integration again in the Vercel dashboard.

**GitHub App URLs must both point at Cloudflare.** In the GitHub App settings:

- Homepage URL: `https://napier-software-intelligence.shuzalniraula.workers.dev`
- Authorization callback URL: `https://napier-software-intelligence.shuzalniraula.workers.dev/api/integrations/github/callback`

A stale Vercel homepage URL breaks Connect GitHub even when the callback URL is correct.

**Cloudflare Workers Builds is kept.** To make sure its auto-deploy produces the same bundle as local development, configure it with:

- Build command: `npm run build`
- Root directory: repository root
- Wrangler config: `wrangler.jsonc` (Nitro writes `.output/server/wrangler.json`)

After any automatic build, run `npm run verify:live`. If the live entry hash differs from `.output/public`, run `npm run ship` to restore the verified build, then re-check the Workers Builds settings. **Never judge live state by a green check alone.**

## Supabase migrations (SQL editor, in order)

1. `20261118090000_team_workspaces.sql` and the related team migration series (already live).
2. `20261125110000_team_workspace_repository_limit_1000.sql` — 1000 repos per workspace.
3. `20261125120000_google_gmail_support.sql` — Gmail connector + workspace Gmail RPC.
4. `20261126120000_company_shared_repository.sql` — explicit repo collaborators (optional; app falls back to membership).
5. `20261126130000_activation_events.sql` — activation funnel table (required for admin metrics).
6. `20261127100000_workspace_signals.sql` — unified workspace signal bus + one-request feed (Phase 1).
7. `20261128000000_workspace_policies.sql` — company risk budget inherited per workspace.
8. `20261128010000_decision_ledger.sql` — append-only, hash-linked decision ledger.
9. `20261128020000_company_graph.sql` — company-level policy storage.
10. `20261128030000_workspace_memory_vectors.sql` — pgvector semantic company memory (optional; keyword fallback works without it).
11. `20261128040000_worker_jobs.sql` — durable queue for the optional Go learning worker.
12. `20261129000000_slo_metering.sql` — SLO observations and metering events (service-role only).
13. `20261201000000_finer_permissions_audit.sql` — per-user scoped grants and audit retention settings.
14. `20261202000000_neural_consequence_memory.sql` — durable consequence-lesson store + `workspace_id` on activation events.

Finer permissions default to role rules until the migration is applied. A deny always wins; explicit allows override role defaults. The decision ledger remains hash-linked and append-only except for explicit retention pruning. Export it as JSONL or CSV from the Operating Policy tab; exports carry a signed HMAC header and chain status.

The neural consequence layer works **before** migration 14 is applied: lessons are derived live from the review/outcome stream, and the migration only makes that memory durable and queryable. Apply it to make consequence memory survive restarts and scale.

## Optional scale services (all have fallbacks)

| Service | Configure | Fallback |
|---|---|---|
| Qdrant / Milvus | `QDRANT_URL`, optional `QDRANT_API_KEY` | Supabase pgvector |
| ClickHouse | `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` + `clickhouse/schema.sql` | Supabase event counts |
| Redis (Upstash REST) | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | no cache — PostgreSQL computes directly; status stays visible |
| Go learning worker | `NYKST_DURABLE_WORKER=1`, run `go-backend/` with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NYKST_URL`, `NYKST_INTERNAL_SECRET` | In-Worker fire-and-forget retune |
| Python ML evaluation | `python-ml/requirements.txt`, `python evaluate_fixes.py` | CI-only batch evaluation |

SLO observations and metering are written through `POST /api/internal/observe` (internal secret header). `/company/report` shows p95, availability, error budget, metered totals, infrastructure readiness and allocation. Billing is allocation only — Nykst does not charge or collect payments. Internal endpoints reject unauthenticated requests with `401`.

Webhook learning always retunes locally; `NYKST_DURABLE_WORKER=1` additionally enqueues jobs for the Go worker. A missing worker or queue table cannot stall learning.

Coding agents using the MCP endpoint have eleven tools, including `nykst_propose_change` (writes a guarded Virtual Coding draft from the agent's before/after file contents) and `nykst_share_finding` (adds the agent's risk/decision to company memory so Co Work sees it). The generated agent rules in `/mcp` instruct Claude Code, OpenCode, Cursor, Codex and others to use them.

## Rust / Python engines (optional, safe by default)

```bash
npm run build:engine   # compiles rust-engine → public/engine.wasm (needs Rust + wasm32 target)
npm run benchmark:engine # measures Rust/WASM vs TypeScript on a 5k-node graph
python -m unittest discover -s python/tests
python python/train.py records.json model.json   # offline risk model from exported ledger records
```

If WASM is missing, `src/lib/rust-engine.ts` falls back to the TypeScript engine automatically. Python never runs in the request path; it exports a model the app can consume later.

Signals sync: `POST /api/team/workspaces/:id/signals/sync` imports a bounded batch of Gmail + Jira signals; GitHub webhooks fan out automatically. Signals appear as "Live signals" nodes in the company graph and attached to their repository nodes.

## Cloudflare secrets

Set in dashboard → Workers → Settings → Variables and secrets:
`SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_CLIENT_SECRET`, `NYKST_BYOK_SECRET`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NYKST_ADMIN_GITHUB_ID`.
Check with `npx wrangler secret list` (names only).

## Google OAuth

Authorized redirect URIs in Google Cloud Console:
- `https://napier-software-intelligence.shuzalniraula.workers.dev/api/integrations/google/callback`
- `https://napier-software-intelligence.shuzalniraula.workers.dev/api/integrations/gmail/callback`

## Activation dashboard

`/admin/activation` — only the GitHub account whose numeric id equals
`NYKST_ADMIN_GITHUB_ID` can read `/api/admin/activation`.

Funnel: `app_opened → repo_loaded → workspace_opened → repo_shared →
agent_run_started → agent_report_ready → before_change_opened → risk_caught`.
The key metric is **median time from repo_loaded to risk_caught**.

Events are anonymous session-keyed (`nykst.activation.session` in localStorage);
no repository content or key material is sent.

## Consequence ledger (learning loop)

- Every **Before You Change** review records a `change_reviewed` prediction with verdict,
  score, repo, path and reasons (anonymous session-keyed).
- GitHub webhooks at `/api/webhooks/github` (requires `GITHUB_WEBHOOK_SECRET`) also insert
  `change_outcome` events with the observed signal severity.
- `/api/admin/activation` joins predictions to the first same-repo outcome in 72h and
  reports prediction accuracy on the **Consequence ledger** card in `/admin/activation`.
- Contract nodes (exports, services, data, env vars) are extracted from the saved analysis
  and cross-repo consumers are reported inside the change review.

## Design-partner first run

1. Connect GitHub on `/` and map one repository (browser does the parsing).
2. Open `/graph`, drill into a node, open **Before You Act**.
3. Run Co Work; write code in Virtual Coding and open **Before You Change**.
4. Create a workspace on `/team`, invite 5–10 people, share the same repo.
5. Confirm **Company Shared** mode appears with the collaborator roster.
