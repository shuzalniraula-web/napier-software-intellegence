import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { cacheGet, cacheSet, type CacheSource } from "@/lib/redis.server";

/** Optional ClickHouse analytics. Supabase is the fallback until configured. */

export type CompanyMetrics = {
  source: "clickhouse" | "supabase";
  /** Redis cache hit/miss status; "none" when Redis is not configured. */
  cache: CacheSource;
  reviews: number;
  outcomes: number;
  breaks: number;
  events: number;
  generatedAt: string;
};

type ActivationRow = { event: string; props: Record<string, unknown>; created_at: string };

const eventClient = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        eq(column: string, value: string): {
          gte(column: string, value: string): {
            limit(count: number): Promise<{ data: ActivationRow[] | null }>;
          };
        };
      };
    };
  };

export function clickhouseEnabled() {
  return Boolean(process.env["CLICKHOUSE_URL"]?.trim());
}

async function clickhouse<T>(sql: string): Promise<T[]> {
  const base = process.env["CLICKHOUSE_URL"]!.trim().replace(/\/$/, "");
  const user = process.env["CLICKHOUSE_USER"]?.trim() || "default";
  const key = process.env["CLICKHOUSE_PASSWORD"]?.trim() || "";
  const response = await fetch(`${base}/?default_format=JSON`, {
    method: "POST",
    headers: {
      "content-type": "application/sql",
      "X-ClickHouse-User": user,
      ...(key ? { "X-ClickHouse-Key": key } : {}),
    },
    body: sql,
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`ClickHouse returned ${response.status}`);
  const data = (await response.json()) as { data?: T[] };
  return data.data ?? [];
}

export async function loadCompanyMetrics(userId: string): Promise<CompanyMetrics> {
  const cacheKey = `company:metrics:${userId}`;
  const cached = await cacheGet<CompanyMetrics>(cacheKey);
  if (cached) return { ...cached, cache: "redis" };
  const result = await computeCompanyMetrics(userId);
  await cacheSet(cacheKey, result, 60);
  return result;
}

async function computeCompanyMetrics(userId: string): Promise<CompanyMetrics> {
  if (clickhouseEnabled()) {
    try {
      const rows = await clickhouse<{ event: string; total: string; breaks: string }>(`
        SELECT event,
               count() AS total,
               sum(toUInt8(coalesce(broke, 0))) AS breaks
        FROM nykst_events
        WHERE owner_github_user_id = '${userId.replace(/[^A-Za-z0-9_:-]/g, "")}'
          AND created_at >= now() - INTERVAL 30 DAY
        GROUP BY event
      `);
      const find = (event: string) => Number(rows.find((row) => row.event === event)?.total ?? 0);
      return {
        source: "clickhouse",
        cache: "none",
        reviews: find("change_reviewed"),
        outcomes: find("change_outcome"),
        breaks: Number(rows.find((row) => row.event === "change_outcome")?.breaks ?? 0),
        events: rows.reduce((sum, row) => sum + Number(row.total), 0),
        generatedAt: new Date().toISOString(),
      };
    } catch {
      // Fall through to Supabase.
    }
  }

  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data } = await eventClient()
    .from("nykst_activation_events")
    .select("event, props, created_at")
    .eq("github_user_id", userId)
    .gte("created_at", since)
    .limit(5_000);
  const rows = data ?? [];
  const count = (event: string) => rows.filter((row) => row.event === event).length;
  return {
    source: "supabase",
    cache: "none",
    reviews: count("change_reviewed"),
    outcomes: count("change_outcome"),
    breaks: rows.filter((row) => {
      const props = row.props as Record<string, unknown>;
      return row.event === "change_outcome" && ["error", "critical"].includes(String(props["severity"]));
    }).length,
    events: rows.length,
    generatedAt: new Date().toISOString(),
  };
}
