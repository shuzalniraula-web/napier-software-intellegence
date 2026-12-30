import { createFileRoute } from "@tanstack/react-router";
import { exportDecisionLedger } from "@/lib/decision-ledger.server";
import {
  apiError,
  getTeamIdentity,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/decisions/export")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const raw = new URL(request.url).searchParams.get("format") ?? "jsonl";
          const format = raw === "csv" ? "csv" : "jsonl";
          const exported = await exportDecisionLedger(params.workspaceId, format);
          const headers = new Headers({
            "content-type": format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson; charset=utf-8",
            "content-disposition": `attachment; filename="napier-decisions.${format}"`,
            "x-audit-entries": String(exported.rows),
            "x-audit-chain": exported.verification.valid ? "verified" : "broken",
            ...(exported.signature ? { "x-audit-signature": exported.signature } : {}),
          });
          return new Response(exported.text, { status: 200, headers });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
