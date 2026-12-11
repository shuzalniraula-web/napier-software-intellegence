import { createFileRoute } from "@tanstack/react-router";
import { IssueWorkspace } from "@/components/issues/IssueWorkspace";

/** One issue, one page: the problem on the left, everything that explains it on the right. */
export const Route = createFileRoute("/issues/$workspaceId/$number")({
  head: () => ({
    meta: [
      { title: "Issue workspace — Napier" },
      {
        name: "description",
        content:
          "The file and the issue on one side; dependencies, impact, root cause, failure history and a validated fix on the other.",
      },
    ],
  }),
  component: IssueRoute,
});

function IssueRoute() {
  const { workspaceId, number } = Route.useParams();
  const search = Route.useSearch() as { repo?: string };
  const repository = (search.repo ?? "").trim();

  if (!repository) {
    return (
      <main className="bg-background flex min-h-screen flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-sm text-rose-400">No repository was supplied for this issue.</p>
        <p className="text-muted-foreground text-[11px]">
          Open it from the issue panel, which passes the owning repository in the link.
        </p>
      </main>
    );
  }

  return <IssueWorkspace workspaceId={workspaceId} repository={repository} number={number} />;
}