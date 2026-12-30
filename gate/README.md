# napier gate — enforcement

The blast-radius gate stops being advice the moment a pipeline depends on it.
This folder wires the same deterministic check Napier's MCP tools run into the
places a change actually flows through: **CI as a required job**, and **the
local `pre-push` hook**. A blocked change fails the build or the push.

## 1 · Create a token (once)

Open <https://napier-software-intelligence.shuzalniraula.workers.dev/mcp> and
create an access token (`napier_…`). Store it as the `NAPIER_TOKEN` secret in your
CI, or export it locally.

## 2 · Make it a required check (CI)

Copy `github-actions.yml` into `.github/workflows/napier-gate.yml`, then in
**Settings → Branches → Add rule**, tick **Require status checks** and select
`napier-gate`. From now on no pull request merges while Napier says `block`.

The workflow needs `NAPIER_TOKEN` as a repository secret. `GITHUB_TOKEN` is
provided automatically and lets the gate map a repository on its first run.

## 3 · Catch it before the push (local)

```sh
node gate/install-hook.mjs
export NAPIER_TOKEN=napier_...
git push          # a blocked change is rejected here, with the reasons
```

## Self-onboarding

The first run maps the repository itself: when Napier has no analysis of
`owner/repo`, the gate calls the same ingest endpoint the product uses and
analyzes the repository, then re-runs the check. Pass a GitHub token with
read access to the repository (`NAPIER_GITHUB_TOKEN=gho_…` / `--github-token`)
and a new repository needs no web clicks at all.

## What runs

For every changed source file the gate posts the **exact before and after
contents** to `napier_blast_radius` — the same endpoint agents call — so the
verdict is backed by the same exported-symbol diff, the same dependent graph
and the same company consequence memory. It then:

- **block** → exits `1` and prints every breaking file, line and reason,
- **warn** → prints and exits `0` (advisory; CI stays green unless you want it red),
- **clear** → exits `0` with a one-line clearance.

The response also names the tests that cover the changed files — Napier never
runs them; your pipeline still does.

## Exit codes

| code | meaning |
| ---- | ------- |
| `0` | clear or warn — the pipeline may continue |
| `1` | block — the change breaks a dependent |
| `2` | not configured, unmapped, or the request failed — treat as a failure |