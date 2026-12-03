/** Wrap every read tool with a clickable artifact. */
import { readFileSync, writeFileSync } from "node:fs";
const path = "src/lib/mcp.server.ts";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const old = `async function callTool(
  identity: TeamIdentity,
  name: string,
  args: Record<string, unknown>,
) {
  const userId = identity.id;
  if (name === "list_repositories") return { repositories: await listRepositories(userId) };
  if (name === "nykst_latest_artifact") {
    const workspaceId = str(args["workspaceId"]) || undefined;
    return latestArtifact(userId, workspaceId);
  }
  if (name === "nykst_share_finding") return shareFinding(identity, args);
  if (name === "nykst_propose_change") return proposeChange(identity, args);
  if (name === "nykst_blast_radius") return blastRadius(identity, args);
  if (name === "nykst_consequence")
    return consequenceMemory(identity.id, args);
  const snapshot = await loadSnapshot(userId, str(args["repository"]) || undefined);
  return runAnalysisTool(snapshot, name, args);
}`;
const next = `/**
 * Every Nykst call leaves a small artifact: a compact card in the agent's
 * response that opens the full evidence board in one click. The id is a
 * capability — unguessable, and the payload is stored in the same ledger the
 * company already trusts.
 */
async function attachArtifact(name: string, args: Record<string, unknown>, result: unknown) {
  if (!result || typeof result !== "object") return result;
  try {
    const id = randomBytes(24).toString("base64url");
    const repository = str(args["repository"]);
    const path = str(args["path"]) || (Array.isArray(args["paths"]) ? str(args["paths"][0]) : "");
    const title =
      typeof (result as { headline?: unknown }).headline === "string"
        ? String((result as { headline: string }).headline)
        : typeof (result as { summary?: unknown }).summary === "string"
          ? String((result as { summary: string }).summary).slice(0, 140)
          : name;
    await (
      supabaseAdmin as unknown as {
        from(name: string): {
          insert(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
        };
      }
    )
      .from("nykst_activation_events")
      .insert({
        session_id: \`artifact-\${id}\`,
        github_user_id: null,
        event: "artifact_created",
        props: { artifactId: id, tool: name, repository, path, title, payload: result },
        path: "/api/mcp",
        created_at: new Date().toISOString(),
      });
    const origin = process.env["NYKST_PUBLIC_ORIGIN"] ?? "https://nykst-software-intellegence.shuzalniraula.workers.dev";
    return {
      ...(result as Record<string, unknown>),
      artifact: {
        id,
        title,
        url: \`\${origin}/artifact/\${id}\`,
        note: "Click to open the full Nykst evidence board — impact, consequence, tests, outcomes and limits.",
      },
    };
  } catch {
    return result; // an artifact must never break the answer itself
  }
}

async function callToolCore(
  identity: TeamIdentity,
  name: string,
  args: Record<string, unknown>,
) {
  const userId = identity.id;
  if (name === "list_repositories") return { repositories: await listRepositories(userId) };
  if (name === "nykst_latest_artifact") {
    const workspaceId = str(args["workspaceId"]) || undefined;
    return latestArtifact(userId, workspaceId);
  }
  if (name === "nykst_share_finding") return shareFinding(identity, args);
  if (name === "nykst_propose_change") return proposeChange(identity, args);
  if (name === "nykst_blast_radius") return blastRadius(identity, args);
  if (name === "nykst_consequence")
    return consequenceMemory(identity.id, args);
  const snapshot = await loadSnapshot(userId, str(args["repository"]) || undefined);
  return runAnalysisTool(snapshot, name, args);
}

const ARTIFACT_TOOLS = new Set([
  "list_repositories", "nykst_latest_artifact", "nykst_blast_radius",
  "nykst_consequence", "get_impact", "find_usages", "get_architecture",
  "search_files", "nykst_propose_change",
]);

async function callTool(
  identity: TeamIdentity,
  name: string,
  args: Record<string, unknown>,
) {
  const result = await callToolCore(identity, name, args);
  return ARTIFACT_TOOLS.has(name) ? attachArtifact(name, args, result) : result;
}`;
if (!text.includes(old)) {
  console.log("callTool block not found");
  process.exit(1);
}
text = text.replace(old, next);
writeFileSync(path, text);
console.log("artifact wrapping added");