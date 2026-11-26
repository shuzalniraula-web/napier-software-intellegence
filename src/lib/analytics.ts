/** Lightweight first-party activation tracking. No PII, no third-party scripts. */

const SESSION_KEY = "nykst.activation.session";
const sent = new Set<string>();

function sessionId() {
  if (typeof localStorage === "undefined") return "server-rendered-session-0000";
  try {
    let value = localStorage.getItem(SESSION_KEY);
    if (!value) {
      value = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(SESSION_KEY, value);
    }
    return value;
  } catch {
    return `fallback-${Date.now().toString(36)}`;
  }
}

export type ActivationEvent =
  | "app_opened"
  | "repo_loaded"
  | "workspace_opened"
  | "repo_shared"
  | "agent_run_started"
  | "agent_report_ready"
  | "before_change_opened"
  | "risk_caught";

export function track(event: ActivationEvent, props: Record<string, unknown> = {}) {
  if (typeof window === "undefined") return;
  try {
    const body = JSON.stringify({
      event,
      sessionId: sessionId(),
      props,
      path: window.location.pathname,
    });
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/analytics/event", new Blob([body], { type: "application/json" }));
    } else {
      void fetch("/api/analytics/event", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => undefined);
    }
  } catch {
    /* analytics must never break the product */
  }
}

/** Fires at most once per browser session for a given key. */
export function trackOnce(key: string, event: ActivationEvent, props: Record<string, unknown> = {}) {
  if (sent.has(key)) return;
  sent.add(key);
  track(event, props);
}
