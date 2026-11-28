import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type Row = {
  id: string;
  sequence: number;
  event_type: string;
  actor_github_login: string;
  subject: string;
  payload: Record<string, unknown>;
  prev_hash: string;
  hash: string;
  created_at: string;
};

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          order(column: string, options: { ascending: boolean }): {
            limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null }>;
          };
        };
      };
      insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
    };
  };

const GENESIS = "0".repeat(64);

function hashOf(prev: string, row: {
  workspace_id: string;
  event_type: string;
  actor_github_login: string;
  subject: string;
  payload: Record<string, unknown>;
  created_at: string;
}) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        prev,
        row.workspace_id,
        row.event_type,
        row.actor_github_login,
        row.subject,
        row.payload,
        row.created_at,
      ]),
    )
    .digest("hex");
}

/** Append-only. Never updates or deletes; the hash chain proves order. */
export async function appendDecision(args: {
  workspaceId: string;
  actor: string;
  eventType: string;
  subject: string;
  payload: Record<string, unknown>;
}) {
  const { data: prior } = await client()
    .from("team_decision_ledger")
    .select("hash, prev_hash, sequence, event_type, actor_github_login, subject, payload, created_at, id")
    .eq("workspace_id", args.workspaceId)
    .order("sequence", { ascending: false })
    .limit(1);
  const prev = prior?.[0]?.hash ?? GENESIS;
  const createdAt = new Date().toISOString();
  const row = {
    workspace_id: args.workspaceId,
    event_type: args.eventType.slice(0, 60),
    actor_github_login: args.actor.slice(0, 200),
    subject: args.subject.slice(0, 400),
    payload: args.payload,
    created_at: createdAt,
  };
  const { error } = await client().from("team_decision_ledger").insert({
    ...row,
    prev_hash: prev,
    hash: hashOf(prev, row),
  });
  if (error) throw new Error("Apply 20261128010000_decision_ledger.sql to record decisions.");
}

export async function readDecisionLedger(workspaceId: string, limit = 20) {
  const { data, error } = await client()
    .from("team_decision_ledger")
    .select("id, sequence, event_type, actor_github_login, subject, payload, prev_hash, hash, created_at")
    .eq("workspace_id", workspaceId)
    .order("sequence", { ascending: false })
    .limit(Math.min(200, Math.max(1, limit)));
  if (error) throw new Error("Decision ledger is not available. Apply the migration.");
  return data ?? [];
}

export async function verifyDecisionLedger(workspaceId: string) {
  const { data } = await client()
    .from("team_decision_ledger")
    .select("id, sequence, event_type, actor_github_login, subject, payload, prev_hash, hash, created_at")
    .eq("workspace_id", workspaceId)
    .order("sequence", { ascending: true })
    .limit(5_000);
  const rows = data ?? [];
  let previous = GENESIS;
  let brokenAt: string | null = null;
  for (const row of rows) {
    if (row.prev_hash !== previous) {
      brokenAt = row.id;
      break;
    }
    const expected = hashOf(previous, {
      workspace_id: workspaceId,
      event_type: row.event_type,
      actor_github_login: row.actor_github_login,
      subject: row.subject,
      payload: row.payload,
      created_at: row.created_at,
    });
    if (expected !== row.hash) {
      brokenAt = row.id;
      break;
    }
    previous = row.hash;
  }
  return { valid: brokenAt === null, entries: rows.length, brokenAt };
}
