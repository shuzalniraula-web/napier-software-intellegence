# Napier VS Code / Cursor extension (thin client)

Minimal VS Code/Cursor-compatible extension that surfaces Napier's pre-write
intelligence inside the editor. It is intentionally **thin**:

- **No graph extraction, no scoring, no dependency math in the extension.**
- Every decision comes from Napier's existing server-side change-intelligence
  API (`/api/self/change-intelligence`), the same core used by the web graph
  and the MCP tools.

## Commands

- **Napier: Pre-Write Brief** — fetches a pre-write packet for the active file
  (blast radius, failure memory, invariants, guardrails) and renders it in a
  webview panel.
- **Napier: What-If Check (records nothing)** — scores the current editor buffer
  against `HEAD` as an exploratory what-if. It sends no `ref`/`prNumber`, so the
  check **does not pollute the consequence ledger**.
- **Napier: Fit Score Current Diff** — scores the working diff against `HEAD`
  and shows fit + broken dependencies. Also exploratory (no ledger record) until
  promoted.
- **Napier: Promote What-If Fit to Prediction** — explicit promotion: attaches
  the last scored fit to a real landing ref/PR so it becomes a tracked
  prediction (CI resolves it; exact-ref deduped).
- **Napier: Set Access Token** — stores a Napier MCP/API bearer token in VS Code
  secret storage.

## Settings

- `napier.apiBaseUrl` — Napier server base URL (defaults to the deployed worker).
- `napier.repository` — `owner/name`. If empty, inferred from the workspace
  `origin` remote.

## Develop

```bash
cd packages/vscode-extension
npm install
npm run compile
```

Then press `F5` in VS Code/Cursor (Extension Development Host) with this folder
open, or package with `vsce package`.

## Notes

- Auth: uses a bearer token (`Napier: Set Access Token`). The server endpoint
  also accepts the same GitHub-session cookie when used in-browser; the
  extension uses the token path.
- The "Fit Score Current Diff" command reads up to 20 changed files from
  `git diff --name-only HEAD` and sends their before/after contents for
  server-side scoring. Large/binary diffs should be reviewed in the web graph.
- Promotion is the only action that turns an exploratory score into a tracked
  prediction. This keeps what-if scoring out of the consequential memory ledger
  by default.
