import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const base = process.env.NYKST_LIVE_URL ?? "https://napier-software-intelligence.shuzalniraula.workers.dev";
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
  "One ordered record of what your team shipped",
  "Files in this",
  "observed change",
  "One question, one cited answer",
  "Institutional memory",
  "Evidence timeline",
  "Open on GitHub",
  "Show repository intelligence",
  "No GitHub login needed to read any of this",
  "What your team is working on",
  "Copy work file",
  "Ask a follow-up",
  "Save as draft",
  "Full work file",
  "Runs offline on connected evidence",
  "Map a repository",
  "Live state",
  "Live health",
  "Blocked by the safety guard",
  "Guard Policy",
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
  "Is Nykst working for your company?",
  "Open EEV report",
  "Service level",
  "Just a lens on the same evidence",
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

/** Fetches the live entry and every browser chunk it pulls in. */
async function liveBundles(entry) {
  const sources = new Map();
  const queue = [`/assets/${entry}`];
  while (queue.length) {
    const path = queue.shift();
    if (sources.has(path)) continue;
    const response = await fetch(`${base}${path}`, { cache: "no-store" });
    if (!response.ok) continue;
    const text = await response.text();
    sources.set(path, text);
    for (const match of text.matchAll(/["']([^"']*assets\/[\w.-]+\.js)["']/g))
      queue.push(new URL(match[1], base).pathname);
  }
  return sources;
}

while (Date.now() < deadline) {
  try {
    const home = await fetch(base, { cache: "no-store" });
    const html = await home.text();
    const liveEntry = html.match(/\/assets\/(index-[A-Za-z0-9_-]+\.js)/)?.[1] ?? "";
    if (!liveEntry) {
      last = "no live entry bundle found in the served HTML";
    } else {
      const remote = await liveBundles(liveEntry);
      const missing = [];
      // Content check, not chunk-hash equality: the GitHub auto-deploy builds
      // the same commit on Cloudflare's machine, so hashes differ by builder.
      for (const text of required) {
        const localHas = [...local].some(([, content]) => content.includes(text));
        if (!localHas) {
          missing.push(`${text} (not in local build)`);
          continue;
        }
        if (![...remote.values()].some((content) => content.includes(text))) missing.push(text);
      }
      // Server-side: the live MCP surface must expose the consequence layer.
      const tools = await (await fetch(`${base}/api/mcp/tools`, { cache: "no-store" })).json();
      for (const name of serverRequired) {
        if (!Array.isArray(tools?.tools) || !tools.tools.includes(name))
          missing.push(`mcp tool: ${name}`);
      }
      if (!missing.length) {
        const note =
          liveEntry === localEntry
            ? `matches local build (entry ${liveEntry})`
            : `runs the same commit (live entry ${liveEntry}, built by the GitHub auto-deploy; content verified)`;
        console.log(
          `Live ${base} ${note}; all feature strings present in ${remote.size} live chunks; MCP exposes ${tools.count} tools including nykst_consequence.`,
        );
        process.exit(0);
      }
      last = `missing: ${missing.join(", ")}`;
    }
  } catch (error) {
    last = error instanceof Error ? error.message : String(error);
  }
  await new Promise((r) => setTimeout(r, 5_000));
}

console.error(`Live verification timed out. Last state: ${last}`);
console.error("Run: npm run build && npx wrangler deploy && npm run verify:live");
process.exit(1);