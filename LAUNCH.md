# Nykst launch runbook

## One deploy path

```bash
npm run ship     # build → wrangler deploy → verify live matches local
npm run verify:live
```

`verify:live` fails if the live bundle hash differs from `.output/public` or if a
feature string is missing. If a second deployment process overwrites the Worker,
run `npm run ship` again and re-verify. **Never judge live state by deploy output alone.**

### Disable automatic deploys

Two external GitHub checks must be disabled, otherwise they overwrite the live Worker or show misleading failures:

1. **Cloudflare Workers Builds** — this auto-deploys on every push and has overwritten the live Worker with a different bundle. In Cloudflare dashboard: **Workers & Pages → nykst-software-intellegence → Settings → Builds → Disconnect Git repository / Disable Builds**. The only deploy path should be `npm run ship`.
2. **Vercel** — leftover from an earlier setup. Its deployment check fails on every commit but is not part of Nykst's deploy path. In Vercel dashboard: **Settings → Git → Disconnect** (or delete the project). Alternatively, suspend the Vercel GitHub App on the repository.

If either check remains, GitHub commits will show a red X and the live site can drift from the verified local build.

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

## Optional scale services (all have fallbacks)

| Service | Configure | Fallback |
|---|---|---|
| Qdrant / Milvus | `QDRANT_URL`, optional `QDRANT_API_KEY` | Supabase pgvector |
| ClickHouse | `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` + `infra/clickhouse/schema.sql` | Supabase event counts |
| Go learning worker | `NYKST_DURABLE_WORKER=1`, run `go-worker/` with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NYKST_URL`, `NYKST_INTERNAL_SECRET` | In-Worker fire-and-forget retune |
| DuckDB | `python -m pip install -r python/requirements.txt` | pure-Python risk model |

## Rust / Python engines (optional, safe by default)

```bash
npm run build:engine   # compiles rust-engine → public/engine.wasm (needs Rust + wasm32 target)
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
- `https://nykst-software-intellegence.shuzalniraula.workers.dev/api/integrations/google/callback`
- `https://nykst-software-intellegence.shuzalniraula.workers.dev/api/integrations/gmail/callback`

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
