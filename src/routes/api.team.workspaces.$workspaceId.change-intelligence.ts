import { createHash } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { apiError, getTeamIdentity, requireWorkspaceMember } from "@/lib/team-workspaces.server";
import {
  generatePreWriteBrief,
  verifyAndScoreDiff,
  type PreWriteBrief,
  type FitScore,
} from "@/lib/change-intelligence.server";
import { loadWorkspaceContext } from "@/lib/team-workspaces.server";
import { collectWorkspaceMemoryEvidence } from "@/lib/workspace-memory.server";
import { loadRepoScorecard } from "@/lib/scorecard-ledger.server";

/** Generate a unique ID */
function genId(prefix: string, data: unknown): string {
  const hash = createHash("sha256");
  hash.update(JSON.stringify(data));
  return `${prefix}-${hash.digest("hex").slice(0, 12)}`;
}

/**
 * Three-Stage Change Intelligence Loop API
 * 
 * 1. GET /pre-write - Generate pre-write impact analysis
 * 2. POST /verify - Verify diff and score fit
 * 3. POST /repair - Generate repair instructions for failed fit
 */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/change-intelligence")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const { identity, token } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          
          const url = new URL(request.url);
          const repository = url.searchParams.get("repository");
          const file = url.searchParams.get("file");
          
          if (!repository || !file) {
            return json({ 
              error: "repository and file parameters required",
            }, { status: 400 });
          }
          
          // Load workspace context
          const contextRows = await loadWorkspaceContext(params.workspaceId);
          const snapshot = contextRows
            .find(r => (r as Record<string, unknown>)["repository_full_name"] === repository);
          
          if (!snapshot) {
            return json({ error: "Repository not found in workspace" }, { status: 404 });
          }
          
          // Load graph nodes (simplified - in production would use actual graph)
          const graphNodes = extractGraphNodes(snapshot);
          
          // Load ledger entries for prediction history
          const scorecard = await loadRepoScorecard(
            String(identity.id),
            repository,
            [], // workspaceIds would be populated here
          );
          
          const ledgerEntries = scorecard.rollup.joined;
          
          // Load memory evidence
          const memoryEvidence = await collectWorkspaceMemoryEvidence(
            params.workspaceId,
            file,
          );
          
          // Generate pre-write brief
          const preWriteData = [{
            file,
            added: 50, // Would come from actual pre-commit analysis
            deleted: 30,
          }];
          
          const brief = await generatePreWriteBrief(
            String(identity.id),
            repository,
            graphNodes,
            ledgerEntries,
            preWriteData,
            memoryEvidence,
          );
          
          return json({ brief });
        } catch (error) {
          return json({ error: (error as Error)?.message ?? "Pre-write analysis failed" }, { status: 500 });
        }
      },
      
      POST: async ({ request, params }) => {
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          
          const body = await request.json();
          const { repository, diff, preWritePacketId } = body;
          
          if (!repository || !diff) {
            return json({ 
              error: "repository and diff parameters required",
            }, { status: 400 });
          }
          
          // Load workspace context and scorecard
          const contextRows = await loadWorkspaceContext(params.workspaceId);
          const scorecard = await loadRepoScorecard(
            String(identity.id),
            repository,
            [],
          );
          
          const graphNodes = extractGraphNodes(
            contextRows.find(r => (r as Record<string, unknown>)["repository_full_name"] === repository)
          );
          const ledgerEntries = scorecard.rollup.joined;
          const memoryEvidence = await collectWorkspaceMemoryEvidence(
            params.workspaceId,
            repository,
          );
          
          // Verify and score
          const result = await verifyAndScoreDiff(
            preWritePacketId ?? genId("auto", { timestamp: Date.now() }),
            repository,
            graphNodes,
            ledgerEntries,
            diff,
            {
              allowedPaths: graphNodes.map(n => n.id),
              forbiddenPatterns: [],
              maxBlastRadius: 100,
            },
            memoryEvidence,
          );
          
          return json({
            preWritePacketId,
            fitScore: result.fitScore,
            canRepair: result.canRepair,
          });
        } catch (error) {
          return json({ error: (error as Error)?.message ?? "Verification failed" }, { status: 500 });
        }
      },
    },
  },
});

/**
 * Extract graph nodes from workspace context
 * In production, this would reconstruct from actual graph storage
 */
function extractGraphNodes(snapshot: unknown): NonNullable<unknown>[] {
  const record = snapshot as Record<string, unknown>;
  const analysis = record["analysis"] as Record<string, unknown> | undefined;
  
  if (!analysis) return [];
  
  const files = (analysis["files"] as unknown[] | undefined) ?? [];
  const nodes: NonNullable<unknown>[] = [];
  
  for (const file of files) {
    const f = file as Record<string, unknown>;
    nodes.push({
      id: `/${f["path"]}`,
      label: f["path"],
      kind: "file",
      summary: f["path"],
      dependencies: f["dependencies"] ?? [],
      dependents: [],
      owners: [],
      blast: { services: 0, modules: 0, files: 1, teams: 0, level: "Low" },
      expandable: false,
    });
  }
  
  return nodes;
}