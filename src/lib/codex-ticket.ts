import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short-lived WebSocket tickets for the native Codex bridge.
 *
 * Same construction as the Claude bridge ticket (shared test vector):
 * hex(HMAC-SHA256(sandboxSecret, "{sessionId}.{exp}")), verified by the
 * Rust server before upgrading the socket. Browsers never hold
 * NAPIER_SANDBOX_KEY, and a leaked ticket expires in minutes.
 */
export const CODEX_TICKET_TTL_SECONDS = 600;

export function mintCodexTicket(secret: string, sessionId: string, exp: number): string {
  return createHmac("sha256", secret).update(`${sessionId}.${exp}`).digest("hex");
}

export function verifyCodexTicket(
  secret: string,
  sessionId: string,
  exp: number,
  ticket: string,
): boolean {
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
  const expected = mintCodexTicket(secret, sessionId, exp);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(ticket, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
