import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { redisStatus } from "@/lib/redis.server";

type Status = "active" | "fallback" | "not configured";

const client = () =>
  supabaseAdmin as unknown as {
    from(name: string): {
      select(columns: string): {
        limit(
          count: number,
        ): Promise<{ data: unknown[] | null; error: { message: string } | null }>;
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
  const worker = (process.env["NAPIER_DURABLE_WORKER"] ?? process.env["NYKST_DURABLE_WORKER"])?.trim() === "1";
  // Go backend (go-backend/internal/api: /health, /api/self/jobs/heal,
  // /api/team/workspaces/, /api/mcp/analyze). Env-gated like ClickHouse/
  // Qdrant: unconfigured means the in-Worker path runs, and the status
  // below says so instead of claiming a queue that is not reachable.
  const goBackendUrl = process.env["GO_BACKEND_URL"]?.trim() ?? "";
  let goBackendOk = false;
  if (goBackendUrl) {
    try {
      const res = await fetch(`${goBackendUrl.replace(/\/$/, "")}/health`, {
        signal: AbortSignal.timeout(3000),
      });
      goBackendOk = res.ok;
    } catch {
      goBackendOk = false;
    }
  }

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
        status: (worker && jobsTable && goBackendOk ? "active" : "fallback") as Status,
        backend:
          worker && jobsTable && goBackendOk
            ? "Go worker queue"
            : goBackendUrl
              ? "in-Worker (Go backend unreachable)"
              : "in-Worker",
      },
      goBackend: {
        status: (goBackendUrl ? (goBackendOk ? "active" : "fallback") : "not configured") as Status,
        backend: goBackendUrl ? "Go backend (internal/api)" : "not configured",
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
