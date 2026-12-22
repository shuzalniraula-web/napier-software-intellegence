import { useEffect, useRef } from "react";

/**
 * Living-system polling: runs `callback` every `intervalMs`, pauses while
 * the tab is hidden (returning to the tab refreshes immediately), and
 * always calls the latest callback without resetting the timer on every
 * render. Callbacks must fail soft themselves (silent refreshes never
 * surface errors) — this hook only schedules.
 */
export function useLiveRefresh(
  callback: () => void | Promise<void>,
  intervalMs: number,
  enabled = true,
): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      void callbackRef.current();
    };
    const id = window.setInterval(tick, intervalMs);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, intervalMs]);
}
