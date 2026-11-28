# Shared company workspace plan

Use the existing `team_workspace_repositories` links and shared ingestion snapshots as the workspace’s canonical repository set. Preserve the single-repository Graph and existing GitHub connection flow.

## Product approach

- One workspace hub exposes Graph, Issues, Co Work, and Virtual Coding over the same selected workspace.
- The product entry page presents two clearly labeled paths: the preserved single-repository GitHub/Graph flow and the shared Team Workspace; users can return to the entry page to switch paths without changing either flow's data or authorization model.
- `/team` is the create/join/workspace-selection route. After a workspace is created, joined or opened, route into a dedicated `/team/$workspaceId` company dashboard with a persistent left navigation rail rather than showing shared tools as a nested setup window.
- The dashboard's left-side “View as” switcher orders perspectives as CTO, Engineering Director, Staff Architect, then Team Lead. Staff Architect is the cross-repository architecture lens above team delivery; switching role sets useful defaults and guidance across Graph (System/Repo), Issues (real issue vs pull-request views) and Co Work (server-whitelisted role-specific analysis focus). This is a viewing lens only and never changes membership, authorization or data visibility.
- Actual member roles and owner-controlled assignments remain separate from the viewing lens. Workspace API authorization uses the member’s assigned role; Virtual Coding availability is gated by that real role, so changing “View as” never elevates access.
- `/team?workspaceId=...` remains the repository/member settings route reachable from the dashboard. Creating or joining a workspace opens the dedicated dashboard, whose settings link returns to the selected workspace manager.
- Graph retains Repo/System views, adds a workspace-level System overview from repository analysis, and only shows shared service/resource connections when evidence is present.
- Issues aggregates real GitHub issues and pull-request-shaped records from linked snapshots; label source and snapshot freshness, and never present generated mentor examples as company issues.
- Co Work supports a bounded selection of workspace repositories (up to 20 per run), uses the initiating member’s BYOK, separates evidence by repository, and persists runs in workspace history.
- Virtual Coding creates shared, reviewable drafts pinned to repository/path/base SHA. It does not write to GitHub; no remote branch/PR action is added without explicit authorization.
- Every workspace API checks member identity. It does not reuse another member’s GitHub token; raw source fetch is only possible with the requester’s own GitHub access. Saved workspace snapshots remain the bounded cross-repo evidence source.

## Project structure

- `src/routes/team.tsx`: shared Team route layout/outlet and validated workspace management search state.
- `src/routes/team.index.tsx`: create/join flow, workspace selection, repository sharing and invite management.
- `src/routes/team.$workspaceId.tsx`: dedicated company dashboard, left-side role/tool navigation and shared tool routing.
- `src/lib/team-perspectives.ts`: whitelisted role lenses shared by dashboard and workspace Co Work.
- `src/lib/team-roles.ts`: actual member roles, permission capabilities and role assignment labels.
- `src/routes/api.team.workspaces.*`: member-gated workspace, issues, activity, draft, and snapshot operations.
- `src/routes/api.team.workspaces.$workspaceId.members.$githubUserId.ts`: owner-controlled member role/team assignment.
- `src/routes/api.ai.team-cowork.ts`: cross-repository BYOK run and durable workspace transcript.
- `src/components/graph/TeamWorkspaceGraph.tsx`: shared overview and per-repository drill-down.
- `src/components/team/*`: issue queue, Co Work, and shared Virtual Coding drafts.
- `supabase/migrations/*`: server-only tables and bounded-query helpers for durable shared artifacts.
