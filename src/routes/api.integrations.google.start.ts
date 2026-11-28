import { createFileRoute } from "@tanstack/react-router";
import {
  cookie,
  googleAuthorizeUrl,
  googleConfigured,
  googleOauthCookies,
  googleExpiredCookies,
  signGoogleState,
} from "@/lib/integrations/google.server";

/** Starts Google sign-in so people can join a company workspace with Gmail. */
export const Route = createFileRoute("/api/integrations/google/start")({
  server: {
    handlers: {
      GET: ({ request }) => {
        if (!googleConfigured())
          return new Response("Google sign-in is not configured on this server yet.", {
            status: 503,
          });
        const requested = new URL(request.url).searchParams.get("next");
        const next = requested === "/team" ? "/team" : null;
        const { value, state } = signGoogleState("join", next);
        const headers = new Headers({ Location: googleAuthorizeUrl(state, request, "join") });
        headers.append("Set-Cookie", cookie("nykst_google_state", value, googleOauthCookies));
        headers.append(
          "Set-Cookie",
          cookie("nykst_google_next", next ?? "", next ? googleOauthCookies : googleExpiredCookies),
        );
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
