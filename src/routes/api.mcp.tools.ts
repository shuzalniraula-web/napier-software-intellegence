import { createFileRoute } from "@tanstack/react-router";
import { TOOLS as ANALYSIS_TOOLS } from "@/lib/analysis/tools";
import { TOOLS as GUIDE_TOOLS } from "@/lib/mcp-guides";

/**
 * Public MCP capability discovery. The same tool names are listed on the
 * public /mcp page; this makes the live server-side surface verifiable.
 */
export const Route = createFileRoute("/api/mcp/tools")({
  server: {
    handlers: {
      GET: async () => {
        const names = [
          ...ANALYSIS_TOOLS.map((tool) => tool.name),
          ...GUIDE_TOOLS.map((tool) => tool.name),
        ];
        const unique = [...new Set(names)].sort();
        return Response.json({
          tools: unique,
          count: unique.length,
          consequence: unique.includes("napier_consequence"),
          generatedAt: new Date().toISOString(),
        });
      },
    },
  },
});
