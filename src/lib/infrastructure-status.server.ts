import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { redisStatus } from "@/lib/redis.server";

type Status = "active" | "fallback" | "not configured";

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        limit(count: number): Promise<{ data: unknown[] | null; error: { message: string } | null }>;
      };
    };
  };

async function tableExists(name: string) {
  try {
    const { error } = await client().from(name).select("id").limit(1);
    return !error;
  } catch {
    return false;
  }
}

export async function loadInfrastructureStatus() {
  const [sloTable, meteringTable, ledgerTable, vectorTable, jobsTable] = await Promise.all([
    tableExists("nykst_slo_observations"),
    tableExists("nykst_metering_events"),
    tableExists("team_decision_ledger"),
    tableExists("workspace_memory_vectors"),
    tableExists("nykst_worker_jobs"),
  ]);
  const qdrant = Boolean(process.env["QDRANT_URL"]?.trim());
  const clickhouse = Boolean(process.env["CLICKHOUSE_URL"]?.trim());
  const worker = process.env["NYKST_DURABLE_WORKER"]?.trim() === "1";

  return {
    services: {
      semanticMemory: {
        status: (qdrant ? "active" : "fallback") as Status,
        backend: qdrant ? "Qdrant" : "Supabase pgvector",
      },
      analytics: {
        status: (clickhouse ? "active" : "fallback") as Status,
        backend: clickhouse ? "ClickHouse" : "Supabase",
      },
      learningWorker: {
        status: (worker && jobsTable ? "active" : "fallback") as Status,
        backend: worker && jobsTable ? "Go worker queue" : "in-Worker",
      },
      caching: {
        status: (redisStatus().enabled ? "active" : "fallback") as Status,
        backend: redisStatus().backend,
        lastError: redisStatus().lastError,
      },
    },
    tables: {
      slo: sloTable,
      metering: meteringTable,
      ledger: ledgerTable,
      vectors: vectorTable,
      workerJobs: jobsTable,
    },
  };
}
