import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  loadWorkspaceContext,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import {
  loadLoopContext,
  parseBlastChanges,
  promoteWhatIfToPrediction,
  runPreWrite,
  runRepair,
  runVerify,
  safePaths,
  type PreWritePacket,
} from "@/lib/change-intelligence.server";

/**
 * Three-Stage Change Intelligence Loop for a team workspace — same stages as
 * the single-repository loop, with cross-repository blast radius from the
 * workspace's analyses and workspace consequence memory.
 *
 *   GET  /api/team/workspaces/:id/change-intelligence?repository=&path=a
 *        Stage 1 packet. Repository may be omitted when the first target
 *        path identifies its owning repository in the workspace.
 *   POST /api/team/workspaces/:id/change-intelligence { action, repository?, packet, changes, fitId? }
 *        Stage 3 fit scoring and the bounded repair loop.
 */

const REPOSITORY_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

async function inferRepository(workspaceId: string, targets: string[]): Promise<string | null> {
  if (!targets.length) return null;
  const rows = await loadWorkspaceContext(workspaceId);
  for (const row of rows ?? []) {
    const r = row as Record<string, unknown>;
    const context = (r["context"] ?? {}) as Record<string, unknown>;
    const analysis = (context["analysis"] ?? {}) as { files?: Array<{ path?: string }> };
    const repo = String(r["repository_full_name"] ?? "");
    if (repo && (analysis.files ?? []).some((f) => f.path === targets[0])) return repo;
  }
  return null;
}

export const Route = createFileRoute("/api/team/workspaces/$workspaceId/change-intelligence")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const url = new URL(request.url);
          const targets = safePaths(url.searchParams.getAll("path"));
          if (!targets.length)
            return json({ error: "Pass at least one path parameter." }, { status: 400 });
          let repository = (url.searchParams.get("repository") ?? "").trim();
          if (!repository) repository = (await inferRepository(params.workspaceId, targets)) ?? "";
          if (!REPOSITORY_RE.test(repository))
            return json(
              { error: "Could not identify the owning repository for these paths in this workspace." },
              { status: 400 },
            );
          const ctx = await loadLoopContext({
            userId: String(identity.id),
            repository,
            workspaceId: params.workspaceId,
          });
          const { packet, persisted } = await runPreWrite(ctx, {
            userId: String(identity.id),
            repository,
            targets,
          });
          return json({ packet, persisted });
        } catch (error) {
          return apiError(error);
        }
      },
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const body = await readTeamJson<Record<string, unknown>>(request, 1_500_000);
          if (String(body["action"] ?? "") === "promote") {
            const fitId = String(body["fitId"] ?? body["whatIfId"] ?? "");
            if (!fitId)
              return json(
                { error: "fitId (the what-if fit id) is required for promotion." },
                { status: 400 },
              );
            const repository = String(body["repository"] ?? "").trim();
            if (!REPOSITORY_RE.test(repository))
              return json({ error: "A valid repository is required for promotion." }, { status: 400 });
            const refText = typeof body["ref"] === "string" ? body["ref"].trim().slice(0, 80) : "";
            const prRaw = body["prNumber"];
            const ctx = await loadLoopContext({
              userId: String(identity.id),
              repository,
              workspaceId: params.workspaceId,
            });
            const outcome = await promoteWhatIfToPrediction(ctx, {
              userId: String(identity.id),
              repository,
              fitId,
              ref: refText || null,
              prNumber: typeof prRaw === "number" && Number.isInteger(prRaw) && prRaw > 0 ? prRaw : null,
            });
            if (!outcome.ok) return apiError(new Error(outcome.error));
            return json({
              promoted: true,
              predictionRecorded: outcome.predictionRecorded,
              fitId: outcome.fitId,
              packetId: outcome.packetId,
              predictionSessionId: outcome.predictionSessionId,
            });
          }
          const packetRaw = body["packet"] as Record<string, unknown> | undefined;
          const packetTargets = safePaths(packetRaw?.["targets"]);
          if (!packetRaw || typeof packetRaw["packetId"] !== "string" || !packetTargets.length)
            return json(
              { error: "Pass the packet issued by the pre-write step (packetId + targets)." },
              { status: 400 },
            );
          const packet = { ...packetRaw, targets: packetTargets } as unknown as PreWritePacket;
          let repository = String(body["repository"] ?? "").trim();
          if (!repository) repository = (await inferRepository(params.workspaceId, packetTargets)) ?? "";
          if (!REPOSITORY_RE.test(repository))
            return json({ error: "A valid repository is required." }, { status: 400 });
          const changes = parseBlastChanges(body["changes"]);
          if (!changes.length)
            return json(
              { error: "Pass changes with exact before/after contents (or at least paths)." },
              { status: 400 },
            );
          const ctx = await loadLoopContext({
            userId: String(identity.id),
            repository,
            workspaceId: params.workspaceId,
          });
          if (String(body["action"] ?? "verify") === "repair") {
            const fitId = String(body["fitId"] ?? "");
            if (!fitId) return json({ error: "fitId is required for repair." }, { status: 400 });
            const outcome = await runRepair(ctx, {
              userId: String(identity.id),
              repository,
              packet,
              fitId,
              changes,
            });
            if (!outcome.ok) {
              if ("stale" in outcome && outcome.stale)
                return json({ error: "packet-stale", packet: outcome.packet }, { status: 409 });
              return json({ error: (outcome as { error: string }).error }, { status: 404 });
            }
            return json({ fit: outcome.fit, persisted: outcome.persisted, refused: Boolean(outcome.refused) });
          }
          const refText = typeof body["ref"] === "string" ? body["ref"].trim().slice(0, 80) : "";
          const prRaw = body["prNumber"];
          const outcome = await runVerify(ctx, {
            userId: String(identity.id),
            repository,
            packet,
            changes,
            ref: refText || null,
            prNumber: typeof prRaw === "number" && Number.isInteger(prRaw) && prRaw > 0 ? prRaw : null,
          });
          if (!outcome.ok)
            return json({ error: "packet-stale", packet: outcome.packet }, { status: 409 });
          return json({
            fit: outcome.fit,
            persisted: outcome.persisted,
            predictionRecorded: outcome.predictionRecorded,
          });
        } catch (error) {
          return apiError(error);
        }
      },
    },
  },
});
