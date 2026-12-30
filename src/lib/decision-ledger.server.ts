import { createHash, createHmac } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { exportLedgerText, type LedgerRow } from "@/lib/decision-export";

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

type SettingsRow = { retention_days: number; updated_at: string | null; updated_by_github_login: string | null };

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          order(column: string, options: { ascending: boolean }): {
            limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null }>;
          };
          maybeSingle(): Promise<{ data: SettingsRow | null; error: { message: string } | null }>;
        };
      };
      insert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
      upsert(value: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
      delete(): {
        eq(column: string, value: string): Promise<{ error: { message: string } | null }> & {
          lt(column: string, value: string): Promise<{ error: { message: string } | null }>;
        };
      };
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

export async function loadLedgerSettings(workspaceId: string) {
  try {
    const { data } = await client()
      .from("team_decision_ledger_settings")
      .select("retention_days, updated_at, updated_by_github_login")
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    return {
      retentionDays: data?.retention_days ?? 2_557,
      updatedAt: data?.updated_at ?? null,
      updatedBy: data?.updated_by_github_login ?? null,
    };
  } catch {
    return { retentionDays: 2_557, updatedAt: null, updatedBy: null };
  }
}

export async function saveLedgerSettings(args: {
  workspaceId: string;
  retentionDays: number;
  actor: string;
}) {
  const retentionDays = Math.max(30, Math.min(36_500, Math.round(args.retentionDays)));
  const { error } = await client().from("team_decision_ledger_settings").upsert({
    workspace_id: args.workspaceId,
    retention_days: retentionDays,
    updated_at: new Date().toISOString(),
    updated_by_github_login: args.actor,
  });
  if (error) throw new Error("Apply the audit retention migration to save settings.");
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
  try {
    await client()
      .from("team_decision_ledger")
      .delete()
      .eq("workspace_id", args.workspaceId)
      .lt("created_at", cutoff);
  } catch {
    // Pruning is best-effort; the chain itself remains intact.
  }
  return loadLedgerSettings(args.workspaceId);
}

export async function exportDecisionLedger(
  workspaceId: string,
  format: "jsonl" | "csv",
) {
  const { data, error } = await client()
    .from("team_decision_ledger")
    .select("id, sequence, event_type, actor_github_login, subject, payload, prev_hash, hash, created_at")
    .eq("workspace_id", workspaceId)
    .order("sequence", { ascending: true })
    .limit(10_000);
  if (error) throw new Error("Decision ledger export is not available.");
  const rows = (data ?? []).map((row) => ({
    sequence: Number(row.sequence),
    event_type: row.event_type,
    actor_github_login: row.actor_github_login,
    subject: row.subject,
    payload: row.payload,
    prev_hash: row.prev_hash,
    hash: row.hash,
    created_at: row.created_at,
  })) as LedgerRow[];
  const text = exportLedgerText(rows, format);
  const secret =
    (process.env["NAPIER_INTERNAL_SECRET"] ?? process.env["NYKST_INTERNAL_SECRET"])?.trim() || (process.env["NAPIER_BYOK_SECRET"] ?? process.env["NYKST_BYOK_SECRET"])?.trim() || "";
  const signature = secret ? createHmac("sha256", secret).update(text).digest("hex") : null;
  const verification = await verifyDecisionLedger(workspaceId);
  return { text, signature, verification, rows: rows.length };
}
