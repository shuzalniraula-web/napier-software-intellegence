import type { GatewayConfig } from "./config";

/** Maps X-API-Key / Authorization: Bearer to a tenant. Returns null when the
    credential is missing or unknown (callers answer 401). */
export function tenantForKey(key: string | null | undefined, config: GatewayConfig): string | null {
  if (!key) return config.allowUnauthenticated ? config.defaultTenant : null;
  return config.tenants.get(key) ?? null;
}

export function tenantForHeaders(
  headers: Record<string, string | string[] | undefined>,
  config: GatewayConfig,
): string | null {
  const apiKey = headers["x-api-key"];
  const auth = headers["authorization"];
  const bearer = typeof auth === "string" ? /^Bearer\s+(.+)$/i.exec(auth)?.[1] : undefined;
  const key = (typeof apiKey === "string" ? apiKey : undefined) ?? bearer;
  return tenantForKey(key, config);
}
