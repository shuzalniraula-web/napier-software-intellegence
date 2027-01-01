import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { githubUser, requireGithubToken } from "@/lib/integrations/github";
import { getPaddleServer } from "@/lib/paddle.server";

/**
 * Customer portal minting (self-service billing).
 *
 * Auth first: the caller must present a valid Napier GitHub session cookie.
 * The Paddle customer is resolved server-side from the signed-in user's
 * email via the mirrored `customers` table — a customer ID supplied by the
 * client is never trusted. Returns the portal URL for redirect.
 */
export const Route = createFileRoute("/api/paddle/portal")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        let user: { email?: string | null };
        try {
          user = (await githubUser(requireGithubToken(request))) as {
            email?: string | null;
          };
        } catch {
          return Response.json(
            { error: "Sign in to Napier first, then open billing." },
            { status: 401 },
          );
        }
        const email = user.email?.trim();
        if (!email) {
          return Response.json(
            { error: "Your GitHub profile has no public email. Add one, then try again." },
            { status: 400 },
          );
        }

        const { data: customer, error: customerError } = await supabaseAdmin
          .from("customers")
          .select("customer_id")
          .ilike("email", email)
          .not("email", "eq", "")
          .maybeSingle();
        if (customerError || !customer?.customer_id) {
          return Response.json(
            {
              error:
                "No Paddle billing account found for this email yet. Subscribe on /membership first.",
            },
            { status: 404 },
          );
        }

        const { data: subscriptions } = await supabaseAdmin
          .from("subscriptions")
          .select("subscription_id")
          .eq("customer_id", customer.customer_id);
        const subscriptionIds = (subscriptions ?? []).map(
          (s) => (s as { subscription_id: string }).subscription_id,
        );

        try {
          const paddle = getPaddleServer();
          const session = await paddle.customerPortalSessions.create(
            customer.customer_id,
            subscriptionIds.length ? subscriptionIds : undefined,
          );
          return Response.json(
            { url: session.urls.general.overview },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (cause) {
          console.error("Failed to mint Paddle portal session", cause);
          return Response.json(
            { error: "Could not open the billing portal. Please try again." },
            { status: 500 },
          );
        }
      },
    },
  },
});
