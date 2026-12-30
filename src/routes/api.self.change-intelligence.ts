import { createFileRoute } from "@tanstack/react-router";
import { githubUser, requireGithubToken } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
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
 * Three-Stage Change Intelligence Loop for a single connected repository.
 *
 *   GET  /api/self/change-intelligence?repository=owner/repo&path=a&path=b
 *        Stage 1: pre-write packet (blast radius, lessons, guardrails).
 *   POST /api/self/change-intelligence { action:"verify", repository, packet, changes }
 *        Stage 3: fit score for a proposed diff against that packet.
 *   POST /api/self/change-intelligence { action:"repair", repository, packet, fitId, changes }
 *        Bounded repair: re-score a revised diff (max 2 attempts, then escalate).
 *
 * Changes are exact before/after file contents. Nothing is mutated in the
 * repository; fits and packets persist as loop artifacts in Napier's ledger.
 */

const REPOSITORY_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

function errorStatus(message: string): number {
  if (/no analysis|not found/i.test(message)) return 404;
  if (/required|invalid|stale/i.test(message)) return 400;
  return 500;
}

export const Route = createFileRoute("/api/self/change-intelligence")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        let user: { id: number };
        try {
          user = await githubUser(requireGithubToken(request));
        } catch {
          return Response.json({ error: "Connect GitHub to use change intelligence." }, { status: 401 });
        }
        try {
          const url = new URL(request.url);
          const repository = (url.searchParams.get("repository") ?? "").trim();
          if (!REPOSITORY_RE.test(repository))
            return Response.json({ error: "A valid repository is required." }, { status: 400 });
          const targets = safePaths(url.searchParams.getAll("path"));
          if (!targets.length)
            return Response.json({ error: "Pass at least one path parameter." }, { status: 400 });
          const ctx = await loadLoopContext({ userId: String(user.id), repository });
          const { packet, persisted } = await runPreWrite(ctx, {
            userId: String(user.id),
            repository,
            targets,
          });
          return Response.json({ packet, persisted });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Pre-write analysis failed.";
          return Response.json({ error: message }, { status: errorStatus(message) });
        }
      },
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        let user: { id: number };
        try {
          user = await githubUser(requireGithubToken(request));
        } catch {
          return Response.json({ error: "Connect GitHub to use change intelligence." }, { status: 401 });
        }
        try {
          const length = Number(request.headers.get("content-length") ?? 0);
          if (length > 1_500_000)
            return Response.json({ error: "Change intelligence request is too large." }, { status: 413 });
          const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
          if (!body) return Response.json({ error: "Invalid JSON body." }, { status: 400 });
          const repository = String(body["repository"] ?? "").trim();
          if (!REPOSITORY_RE.test(repository))
            return Response.json({ error: "A valid repository is required." }, { status: 400 });
          if (String(body["action"] ?? "") === "promote") {
            const fitId = String(body["fitId"] ?? body["whatIfId"] ?? "");
            if (!fitId)
              return Response.json(
                { error: "fitId (the what-if fit id) is required for promotion." },
                { status: 400 },
              );
            const refText = typeof body["ref"] === "string" ? body["ref"].trim().slice(0, 80) : "";
            const prRaw = body["prNumber"];
            const ctx = await loadLoopContext({ userId: String(user.id), repository });
            const outcome = await promoteWhatIfToPrediction(ctx, {
              userId: String(user.id),
              repository,
              fitId,
              ref: refText || null,
              prNumber: typeof prRaw === "number" && Number.isInteger(prRaw) && prRaw > 0 ? prRaw : null,
            });
            if (!outcome.ok)
              return Response.json({ error: outcome.error }, { status: errorStatus(outcome.error) });
            return Response.json({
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
            return Response.json(
              { error: "Pass the packet issued by the pre-write step (packetId + targets)." },
              { status: 400 },
            );
          const packet = { ...packetRaw, targets: packetTargets } as unknown as PreWritePacket;
          const changes = parseBlastChanges(body["changes"]);
          if (!changes.length)
            return Response.json(
              { error: "Pass changes with exact before/after contents (or at least paths)." },
              { status: 400 },
            );
          const ctx = await loadLoopContext({ userId: String(user.id), repository });
          const action = String(body["action"] ?? "verify");
          if (action === "repair") {
            const fitId = String(body["fitId"] ?? "");
            if (!fitId) return Response.json({ error: "fitId is required for repair." }, { status: 400 });
            const outcome = await runRepair(ctx, {
              userId: String(user.id),
              repository,
              packet,
              fitId,
              changes,
            });
            if (!outcome.ok) {
              if ("stale" in outcome && outcome.stale)
                return Response.json(
                  { error: "packet-stale", packet: outcome.packet },
                  { status: 409 },
                );
              return Response.json({ error: (outcome as { error: string }).error }, { status: 404 });
            }
            return Response.json({ fit: outcome.fit, persisted: outcome.persisted, refused: Boolean(outcome.refused) });
          }
          const refText = typeof body["ref"] === "string" ? body["ref"].trim().slice(0, 80) : "";
          const prRaw = body["prNumber"];
          const outcome = await runVerify(ctx, {
            userId: String(user.id),
            repository,
            packet,
            changes,
            ref: refText || null,
            prNumber: typeof prRaw === "number" && Number.isInteger(prRaw) && prRaw > 0 ? prRaw : null,
          });
          if (!outcome.ok)
            return Response.json({ error: "packet-stale", packet: outcome.packet }, { status: 409 });
          return Response.json({
            fit: outcome.fit,
            persisted: outcome.persisted,
            predictionRecorded: outcome.predictionRecorded,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Fit verification failed.";
          return Response.json({ error: message }, { status: errorStatus(message) });
        }
      },
    },
  },
});
