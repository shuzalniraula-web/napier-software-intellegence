# Napier GitHub App — one-time setup (your steps, ~15 minutes)

The code is already live and fail-soft: until these steps are done, nothing
changes for users (no install button, PR gate stays inert). After them, any
team can install Napier on their repos in one click and every pull request
gets a Napier blast-radius check before merge.

Everything runs on the main worker — no Fly or local-backend changes needed.

## Step 1 — Create the GitHub App (github.com, logged in as you)

1. Go to **github.com/settings/apps** → **New GitHub App**
2. Fill in:
   - **App name:** `Napier Software Intelligence` (must be globally unique —
     if taken, add a suffix; note the resulting slug, e.g.
     `napier-software-intelligence`, from the app's URL)
   - **Homepage URL:** `https://napier-software-intelligence.shuzalniraula.workers.dev`
   - **User authorization callback URL:**
     `https://napier-software-intelligence.shuzalniraula.workers.dev/api/github/app/callback`
   - **Setup URL** (under "After installation"): same callback URL as above
3. **Webhook:** check *Active*
   - **Webhook URL:** `https://napier-software-intelligence.shuzalniraula.workers.dev/api/webhooks/github`
   - **Webhook secret:** generate a long random secret (password manager),
     you will paste it again in Step 3 — keep it somewhere safe
   - **Content type:** `application/json`
4. **Repository permissions** (least privilege — exactly what Napier uses):
   - Contents: **Read-only**
   - Pull requests: **Read & write**
   - Checks: **Read & write**
   - Metadata: Read-only (automatic)
5. **Subscribe to events:** `Pull requests`, `Installation`,
   `Installation repositories`
6. **Where can this GitHub App be installed:** leave *Only on this account*
   for beta testing with your own orgs. To let **any** team install it later,
   switch to *Any account* (no code change needed).
7. Click **Create GitHub App**

## Step 2 — Get the two credentials GitHub shows once

1. On the app settings page, note the **App ID** (top of page).
2. Left sidebar → **Private keys** → **Generate a private key**. GitHub shows
   the `.pem` download button **once** — download it and keep the whole file
   content (starts with `-----BEGIN PRIVATE KEY-----`).

## Step 3 — Add four secrets to the Napier worker

Run these in PowerShell in the project folder (each prompts for the value):

```
npx wrangler secret put GITHUB_APP_ID
npx wrangler secret put GITHUB_APP_PRIVATE_KEY
npx wrangler secret put GITHUB_APP_SLUG
npx wrangler secret put GITHUB_WEBHOOK_SECRET
```

- `GITHUB_APP_ID` — the App ID from Step 2.1
- `GITHUB_APP_PRIVATE_KEY` — the full PEM text from Step 2.2 (paste it whole,
  line breaks included; Napier also accepts it without headers)
- `GITHUB_APP_SLUG` — the slug from the app URL, e.g.
  `napier-software-intelligence`
- `GITHUB_WEBHOOK_SECRET` — the exact secret from Step 1.3

## Step 4 — Run the Supabase migration (copy-paste)

Supabase dashboard → **SQL Editor** → New query → paste, Run:

```sql
create table if not exists public.github_app_installations (
  id uuid primary key default gen_random_uuid(),
  installation_id text not null unique,
  account_login text not null default '',
  account_type text,
  workspace_id text,
  repositories jsonb not null default '[]'::jsonb,
  suspended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists github_app_installations_workspace_idx
  on public.github_app_installations (workspace_id, updated_at desc);

alter table public.github_app_installations enable row level security;
revoke all on public.github_app_installations from anon, authenticated;
grant all on public.github_app_installations to service_role;
```

(Some-file source: `supabase/migrations/20261218000000_github_app_installations.sql`.)

## Step 5 — Smoke test

1. Open your team workspace on the live site. The sidebar now shows
   **Install GitHub App** under *Manage repositories*.
2. Click it → GitHub's picker → choose one small repo → Install. You land
   back in the workspace; the sidebar now reads
   `GitHub App · 1 repo · <your-login>`, and the repo appears in the workspace.
3. Open a small pull request in that repo. Within seconds GitHub shows a
   check run named **Napier blast-radius gate**. (First, the repo needs a
   Napier analysis — connect it once via *Manage repositories* if it has
   none yet; after that the gate runs on every PR.)
4. Optional but powerful: in that repo's Settings → Branches → branch
   protection, require the **Napier blast-radius gate** check. A blocked
   verdict then physically cannot merge.

## What happens after this

- Install / uninstall / repo add-remove events keep the registry exact.
- Every PR (opened, pushed, reopened) is gated automatically — block /
  warn / clear with file:line annotations and a comment on the PR.
- Gate outcomes flow into team Issues signals and Compare/consequence
  memory like every other signal. No per-user OAuth tokens are involved in
  the App path — GitHub mints short-lived installation tokens Napier never
  stores.
