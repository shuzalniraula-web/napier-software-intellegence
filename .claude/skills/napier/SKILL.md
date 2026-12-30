---
name: napier
description: Use Napier whenever monitoring production health, GitHub webhook or CI events, incidents, or code-change impact in this project — live monitoring status, incident lists, immediate probes of registered URLs, blast-radius checks before edits, and company consequence memory. Trigger on asks about uptime, deploys, CI failures, webhooks, incidents, "is it down?", "what breaks if I change…", or before editing any file.
---

# Napier — monitoring, impact, and consequence memory

Napier holds two things no model should guess about: (1) what a repository's code
depends on, with the change history that proves it, and (2) live monitoring
state — whether production URLs answer, when GitHub last reported in, and what
is currently failing. Both are real persisted data. Never invent a status,
timestamp, commit, or incident that Napier did not return.

## Connect first (once per machine)

MCP endpoint (Streamable HTTP): `https://napier-software-intelligence.shuzalniraula.workers.dev/api/mcp`

- **Claude / ChatGPT connectors and OAuth-capable clients:** add the URL, sign
  in with GitHub, approve. Discovery is automatic (RFC 9728 / RFC 8414).
- **Coding tools that send headers (Claude Code, Codex, Cursor, VS Code):**
  create a token at the `/mcp` page and send `Authorization: Bearer nyk_…`.
  Keep the token in an environment variable (`NAPIER_TOKEN` / `NYKST_TOKEN`),
  never hardcoded in a file, commit, or prompt.
- **CLI:** from a Napier checkout, `npm i -g .` installs `napier`, or run
  `node cli/napier.mjs …` directly. Same token env vars.

## Monitoring health — which tool when

Prefer MCP tools inside an agent session (typed, no shell parsing). Use the CLI
when you are already in bash, in CI, or scripting outside an agent.

| Question | MCP tool | CLI equivalent |
| --- | --- | --- |
| Is it up? Fresh GitHub/CI events? | `get_monitoring_status` | `napier monitoring --repo owner/repo --json` |
| What is broken right now? | `list_incidents` | `napier incidents --json` |
| Probe this registered URL now | `trigger_health_check` | `napier check <url> --repo owner/repo --json` |
| Endpoint alive at all? | — | `napier health --json` |
| What breaks if I edit this file? | `napier_blast_radius` + `get_impact` | — |
| What happened here before? | `napier_consequence` | — |
| Whole starting position | `napier_begin` | — |

Rules:

- `get_monitoring_status` / `list_incidents` default to the most recently
  analyzed repository for the token's user. Pass `repository: "owner/repo"`
  to be explicit — always be explicit in scripts and reports.
- A target with no probe rows comes back **absent**, and every field may be
  `null` on a fresh repository. That means "not measured yet", never "healthy".
  Report it as waiting-for-first-data, with the exact nulls you saw.
- Timestamps are evidence. Quote them verbatim (`checkedAt`, `since`,
  `lastEventAt`, `generatedAt`). Never round "11:32" into "just now".

## GitHub webhook / CI events

The snapshot's `github` object is persisted from real events only:

- `lastEventAt` — newest webhook event (push, PR, workflow_run, check_run,
  issues, deployment_status) for the repo, if any ever arrived.
- `lastSyncAt`, `latestCommitSha/Message/Date` — the fallback API sync that
  runs when webhooks are silent; a recent sync with an old `lastEventAt`
  means "we poll GitHub because webhooks are quiet", not an outage by itself.
- `events[]` — newest first, with severity. Error-severity events are what
  `list_incidents` surfaces as `recentErrorEvents`.

If `lastEventAt` is stale while CI is supposedly running, say exactly that:
webhook delivery is the suspect, and the sync fields are the fallback
evidence. Do not claim a CI result Napier has not stored — CI remains
authoritative for test outcomes.

## Handling an incident cleanly

1. **Confirm.** `list_incidents` first. An open incident = the target's newest
   probe failed; `since` is the exact start of the current failing streak.
2. **Localize.** `get_monitoring_status` for the target's `status`,
   `latencyMs`, `error`, `checkedAt`. A connection error (status `null`)
   differs from an HTTP 5xx — report which one you actually got.
3. **Re-probe once.** `trigger_health_check` (registered URLs only — arbitrary
   URLs are refused by design) to separate a transient blip from a live outage.
   The result persists like a watchdog probe.
4. **Relate to code.** If the outage followed a deploy, use `get_impact` /
   `napier_blast_radius` on the files that deploy touched, and
   `napier_consequence` for the paths involved, before proposing any fix.
5. **Act within evidence.** Fix code only through the normal gate
   (`napier_blast_radius` before editing, `napier_propose_change` after).
   Record what you found with `napier_share_finding` so Co Work agents inherit it.
6. **Report honestly.** What failed, since when (exact timestamp), last error,
   what you re-probed and when, and what remains unknown. If Napier has no
   data for a claim, say so — never fill the gap with a plausible story.

## Hard rules

- Never hardcode, commit, or echo a real token. Env vars or OAuth only.
- `trigger_health_check` / `napier check` run only on **registered** targets
  (registered via `POST /api/monitoring/live`, repo homepages, or env
  targets). To probe a new URL, register it first; never work around this.
- Napier never runs tests and never deploys. A clear blast-radius verdict
  means "no dependent imports break", not "behavior is unchanged".
- Before editing any file: `napier_blast_radius` with exact before/after
  contents. `block` means stop, fix the change or its importers, and say so.
- Prefer the smallest tool that answers the question; escalate to
  `napier_begin` only when you need the whole starting position.

## References

- `references/monitoring-tools.md` — the three monitoring tools, snapshot
  fields, and incident semantics in detail.
- `references/auth-and-endpoints.md` — auth paths, CLI commands, and every
  HTTP endpoint this skill relies on.
