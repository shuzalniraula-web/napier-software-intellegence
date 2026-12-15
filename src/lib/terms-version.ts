/**
 * Terms acceptance — version + recording.
 *
 * The checkbox is the user-facing consent; this module is the evidence
 * chain. TERMS_VERSION must match the "Last updated" date on /terms.
 * When terms change, bump the version: every connect surface re-asks,
 * and the server keeps one row per user per version.
 */

export const TERMS_VERSION = "2026-12-13";

export const ACCEPTANCE_SOURCES = [
  "landing",
  "landing-return",
  "team",
  "team-return",
  "native-claude",
  "native-cursor",
] as const;

export type AcceptanceSource = (typeof ACCEPTANCE_SOURCES)[number];

export function isAcceptanceSource(value: unknown): value is AcceptanceSource {
  return typeof value === "string" && (ACCEPTANCE_SOURCES as readonly string[]).includes(value);
}

const RECORDED_KEY = `napier.terms-recorded.${TERMS_VERSION}`;

/**
 * Records acceptance server-side for the signed-in user. Fail-soft by
 * design: returns false on any failure (including the table not being
 * migrated yet) so callers can retry on the next visit instead of
 * blocking the user — but a `true` is a durable server-side record.
 */
export async function recordTermsAcceptance(source: AcceptanceSource): Promise<boolean> {
  try {
    const response = await fetch("/api/terms/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source }),
    });
    if (!response.ok) return false;
    const data = (await response.json().catch(() => null)) as {
      recorded?: boolean;
      already?: boolean;
    } | null;
    const recorded = data?.recorded === true || data?.already === true;
    if (recorded) {
      try {
        localStorage.setItem(RECORDED_KEY, "1");
      } catch {
        // Storage unavailable — the server record is what counts.
      }
    }
    return recorded;
  } catch {
    return false;
  }
}

/** True once this browser has a confirmed server-side acceptance record. */
export function termsAcceptanceRecorded(): boolean {
  try {
    return localStorage.getItem(RECORDED_KEY) === "1";
  } catch {
    return false;
  }
}
