# Shared company workspace plan

Use the existing `team_workspace_repositories` links and shared ingestion snapshots as the workspace’s canonical repository set. Preserve the single-repository Graph and existing GitHub connection flow.

## Product approach

- One workspace hub exposes Graph, Issues, Co Work, and Virtual Coding over the same selected workspace.
- The product entry page presents two clearly labeled paths: the preserved single-repository GitHub/Graph flow and the shared Team Workspace; users can return to the entry page to switch paths without changing either flow's data or authorization model.
- Graph retains Repo/System views, adds a workspace-level System overview from repository analysis, and only shows shared service/resource connections when evidence is present.
- Issues aggregates real GitHub issues and pull-request-shaped records from linked snapshots; label source and snapshot freshness, and never present generated mentor examples as company issues.
- Co Work supports a bounded selection of workspace repositories (up to 20 per run), uses the initiating member’s BYOK, separates evidence by repository, and persists runs in workspace history.
- Virtual Coding creates shared, reviewable drafts pinned to repository/path/base SHA. It does not write to GitHub; no remote branch/PR action is added without explicit authorization.
- Every workspace API checks member identity. It does not reuse another member’s GitHub token; raw source fetch is only possible with the requester’s own GitHub access. Saved workspace snapshots remain the bounded cross-repo evidence source.

## Project structure

- `src/routes/team.tsx`: workspace selection and the four shared tool views.
- `src/routes/api.team.workspaces.*`: member-gated workspace, issues, activity, draft, and snapshot operations.
- `src/routes/api.ai.team-cowork.ts`: cross-repository BYOK run and durable workspace transcript.
- `src/components/graph/TeamWorkspaceGraph.tsx`: shared overview and per-repository drill-down.
- `src/components/team/*`: issue queue, Co Work, and shared Virtual Coding drafts.
- `supabase/migrations/*`: server-only tables and bounded-query helpers for durable shared artifacts.
