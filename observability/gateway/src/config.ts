export type GatewayConfig = {
  httpPort: number;
  grpcPort: number;
  clickhouseUrl: string;
  clickhouseDb: string;
  clickhouseUser: string;
  clickhousePassword: string;
  /** api key -> tenant id */
  tenants: Map<string, string>;
  allowUnauthenticated: boolean;
  defaultTenant: string;
  batchMaxSize: number;
  flushMs: number;
  maxBuffered: number;
  protoDir: string;
};

const intEnv = (name: string, fallback: number) => {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
};

export function loadConfig(): GatewayConfig {
  const clickhouseUrl = (process.env["CLICKHOUSE_URL"] ?? "http://clickhouse:8123").replace(/\/$/, "");
  const dbRaw = process.env["CLICKHOUSE_DB"]?.trim() || "napier";
  const clickhouseDb = /^[A-Za-z_][A-Za-z0-9_]*$/.test(dbRaw) ? dbRaw : "napier";
  const defaultTenant = process.env["OTEL_TENANT_ID"]?.trim() || "default";

  const tenants = new Map<string, string>();
  const list = process.env["OTEL_API_KEYS"]?.trim() ?? "";
  for (const pair of list.split(",").map((p) => p.trim()).filter(Boolean)) {
    const sep = pair.indexOf(":");
    if (sep > 0) tenants.set(pair.slice(0, sep), pair.slice(sep + 1) || defaultTenant);
    else tenants.set(pair, defaultTenant);
  }
  const single = process.env["OTEL_API_KEY"]?.trim() ?? "";
  if (single && !tenants.has(single)) tenants.set(single, defaultTenant);

  const allowUnauthenticated = process.env["OTEL_ALLOW_UNAUTHENTICATED"]?.trim() === "1";
  if (!tenants.size && !allowUnauthenticated) {
    throw new Error(
      "No tenant API keys configured. Set OTEL_API_KEYS=\"key:tenantId,...\" (or OTEL_API_KEY), or OTEL_ALLOW_UNAUTHENTICATED=1 for local dev only.",
    );
  }

  return {
    httpPort: intEnv("PORT", 4318),
    grpcPort: intEnv("GRPC_PORT", 4317),
    clickhouseUrl,
    clickhouseDb,
    clickhouseUser: process.env["CLICKHOUSE_USER"]?.trim() || "default",
    clickhousePassword: process.env["CLICKHOUSE_PASSWORD"] ?? "",
    tenants,
    allowUnauthenticated,
    defaultTenant,
    batchMaxSize: intEnv("OTEL_BATCH_MAX_SIZE", 1000),
    flushMs: intEnv("OTEL_FLUSH_MS", 500),
    maxBuffered: intEnv("OTEL_MAX_BUFFERED", 50000),
    protoDir: process.env["OTEL_PROTO_DIR"]?.trim() || "proto",
  };
}
