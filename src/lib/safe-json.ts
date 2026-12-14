/**
 * Safe JSON response reading.
 *
 * API failures during rollouts can come back as HTML (error pages, SPA
 * fallbacks) instead of JSON. `response.json()` on those throws the cryptic
 * "Unexpected token '<', "<!DOCTYPE "... is not valid JSON" — which must
 * never reach a user. Read as text first; unparseable bodies become null
 * (for optional data) or a plain HTTP error (for required data).
 */
export async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Human error message from an API payload, or a plain HTTP fallback. */
export function apiErrorMessage(data: unknown, status: number): string {
  const message =
    data && typeof data === "object" ? (data as { error?: unknown }).error : undefined;
  return typeof message === "string" && message
    ? message
    : `The server returned an unexpected response (HTTP ${status}). Try Refresh.`;
}
