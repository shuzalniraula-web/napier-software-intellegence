/**
 * Transient page-load failures vs real crashes.
 *
 * The most common "This page didn't load" users hit is not an app bug: a
 * tab opened before a deployment lazy-loads a hashed JS/CSS chunk that no
 * longer exists on the new deploy, the import 404s, and the router throws
 * into the root error boundary. A full reload fetches fresh HTML + fresh
 * chunk names and recovers. `tryAutoReload` performs that recovery at most
 * once per cooldown window (sessionStorage-guarded, storage failures are
 * swallowed), so a genuinely broken build still lands on the boundary
 * instead of reload-looping forever.
 */

const TRANSIENT_PATTERN =
  /dynamically imported module|chunk|modulepreload|unable to preload|loading (?:css )?chunk|failed to fetch|networkerror|load failed/i;

function errorTexts(error: unknown): string[] {
  const texts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null; depth++) {
    if (current instanceof Error) {
      texts.push(`${current.name}: ${current.message}`);
      current = current.cause;
    } else {
      texts.push(typeof current === "string" ? current : String(current));
      break;
    }
  }
  return texts;
}

/** True when the failure looks like a stale-chunk / failed-module load. */
export function isTransientLoadError(error: unknown): boolean {
  return TRANSIENT_PATTERN.test(errorTexts(error).join(" "));
}

export const AUTO_RELOAD_KEY = "napier:auto-reload-at";
export const AUTO_RELOAD_COOLDOWN_MS = 60_000;

/** Pure cooldown decision, exported for tests. */
export function shouldAutoReload(lastAutoReloadAt: number | null, now: number): boolean {
  if (lastAutoReloadAt == null || !Number.isFinite(lastAutoReloadAt)) return true;
  return now - lastAutoReloadAt > AUTO_RELOAD_COOLDOWN_MS;
}

/**
 * Reloads the page once when the error is a transient load failure and the
 * cooldown has elapsed. Returns true when a reload was scheduled.
 */
export function tryAutoReload(error: unknown): boolean {
  if (typeof window === "undefined") return false;
  if (!isTransientLoadError(error)) return false;
  try {
    const raw = window.sessionStorage.getItem(AUTO_RELOAD_KEY);
    const last = raw ? Number(raw) : null;
    if (!shouldAutoReload(last, Date.now())) return false;
    window.sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.setTimeout(() => window.location.reload(), 250);
  return true;
}
