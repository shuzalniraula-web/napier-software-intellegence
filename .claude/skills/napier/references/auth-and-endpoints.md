# Auth and endpoints

Base URL (production): `https://napier-software-intelligence.shuzalniraula.workers.dev`
Override locally with `NAPIER_API_URL` (CLI) — never commit a different
production URL into code.

## Credentials — pick one, never hardcode

1. **OAuth (preferred for Claude/ChatGPT connectors):** add
   `{base}/api/mcp` as a connector; discovery via
   `{base}/.well-known/oauth-protected-resource` and
   `{base}/.well-known/oauth-authorization-server`. Sign in with GitHub,
   approve once. Access tokens last 1 hour; clients refresh automatically.
2. **Static token (coding tools, CLI, scripts):** create a `nyk_…` token on
   the `/mcp` page, store it in `NAPIER_TOKEN` (CLI) or `NYKST_TOKEN`
   (some clients), send `Authorization: Bearer <token>`. Revoke from the
   same page. Only its SHA-256 hash is stored server-side.
3. **Browser session cookie** — Napier's own dashboard only; agents should
   not depend on it.

## Endpoints used by this skill

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/mcp` | OAuth or `nyk_` | Streamable HTTP MCP (all tools) |
| `GET /api/mcp/tools.json` | none (read-only doc) | Function-calling definitions |
| `GET /api/health` | none | Liveness (`napier health`) |
| `GET /api/monitoring/live?repo=o/r` | cookie or MCP credential | Unified snapshot |
| `POST /api/monitoring/live` | cookie or MCP credential | Register a live URL |
| `GET /api/monitoring/incidents` | cookie or MCP credential | Open incidents |
| `POST /api/monitoring/check` | cookie or MCP credential | Immediate registered probe |
| `GET /api/skills/napier` | none | This SKILL.md as a download |
| `GET /.well-known/oauth-*` | none | OAuth discovery metadata |

## CLI setup

```bash
# from a Napier checkout — installs the `napier` command
npm i -g .
export NAPIER_TOKEN="nyk_…"          # or export NYKST_TOKEN
export NAPIER_REPO="owner/repo"      # default --repo for monitoring/check

napier health --json
napier monitoring --json
napier incidents --json
napier check https://example.com/health --repo owner/repo --json
```

No checkout handy? `node cli/napier.mjs <command>` works from the repo root
with no install and no dependencies beyond Node ≥ 18.
