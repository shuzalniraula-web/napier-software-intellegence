import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const routeDir = resolve("src/routes");
const workspaceRoutes = readdirSync(routeDir).filter(
  (name) => name.startsWith("api.team.workspaces.$workspaceId.") && name.endsWith(".ts"),
);

describe("tenant isolation audit", () => {
  test("every workspace-scoped route authorises membership", () => {
    expect(workspaceRoutes.length).toBeGreaterThan(5);
    for (const name of workspaceRoutes) {
      const source = readFileSync(resolve(routeDir, name), "utf8");
      expect(
        source.includes("requireWorkspaceMember") ||
          source.includes("requireWorkspaceCapability") ||
          source.includes("requireWorkspacePermission"),
        `${name} must verify workspace membership`,
      ).toBe(true);
      expect(source.includes("params.workspaceId"), `${name} must scope by workspaceId`).toBe(true);
    }
  });
});
