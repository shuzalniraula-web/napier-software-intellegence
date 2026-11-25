import { createFileRoute } from "@tanstack/react-router";
import {
  cookie,
  exchangeGoogleCode,
  googleCookieOptions,
  googleExpiredCookies,
  googleUser,
  readCookie,
  verifyGoogleState,
} from "@/lib/integrations/google.server";

function redirectHeaders(request: Request, status: string) {
  const next = readCookie(request, "nykst_google_next") === "/team" ? "/team" : "/";
  const headers = new Headers({ Location: `${next}?google=${status}` });
  for (const name of ["nykst_google_state", "nykst_google_next"])
    headers.append("Set-Cookie", cookie(name, "", googleExpiredCookies));
  return headers;
}

export const Route = createFileRoute("/api/integrations/google/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state") ?? "";
        const verified = verifyGoogleState(state);
        if (!code || !verified || verified.mode !== "join")
          return new Response(null, { status: 302, headers: redirectHeaders(request, "expired") });
        try {
          const tokens = await exchangeGoogleCode(code, request, "join");
          const user = await googleUser(tokens.accessToken);
          if (!user.emailVerified)
            return new Response(null, { status: 302, headers: redirectHeaders(request, "failed") });
          const headers = redirectHeaders(request, "connected");
          headers.append("Set-Cookie", cookie("nykst_google_token", tokens.accessToken, googleCookieOptions));
          if (tokens.refreshToken)
            headers.append("Set-Cookie", cookie("nykst_google_refresh", tokens.refreshToken, googleCookieOptions));
          headers.append("Set-Cookie", cookie("nykst_google_email", user.email, googleCookieOptions));
          return new Response(null, { status: 302, headers });
        } catch {
          return new Response(null, { status: 302, headers: redirectHeaders(request, "failed") });
        }
      },
    },
  },
});
