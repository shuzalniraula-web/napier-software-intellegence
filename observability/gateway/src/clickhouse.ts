import type { GatewayConfig } from "./config";
import type { SpanRow } from "./otlp";

/** Bulk-insert one batch as JSONEachRow. Throws on a non-2xx ClickHouse
    response (status included, body content never logged by callers). */
export async function insertSpans(rows: SpanRow[], config: GatewayConfig): Promise<void> {
  if (!rows.length) return;
  const body =
    `INSERT INTO ${config.clickhouseDb}.otel_traces FORMAT JSONEachRow\n` +
    rows.map((row) => JSON.stringify(row)).join("\n") +
    "\n";
  const response = await fetch(`${config.clickhouseUrl}/?database=${config.clickhouseDb}`, {
    method: "POST",
    headers: {
      "content-type": "application/sql",
      "X-ClickHouse-User": config.clickhouseUser,
      ...(config.clickhousePassword ? { "X-ClickHouse-Key": config.clickhousePassword } : {}),
    },
    body,
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`ClickHouse insert failed with HTTP ${response.status}`);
}
