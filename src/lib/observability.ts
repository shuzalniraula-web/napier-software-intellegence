/**
 * Live telemetry types + issue derivation (pure, client-safe).
 *
 * Telemetry comes from OpenTelemetry spans ingested into ClickHouse
 * (see observability/schema.sql + observability/gateway). Everything here
 * is derived from real span aggregates returned by
 * /api/observability/live — when ClickHouse is not configured or no spans
 * arrived, callers render an honest empty state, never invented numbers.
 */

export type TelemetryServiceStat = {
  service: string;
  requests: number;
  errors: number;
  errorRate: number; // 0..1
  p95Ms: number;
  lastSeen: string | null;
};

export type TelemetryEdge = {
  source: string;
  target: string;
  protocol: string;
  endpoint: string;
  requests: number;
  errors: number;
  errorRate: number;
  lastSeen: string | null;
};

export type TelemetryIssue = {
  id: string;
  title: string;
  state: "open";
  likelyFiles: string[];
  evidence: string;
  area: string;
  severity: string;
  owner: string;
  service: string;
  kind: "error-rate" | "latency" | "edge-errors";
  lastSeen: string | null;
};

export type TelemetrySnapshot = {
  configured: boolean;
  available: boolean;
  error?: string;
  source?: "clickhouse" | "supabase";
  edgesSource?: "materialized-view" | "span-join" | null;
  tenant?: string;
  repository?: string | null;
  windowHours: number;
  generatedAt: string;
  services: TelemetryServiceStat[];
  edges: TelemetryEdge[];
  issues: TelemetryIssue[];
};

/** Thresholds are deliberately conservative: small samples say nothing. */
export const TELEMETRY_THRESHOLDS = {
  minRequestsForRate: 20,
  errorRateIssue: 0.05,
  errorRateCritical: 0.25,
  p95LatencyMsIssue: 2000,
  edgeMinRequests: 50,
  edgeErrorRateIssue: 0.1,
} as const;

const slug = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown";

const pct = (rate: number) => `${Math.round(rate * 1000) / 10}%`;

/**
 * Turn live aggregates into issues in the same shape as static-analysis
 * problems, so telemetry findings rank beside code issues everywhere
 * (single-repo Issues, Scorecard, team workspace).
 */
export function deriveTelemetryIssues(
  services: TelemetryServiceStat[],
  edges: TelemetryEdge[],
  windowHours: number,
): TelemetryIssue[] {
  const issues: TelemetryIssue[] = [];
  const errorServices = new Set<string>();

  for (const service of services) {
    if (service.requests < TELEMETRY_THRESHOLDS.minRequestsForRate) continue;
    if (service.errorRate >= TELEMETRY_THRESHOLDS.errorRateIssue) {
      errorServices.add(service.service);
      issues.push({
        id: `otel-${slug(service.service)}-error-rate`,
        title: `${service.service} is failing ${pct(service.errorRate)} of live requests`,
        state: "open",
        likelyFiles: [],
        evidence:
          `${service.errors}/${service.requests} spans errored in the last ${windowHours}h ` +
          `(error rate ${pct(service.errorRate)}, p95 ${Math.round(service.p95Ms)}ms, last seen ${service.lastSeen ?? "unknown"}). ` +
          `Derived from OpenTelemetry spans in ClickHouse — not from source inspection.`,
        area: "Live telemetry (OTel)",
        severity:
          service.errorRate >= TELEMETRY_THRESHOLDS.errorRateCritical ? "critical" : "high",
        owner: service.service,
        service: service.service,
        kind: "error-rate",
        lastSeen: service.lastSeen,
      });
    }
  }

  for (const service of services) {
    if (errorServices.has(service.service)) continue;
    if (
      service.requests >= TELEMETRY_THRESHOLDS.minRequestsForRate &&
      service.p95Ms >= TELEMETRY_THRESHOLDS.p95LatencyMsIssue
    ) {
      issues.push({
        id: `otel-${slug(service.service)}-latency`,
        title: `${service.service} p95 latency is ${Math.round(service.p95Ms)}ms on live traffic`,
        state: "open",
        likelyFiles: [],
        evidence:
          `${service.requests} spans in the last ${windowHours}h, p95 ${Math.round(service.p95Ms)}ms ` +
          `(error rate ${pct(service.errorRate)}, last seen ${service.lastSeen ?? "unknown"}). ` +
          `Latency issues only raise when errors stay low — errors rank first.`,
        area: "Live telemetry (OTel)",
        severity: "warning",
        owner: service.service,
        service: service.service,
        kind: "latency",
        lastSeen: service.lastSeen,
      });
    }
  }

  for (const edge of edges) {
    if (
      edge.requests >= TELEMETRY_THRESHOLDS.edgeMinRequests &&
      edge.errorRate >= TELEMETRY_THRESHOLDS.edgeErrorRateIssue &&
      !errorServices.has(edge.target)
    ) {
      issues.push({
        id: `otel-${slug(edge.source)}-${slug(edge.target)}-edge-errors`,
        title: `${edge.source} → ${edge.target} calls are failing ${pct(edge.errorRate)}`,
        state: "open",
        likelyFiles: [],
        evidence:
          `${edge.errors}/${edge.requests} ${edge.protocol} calls ${edge.endpoint || ""} ` +
          `from ${edge.source} to ${edge.target} errored in the last ${windowHours}h ` +
          `(last seen ${edge.lastSeen ?? "unknown"}), projected from parent/child spans.`,
        area: "Live telemetry (OTel)",
        severity: "high",
        owner: edge.target,
        service: edge.target,
        kind: "edge-errors",
        lastSeen: edge.lastSeen,
      });
    }
  }

  const weight = (severity: string) =>
    /critical/i.test(severity) ? 4 : /high|error/i.test(severity) ? 3 : 2;
  return issues
    .sort((a, b) => weight(b.severity) - weight(a.severity))
    .slice(0, 20);
}
