import { createFileRoute } from "@tanstack/react-router";
import { createAccessToken } from "@/lib/mcp.server";

/** TEMPORARY: one-time OpenCode setup token for the workspace owner. */
export const Route = createFileRoute("/api/internal/opencode-setup")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const key = new URL(request.url).searchParams.get("key");
        if (!key || key !== process.env["GITHUB_WEBHOOK_SECRET"])
          return new Response(null, { status: 401 });
        const created = await createAccessToken(
          { id: 297429012, login: "shuzalniraula-web" },
          "OpenCode",
        );
        return Response.json({ token: created.token });
      },
    },
  },
});