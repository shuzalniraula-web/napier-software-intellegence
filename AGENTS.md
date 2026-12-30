<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->


<!-- NYKST:BEGIN -->
## Napier — always consult company consequence memory (OpenCode)
This project is connected to Napier. Legacy nykst_* tool names remain accepted as aliases. Available MCP tools: `napier_blast_radius`, `napier_consequence`, `napier_latest_artifact`, `napier_propose_change`, `napier_share_finding`, `get_impact`, `find_usages`, `get_architecture`, `search_files`, `list_repositories`.

Before changing code — this is a hard rule, not a suggestion:
1. Call `napier_blast_radius` with the exact before and after file contents. If it returns `block`, STOP: do not write the file, do not commit, do not push. Fix the change or update the importers, and tell the user which file and line breaks. A `warn` is evidence: say what you saw and continue deliberately.
2. Call `napier_consequence` with the repository and path. If it carries a lesson or an industry benchmark, quote the calibrated line (break rate ± interval, gate accuracy) to the user and let it change the plan.
3. Call `get_impact` for the paths you plan to edit; read the direct importers, entrypoints and tests.
4. Call `find_usages` for any table, service or secret you touch.
After changing:
5. Call `napier_propose_change` with the full before and after contents so the change enters the company consequence loop.
6. Call `napier_share_finding` for any risk or decision discovered.
CI remains authoritative — Napier never claims it ran tests or deployed.
<!-- NYKST:END -->
