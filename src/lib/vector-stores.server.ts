import { createHash } from "node:crypto";
import { EMBEDDING_DIMENSIONS } from "@/lib/semantic-embedding";

/** Optional Qdrant adapter. Without QDRANT_URL the app uses Supabase pgvector. */

const COLLECTION = process.env["QDRANT_COLLECTION"]?.trim() || "nykst_memory";

export type VectorPoint = {
  id: string;
  vector: number[];
  payload: {
    workspace_id: string;
    source: string;
    ref_id: string;
    title: string;
    detail: string;
    repository_full_name: string | null;
    path: string | null;
  };
};

export function qdrantEnabled() {
  return Boolean(process.env["QDRANT_URL"]?.trim());
}

function endpoint(path: string) {
  const base = process.env["QDRANT_URL"]!.trim().replace(/\/$/, "");
  return `${base}${path}`;
}

function headers() {
  const key = process.env["QDRANT_API_KEY"]?.trim();
  return {
    "content-type": "application/json",
    ...(key ? { "api-key": key } : {}),
  };
}

function pointId(workspaceId: string, source: string, refId: string) {
  const hex = createHash("sha256").update(`${workspaceId}|${source}|${refId}`).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function request(path: string, init?: RequestInit) {
  const response = await fetch(endpoint(path), {
    ...init,
    headers: headers(),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Qdrant returned ${response.status}`);
  return response.json();
}

export async function ensureQdrantCollection() {
  if (!qdrantEnabled()) return false;
  try {
    await request(`/collections/${COLLECTION}`, {
      method: "PUT",
      body: JSON.stringify({
        vectors: { size: EMBEDDING_DIMENSIONS, distance: "Cosine" },
      }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function qdrantUpsert(workspaceId: string, points: VectorPoint[]) {
  if (!qdrantEnabled() || !points.length) return 0;
  await ensureQdrantCollection();
  await request(`/collections/${COLLECTION}/points?wait=true`, {
    method: "PUT",
    body: JSON.stringify({ points }),
  });
  return points.length;
}

export async function qdrantSearch(workspaceId: string, vector: number[], limit: number) {
  if (!qdrantEnabled()) return [];
  const filter = { must: [{ key: "workspace_id", match: { value: workspaceId } }] };
  try {
    const data = (await request(`/collections/${COLLECTION}/points/query`, {
      method: "POST",
      body: JSON.stringify({ query: vector, filter, limit, with_payload: true }),
    })) as { result?: { points?: Array<{ score: number; payload: Record<string, unknown> }> } };
    return (data.result?.points ?? []).map((point) => ({
      source: String(point.payload["source"] ?? "system"),
      refId: String(point.payload["ref_id"] ?? ""),
      title: String(point.payload["title"] ?? ""),
      detail: String(point.payload["detail"] ?? ""),
      repository: typeof point.payload["repository_full_name"] === "string" ? point.payload["repository_full_name"] : null,
      path: typeof point.payload["path"] === "string" ? point.payload["path"] : null,
      similarity: point.score,
    }));
  } catch {
    return [];
  }
}

export function makeVectorPoint(
  workspaceId: string,
  row: Omit<VectorPoint["payload"], "workspace_id"> & { vector: number[] },
): VectorPoint {
  return {
    id: pointId(workspaceId, row.source, row.ref_id),
    vector: row.vector,
    payload: {
      workspace_id: workspaceId,
      source: row.source,
      ref_id: row.ref_id,
      title: row.title,
      detail: row.detail,
      repository_full_name: row.repository_full_name,
      path: row.path,
    },
  };
}
