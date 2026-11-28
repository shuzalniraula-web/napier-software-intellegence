import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/team")({
  validateSearch: (search: Record<string, unknown>) => ({
    workspaceId: typeof search["workspaceId"] === "string" ? search["workspaceId"] : undefined,
  }),
  component: TeamWorkspaceLayout,
});

function TeamWorkspaceLayout() {
  return <Outlet />;
}
