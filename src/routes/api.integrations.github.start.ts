import { createFileRoute } from "@tanstack/react-router";
import {
  createOauthState,
  cookie,
  githubAuthorizeUrl,
  oauthCookieOptions,
} from "@/lib/integrations/github";

export const Route = createFileRoute("/api/integrations/github/start")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { value, state } = createOauthState();
          const location = githubAuthorizeUrl(state, request);
          const next = new URL(request.url).searchParams.get("next");
          const returnTo = next === "/team" ? "/team" : null;
          const headers = new Headers({ Location: location });
          headers.append(
            "Set-Cookie",
            cookie("nykst_github_oauth_state", value, oauthCookieOptions),
          );
          headers.append(
            "Set-Cookie",
            returnTo
              ? cookie("nykst_github_next", returnTo, oauthCookieOptions)
              : "nykst_github_next=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
          );
          return new Response(null, {
            status: 302,
            headers,
          });
        } catch (error) {
          return new Response(
            error instanceof Error ? error.message : "GitHub OAuth is not configured",
            { status: 503 },
          );
        }
      },
    },
  },
});
