import { createFileRoute } from "@tanstack/react-router";
import { saveConnection } from "@/lib/connectors/store.server";
import {
  cookie,
  exchangeGoogleCode,
  googleExpiredCookies,
  googleUser,
  verifyGoogleState,
} from "@/lib/integrations/google.server";
import { getTeamIdentity } from "@/lib/team-workspaces.server";

export const Route = createFileRoute("/api/integrations/gmail/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state") ?? "";
        const verified = verifyGoogleState(state);
        const headers = new Headers({ Location: "/team?gmail=connected" });
        headers.append("Set-Cookie", cookie("nykst_google_state", "", googleExpiredCookies));
        if (!code || !verified || verified.mode !== "gmail") {
          headers.set("Location", "/team?gmail=expired");
          return new Response(null, { status: 302, headers });
        }
        try {
          const tokens = await exchangeGoogleCode(code, request, "gmail");
          const user = await googleUser(tokens.accessToken);
          const { identity } = await getTeamIdentity(request);
          await saveConnection(identity.id, {
            kind: "gmail",
            externalId: user.email,
            label: user.email,
            meta: { scope: "gmail.readonly" },
            secrets: {
              access_token: tokens.accessToken,
              ...(tokens.refreshToken ? { refresh_token: tokens.refreshToken } : {}),
            },
            expiresAt: tokens.expiresAt,
          });
          return new Response(null, { status: 302, headers });
        } catch (error) {
          headers.set(
            "Location",
            `/team?gmail=failed&reason=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 120) : "failed")}`,
          );
          return new Response(null, { status: 302, headers });
        }
      },
    },
  },
});
