import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/graph/GithubConnectPanel.tsx";
let text = readFileSync(path, "utf8");
const from = `          <Link
            to="/team"
            search={{ workspaceId: undefined }}
            className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-4"
          >
            Or set up a Team Workspace
          </Link>`;
if (!text.includes(from)) {
  console.log("MISS");
  process.exit(1);
}
text = text.replace(
  from,
  `          {!bare && (
            <Link
              to="/team"
              search={{ workspaceId: undefined }}
              className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-4"
            >
              Or set up a Team Workspace
            </Link>
          )}`,
);
writeFileSync(path, text);
console.log("duplicate removed in bare mode");