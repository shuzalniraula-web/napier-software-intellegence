import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { json } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import { apiError, getTeamIdentity } from "@/lib/team-workspaces.server";
import { isAcceptanceSource, TERMS_VERSION, type AcceptanceSource } from "@/lib/terms-version";

/**
 * POST /api/terms/accept { source }
 *
 * Records the signed-in user's acceptance of the current Terms version.
 * Durable evidence: (user_id, terms_version, source, timestamp) — one row
 * per user per version. Fail-soft by design: when the table has not been
 * migrated yet this returns 200 with recorded:false (the client retries
 * on its next visit) rather than blocking the connect flow.
 */

function isTableMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /terms_acceptances/.test(error.message ?? "") ||
    /schema cache/.test(error.message ?? "")
  );
}

export const Route = createFileRoute("/api/terms/accept")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return json({ error: "Too many requests. Try again shortly." }, { status: 429 });
        try {
          const { identity } = await getTeamIdentity(request);
          const body = (await request.json().catch(() => null)) as { source?: unknown } | null;
          const source: AcceptanceSource = isAcceptanceSource(body?.source)
            ? body.source
            : "landing";

          // Untyped cast: terms_acceptances is new (not in generated types yet);
          // same pattern loadStoredLessons uses for its ledger tables.
          const db = supabaseAdmin as unknown as {
            from(table: string): {
              insert(row: Record<string, unknown>): Promise<{
                error: { code?: string; message?: string } | null;
              }>;
            };
          };
          const { error } = await db.from("terms_acceptances").insert({
            user_id: identity.id,
            source,
            terms_version: TERMS_VERSION,
          });

          if (!error) return json({ accepted: true, recorded: true, termsVersion: TERMS_VERSION });
          if (error.code === "23505")
            return json({
              accepted: true,
              recorded: false,
              already: true,
              termsVersion: TERMS_VERSION,
            });
          if (isTableMissing(error))
            return json({
              accepted: true,
              recorded: false,
              reason: "table_missing",
              termsVersion: TERMS_VERSION,
            });
          return json({
            accepted: true,
            recorded: false,
            reason: (error.message ?? "insert_failed").slice(0, 160),
            termsVersion: TERMS_VERSION,
          });
        } catch (error) {
          if (error instanceof Response) return error;
          return apiError(error);
        }
      },
    },
  },
});
