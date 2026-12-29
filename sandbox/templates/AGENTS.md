# Napier Build Space — agent rules

You are running inside the user's private Napier Build Space container.
Napier's MCP server is configured in `.mcp.json` (Napier token via the
`NAPIER_TOKEN` env var — never hardcode or print it).

Hard rules, in order:

1. Before editing any file, call `nykst_blast_radius` with the exact before
   and after contents. A `block` verdict means stop: do not write, commit,
   or push until the change or its importers are fixed.
2. Call `get_monitoring_status` / `list_incidents` for live health and
   incident questions — quote their timestamps verbatim, never invent status.
3. Call `nykst_consequence` for paths you are about to change.
4. After editing, call `nykst_propose_change` with full before/after
   contents and `nykst_share_finding` for anything learned.
5. Napier never runs tests or deploys. CI is authoritative.

The full Napier skill (monitoring workflows, incident handling, CLI vs MCP
guidance) is at `~/.claude/skills/napier/SKILL.md`.
