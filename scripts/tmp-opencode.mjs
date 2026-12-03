/** Add OpenCode to the supported agents. */
import { readFileSync, writeFileSync } from "node:fs";
const path = "src/lib/mcp-guides.ts";
let text = readFileSync(path, "utf8");
const anchor = `  {
    id: "windsurf",`;
const guide = `  {
    id: "opencode",
    name: "OpenCode",
    summary: "Add Nykst to opencode.json — one config entry, every project.",
    steps: [
      "Open opencode.json in your project (or the global one in ~/.config/opencode/).",
      "Add the entry below inside \\"mcp\\". If mcp already exists, add only the nykst key.",
      "Restart OpenCode and confirm nykst shows as a connected MCP server.",
    ],
    snippets: [
      {
        title: "opencode.json",
        language: "json",
        code: ({ url, token }) =>
          json({
            mcp: {
              nykst: {
                type: "remote",
                url,
                headers: { Authorization: \`Bearer \${token}\` },
                enabled: true,
              },
            },
          }),
        note: "Keep the token in a local secret when you commit this file — do not commit a real token.",
      },
    ],
    verify: "OpenCode lists nykst as connected with ten tools, including nykst_blast_radius.",
  },
`;
if (!text.includes(anchor)) {
  console.log("anchor missing");
  process.exit(1);
}
text = text.replace(anchor, guide + anchor);
writeFileSync(path, text);
console.log("OpenCode guide added");