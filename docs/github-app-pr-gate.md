# GitHub App PR gate — setup & live test

The PR gate code (`src/lib/pr-gate.ts`) posts Napier's blast-radius verdict
as a real GitHub check run (`Napier blast-radius gate`) plus a PR comment on
every PR opened/synchronized/reopened — but only when the GitHub App write
channel is configured. This doc is the one-time setup that arms it.

## 1. Create the GitHub App (once, ~5 minutes)

GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**

- **Webhook URL:** `https://napier-software-intelligence.shuzalniraula.workers.dev/api/webhooks/github`
- **Webhook secret:** generate a long random value, save it for step 3
- **Permissions:** Checks: Read & write · Pull requests: Read & write ·
  Contents: Read-only · Metadata: Read-only
- **Subscribe to events:** `pull_request`, `check_run`, `workflow_run`, `push`,
  `installation`, `installation_repositories`
- Generate a **private key** (downloads a `.pem` file)

## 2. Set the three Worker secrets

```powershell
# PowerShell — bulk JSON keeps the PEM intact; delete the file right after.
$json = @{
  GITHUB_APP_ID              = "<numeric app id>"
  GITHUB_APP_PRIVATE_KEY     = (Get-Content "$HOME\Downloads\<app>.pem" -Raw)
  GITHUB_WEBHOOK_SECRET      = "<the webhook secret from step 1>"
} | ConvertTo-Json
$json | Set-Content "$env:TEMP\napier-gh-app-secrets.json"
npx wrangler secret bulk "$env:TEMP\napier-gh-app-secrets.json"
Remove-Item "$env:TEMP\napier-gh-app-secrets.json"
```

## 3. Verify (30 seconds)

```bash
napier health --json        # or: curl https://napier-software-intelligence.shuzalniraula.workers.dev/api/health
```
`integrations.githubApp` and `integrations.githubWebhookSecret` must be
`true`. (Booleans only — the endpoint never returns secret values.)

## 4. Install + live test PR

1. In Napier, open the repo's workspace → **Connectors** (or the GitHub App
   install link) and install the app on the target repository.
2. Open a test PR that changes an exported symbol with importers.
3. Expect within ~1 minute: a PR comment from the app quoting the verdict,
   and a check run named **Napier blast-radius gate**. Require that check in
   branch protection to make the gate merge-blocking.
4. Push a commit to the default branch → the freshness loop re-runs
   analysis automatically (watcher logs `[auto-reanalysis]`; graph snapshot
   timestamp advances without a manual re-analyze).

## Remaining manual step: authed browser click-through

Server-side everything is test-covered; the signed-in walkthrough only you
can do (your GitHub session):

- [ ] Scorecard stat → explorer page loads with your repo's records
- [ ] Explorer record → **Open artifact →** renders (403 for another user's repo)
- [ ] Connectors → connect one token provider with a real key (Datadog/Sentry)
- [ ] Buildspace ⋯ → switch agent, connect OpenCode free model, run a prompt
- [ ] Backfill button on an empty Scorecard produces resolved counts
