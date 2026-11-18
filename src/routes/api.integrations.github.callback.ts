import { createFileRoute } from "@tanstack/react-router";
import {
  cookie,
  exchangeGithubCode,
  githubIsApp,
  githubCookieOptions,
  githubRedirectUri,
  githubUser,
  oauthCookieOptions,
  readCookie,
  verifyOauthState,
} from "@/lib/integrations/github";

function oauthReturn(request: Request, fallback: string, teamStatus: string) {
  const isTeamFlow = readCookie(request, "nykst_github_next") === "/team";
  const headers = new Headers({
    Location: isTeamFlow ? `/team?github=${teamStatus}` : fallback,
  });
  headers.append(
    "Set-Cookie",
    cookie("nykst_github_next", "", ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=0"]),
  );
  return new Response(null, { status: 302, headers });
}

export const Route = createFileRoute("/api/integrations/github/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const setupAction = url.searchParams.get("setup_action");
        // GitHub App installs: an org owner still has to approve the request.
        if (githubIsApp() && setupAction === "request") {
          const teamFlow = readCookie(request, "nykst_github_next") === "/team";
          const location = teamFlow ? "/team?github=requested" : "/?github=requested";
          return new Response(null, { status: 302, headers: { Location: location } });
        }
        // Returning from choosing repositories on GitHub. The redirect carries a code only when
        // the app asks for user authorization during installation; otherwise sign in now.
        const fromInstall =
          githubIsApp() && (setupAction === "install" || setupAction === "update");
        if (fromInstall && !code) {
          const next = readCookie(request, "nykst_github_next") === "/team" ? "?next=%2Fteam" : "";
          return new Response(null, {
            status: 302,
            headers: { Location: `/api/integrations/github/start${next}` },
          });
        }
        // Usually a refreshed or reopened old callback URL: send the user back to try again
        // instead of leaving them on a dead error page.
        if (!code || (!fromInstall && (!state || !verifyOauthState(state)))) {
          return oauthReturn(request, "/?github=expired", "expired");
        }
        try {
          const token = await exchangeGithubCode(code, githubRedirectUri(request));
          await githubUser(token);
          const returnTo =
            readCookie(request, "nykst_github_next") === "/team"
              ? "/team?github=connected"
              : "/?github=connected";
          const headers = new Headers({ Location: returnTo });
          headers.append(
            "Set-Cookie",
            `nykst_github_token=${encodeURIComponent(token)}; Path=/; ${githubCookieOptions.join("; ")}`,
          );
          headers.append(
            "Set-Cookie",
            `nykst_github_oauth_state=; Path=/; Max-Age=0; ${oauthCookieOptions.join("; ")}`,
          );
          headers.append(
            "Set-Cookie",
            cookie("nykst_github_next", "", ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=0"]),
          );
          return new Response(null, { status: 302, headers });
        } catch (error) {
          const message = error instanceof Error ? error.message : "GitHub authorization failed.";
          return oauthReturn(
            request,
            `/?github=failed&reason=${encodeURIComponent(message.slice(0, 200))}`,
            "failed",
          );
        }
      },
    },
  },
});
