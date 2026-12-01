import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const base = process.env.NYKST_LIVE_URL ?? "https://nykst-software-intellegence.shuzalniraula.workers.dev";
const assetsDir = resolve(".output/public/assets");
const chunks = readdirSync(assetsDir).filter((name) => name.endsWith(".js"));
const local = new Map(chunks.map((name) => [name, readFileSync(resolve(assetsDir, name), "utf8")]));
const localEntry = chunks.find((name) => /^index-.*\.js$/.test(name));
if (!localEntry) {
  console.error("No local index bundle found — run npm run build first.");
  process.exit(1);
}

const required = [
  "AI Providers",
  "Before You Change",
  "Company shared",
  "Team nervous system",
  "Files in this",
  "observed change",
  "One question, one cited answer",
  "Institutional memory",
  "Evidence timeline",
  "Open on GitHub",
  "Issues touching this code",
  "Real issues and pull requests",
  "Copy work file",
  "Ask a follow-up",
  "Save as draft",
  "Full work file",
  "Runs offline on connected evidence",
  "Disconnect GitHub",
  "Map a repository",
  "Live state",
  "Live health",
  "Blocked by the safety guard",
  "Operating policy",
  "Minimum guard score",
  "Knowledge gaps",
  "nykst_latest_artifact",
  "Comment on PR",
  "Post to Slack",
  "proposed decision is saved",
  "Company graph",
  "Decision ledger",
  "Hash chain verified",
  "engine.wasm",
  "semanticSources",
  "Company signal",
  "EEV evaluation",
  "Checking your GitHub connection",
  "Company EEV report",
  "Open EEV report",
  "Service level",
  "Viewing only",
  "Infrastructure & allocation",
  "Finer permissions",
  "Export JSONL",
  "Workspace-wide learning",
  "nykst_propose_change",
  "nykst_share_finding",
  "nykst_consequence",
  "Consequence",
  "Consequence memory",
  "Treat this path as protected",
  "Our guard was too confident here",
];
const deadline = Date.now() + 120_000;
let last = "";

// The MCP tool surface lives in the server bundle, not the browser assets.
const serverRequired = [
  "nykst_blast_radius",
  "nykst_consequence",
  "nykst_propose_change",
  "nykst_share_finding",
  "nykst_latest_artifact",
];

while (Date.now() < deadline) {
  try {
    const home = await fetch(base, { cache: "no-store" });
    const html = await home.text();
    const liveEntry = html.match(/\/assets\/(index-[A-Za-z0-9_-]+\.js)/)?.[1] ?? "";
    if (liveEntry === localEntry) {
      const missing = [];
      for (const text of required) {
        const source = [...local].find(([, content]) => content.includes(text))?.[0];
        if (!source) {
          missing.push(`${text} (not in local build)`);
          continue;
        }
        const remote = await (await fetch(`${base}/assets/${source}`, { cache: "no-store" })).text();
        if (!remote.includes(text)) missing.push(text);
      }
      // Server-side: the live MCP surface must expose the consequence layer.
      const tools = await (await fetch(`${base}/api/mcp/tools`, { cache: "no-store" })).json();
      for (const name of serverRequired) {
        if (!Array.isArray(tools?.tools) || !tools.tools.includes(name))
          missing.push(`mcp tool: ${name}`);
      }
      if (!missing.length) {
        console.log(
          `Live ${base} matches local build (entry ${liveEntry}); all feature strings present; MCP exposes ${tools.count} tools including nykst_consequence.`,
        );
        process.exit(0);
      }
      last = `missing: ${missing.join(", ")}`;
    } else {
      last = `live entry ${liveEntry || "(none)"}, expected ${localEntry}`;
    }
  } catch (error) {
    last = error instanceof Error ? error.message : String(error);
  }
  await new Promise((r) => setTimeout(r, 5_000));
}

console.error(`Live verification timed out. Last state: ${last}`);
console.error("Run: npm run build && npx wrangler deploy && npm run verify:live");
process.exit(1);
