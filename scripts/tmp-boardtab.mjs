import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/NykstBoard.tsx";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
text = text.replace(
  'import { GUIDES, PRODUCTION_ORIGIN } from "@/lib/mcp-guides";',
  'import { GUIDES, PRODUCTION_ORIGIN } from "@/lib/mcp-guides";\nimport { NykstTeamPanel } from "@/components/team/NykstTeamPanel";',
);
text = text.replace(
  'useState<"features" | "connect">("features")',
  'useState<"features" | "team">("features")',
);
text = text.replace(
  '{tab === "features" ? "Everything Nykst does" : "Connect an agent"}',
  '{tab === "features" ? "Everything Nykst does" : "Team"}',
);
const start = text.indexOf('      ) : (\n        <div className="min-h-0 flex-1 overflow-y-auto p-3">');
const end = text.indexOf("      )}\n    </div>\n  );", start);
if (start < 0 || end < 0) {
  console.log("connect branch not found", start, end);
  process.exit(1);
}
const replacement = `      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <NykstTeamPanel />
        </div>`;
text = text.slice(0, start) + replacement + text.slice(end);
writeFileSync(path, text);
console.log("board tab switched to Team");