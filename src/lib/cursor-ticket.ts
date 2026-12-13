import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short-lived WebSocket tickets for the native Cursor bridge.
 *
 * Same construction as the Claude bridge (src/lib/claude-ticket.ts): the main
 * worker mints `hex(HMAC-SHA256(sandboxSecret, "{sessionId}.{exp}"))` and the
 * Fly Rust server verifies it before upgrading the socket. Browsers therefore
 * never hold NAPIER_SANDBOX_KEY, and a leaked ticket expires in minutes.
 */
export const CURSOR_TICKET_TTL_SECONDS = 600;

export function mintCursorTicket(secret: string, sessionId: string, exp: number): string {
  return createHmac("sha256", secret).update(`${sessionId}.${exp}`).digest("hex");
}

export function verifyCursorTicket(
  secret: string,
  sessionId: string,
  exp: number,
  ticket: string,
): boolean {
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
  const expected = mintCursorTicket(secret, sessionId, exp);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(ticket, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
