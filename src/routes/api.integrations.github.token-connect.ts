import { createFileRoute } from "@tanstack/react-router";
import {
  cookie,
  githubCookieOptions,
  githubError,
  githubUser,
  json,
} from "@/lib/integrations/github";
import { readTeamJson } from "@/lib/team-workspaces.server";

/** Alternative connection path that does not depend on the OAuth App. */
export const Route = createFileRoute("/api/integrations/github/token-connect")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await readTeamJson<{ token?: unknown }>(request, 8_192);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          if (!/^gh[pousr]_[A-Za-z0-9_]{20,}$/.test(token))
            return json({ error: "Paste a valid GitHub personal access token." }, { status: 400 });
          const user = await githubUser(token);
          const headers = new Headers({ "content-type": "application/json" });
          headers.append("set-cookie", cookie("nykst_github_token", token, githubCookieOptions));
          headers.append("set-cookie", cookie("nykst_github_auth", "pat", githubCookieOptions));
          headers.append("set-cookie", cookie("nykst_github_oauth_state", "", ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=0"]));
          return new Response(
            JSON.stringify({ ok: true, login: user.login, name: user.name ?? null }),
            { headers },
          );
        } catch (error) {
          if (error instanceof Response) return error;
          return githubError(error);
        }
      },
    },
  },
});
