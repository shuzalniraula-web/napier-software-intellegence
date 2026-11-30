/** Deterministic exporters for the append-only decision ledger. */

export type LedgerRow = {
  sequence: number;
  event_type: string;
  actor_github_login: string;
  subject: string;
  payload: Record<string, unknown>;
  prev_hash: string;
  hash: string;
  created_at: string;
};

function csv(value: unknown) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

export function toJsonl(rows: LedgerRow[]) {
  return rows.map((row) => JSON.stringify(row)).join("\n");
}

export function toCsv(rows: LedgerRow[]) {
  const header = "sequence,event_type,actor,subject,payload,prev_hash,hash,created_at";
  const lines = rows.map((row) =>
    [
      row.sequence,
      csv(row.event_type),
      csv(row.actor_github_login),
      csv(row.subject),
      csv(row.payload),
      csv(row.prev_hash),
      csv(row.hash),
      csv(row.created_at),
    ].join(","),
  );
  return [header, ...lines].join("\n");
}

export function exportLedgerText(rows: LedgerRow[], format: "jsonl" | "csv") {
  return format === "csv" ? toCsv(rows) : toJsonl(rows);
}
