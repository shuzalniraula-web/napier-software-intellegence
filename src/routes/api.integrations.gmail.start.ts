import { createFileRoute } from "@tanstack/react-router";
import {
  cookie,
  googleAuthorizeUrl,
  googleConfigured,
  googleOauthCookies,
  signGoogleState,
} from "@/lib/integrations/google.server";
import { getTeamIdentity } from "@/lib/team-workspaces.server";

/** Starts read-only Gmail access for the signed-in workspace member. */
export const Route = createFileRoute("/api/integrations/gmail/start")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!googleConfigured())
          return new Response("Gmail is not configured on this server yet.", { status: 503 });
        try {
          await getTeamIdentity(request);
        } catch {
          return new Response("Connect GitHub or Google before connecting Gmail.", { status: 401 });
        }
        const { value, state } = signGoogleState("gmail", null);
        const headers = new Headers({ Location: googleAuthorizeUrl(state, request, "gmail") });
        headers.append("Set-Cookie", cookie("nykst_google_state", value, googleOauthCookies));
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
