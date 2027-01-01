import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  fetchPaddleWebhookIpCidrs,
  getPaddleServer,
  ipv4InCidrs,
  mapCustomerRow,
  mapSubscriptionRow,
  paddleEnvironmentFromEnv,
  type CustomerRow,
} from "@/lib/paddle.server";

/**
 * Paddle webhook receiver (fulfillment).
 *
 * - Verifies the signature with the SDK `webhooks.unmarshal` on the RAW body
 *   (never JSON.parse first) using the notification signing secret.
 * - Verification failure returns 400 (never 2xx) so Paddle retries.
 * - Handlers are idempotent upserts keyed on the Paddle IDs; deliveries are
 *   at-least-once and may arrive out of order (customer rows are created as
 *   placeholders when a subscription arrives first, then filled in).
 * - Routes subscription.* / customer.* / transaction.completed; all other
 *   event types are safely ignored.
 */

type Rec = Record<string, unknown>;

async function ensureCustomer(customerId: string, email?: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const { data: existing } = await supabaseAdmin
    .from("customers")
    .select("customer_id, email")
    .eq("customer_id", customerId)
    .maybeSingle();
  if (!existing) {
    const row: CustomerRow = { customer_id: customerId, email: email ?? "", updated_at: nowIso };
    const { error } = await supabaseAdmin.from("customers").insert(row);
    if (error) throw new Error(`customers insert failed: ${error.message}`);
    return;
  }
  if (email && email !== existing.email) {
    const { error } = await supabaseAdmin
      .from("customers")
      .update({ email, updated_at: nowIso })
      .eq("customer_id", customerId);
    if (error) throw new Error(`customers update failed: ${error.message}`);
  }
}

async function handleSubscription(data: Rec): Promise<void> {
  const nowIso = new Date().toISOString();
  const row = mapSubscriptionRow(data, nowIso);
  if (!row.subscription_id || !row.customer_id) return;

  // Resolve the customer email best-effort (customer.* events also fill it).
  let email: string | undefined;
  try {
    const paddle = getPaddleServer();
    const customer = await paddle.customers.get(row.customer_id);
    email = (customer as unknown as Rec)["email"] as string | undefined;
  } catch {
    email = undefined;
  }
  await ensureCustomer(row.customer_id, email);

  const { error } = await supabaseAdmin
    .from("subscriptions")
    .upsert(row, { onConflict: "subscription_id" });
  if (error) throw new Error(`subscriptions upsert failed: ${error.message}`);
}

async function handleCustomer(data: Rec): Promise<void> {
  const row = mapCustomerRow(data, new Date().toISOString());
  if (!row.customer_id) return;
  const { error } = await supabaseAdmin
    .from("customers")
    .upsert(row, { onConflict: "customer_id" });
  if (error) throw new Error(`customers upsert failed: ${error.message}`);
}

export const Route = createFileRoute("/api/paddle/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["PADDLE_WEBHOOK_SECRET"]?.trim() ?? "";
        if (!secret) {
          console.error("Paddle webhook received but PADDLE_WEBHOOK_SECRET is not set");
          return Response.json({ error: "Webhook secret not configured" }, { status: 500 });
        }
        const signature = request.headers.get("paddle-signature") ?? "";
        const rawBody = await request.text();

        // Source allowlist: Paddle's current IPs, fetched live from
        // GET {env-base}/ips (never hard-coded). When the list loads and the
        // delivery IP is known but not listed, reject before verification.
        // If the list cannot be fetched, fall through to signature checks.
        try {
          const sourceIp = request.headers.get("cf-connecting-ip") ?? "";
          if (sourceIp) {
            const cidrs = await fetchPaddleWebhookIpCidrs(
              paddleEnvironmentFromEnv(process.env),
            );
            if (cidrs.length > 0 && !ipv4InCidrs(sourceIp, cidrs)) {
              return Response.json({ error: "Source not allowed" }, { status: 403 });
            }
          }
        } catch (cause) {
          console.error("Paddle IP allowlist unavailable; continuing to signature verification", cause);
        }

        let paddle;
        try {
          paddle = getPaddleServer();
        } catch (cause) {
          console.error("Paddle server misconfigured", cause);
          return Response.json({ error: "Paddle server misconfigured" }, { status: 500 });
        }

        let event;
        try {
          event = await paddle.webhooks.unmarshal(rawBody, secret, signature);
        } catch {
          // Verification failed — never signal success to Paddle.
          return Response.json({ error: "Invalid signature" }, { status: 400 });
        }

        const eventType = String((event as { eventType?: unknown }).eventType ?? "");
        const data = ((event as { data?: unknown }).data ?? {}) as Rec;

        try {
          if (eventType.startsWith("subscription.")) {
            await handleSubscription(data);
          } else if (eventType.startsWith("customer.")) {
            await handleCustomer(data);
          } else if (eventType === "transaction.completed") {
            const customerId = typeof data["customer_id"] === "string" ? data["customer_id"] : "";
            if (customerId) await ensureCustomer(customerId);
          }
          // All other event types: safely ignored.
        } catch (cause) {
          console.error(`Paddle webhook handler failed for ${eventType}`, cause);
          return Response.json({ error: "Handler failed" }, { status: 500 });
        }

        return Response.json({ received: true });
      },
    },
  },
});
