import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { createElement } from "react";
import {
  AUTO_RELOAD_COOLDOWN_MS,
  isTransientLoadError,
  shouldAutoReload,
  tryAutoReload,
} from "../src/lib/load-error";
import { SafeBoundary } from "../src/components/SafeBoundary";

describe("isTransientLoadError", () => {
  test("recognises stale chunk / dynamic import failures", () => {
    expect(
      isTransientLoadError(
        new Error("Failed to fetch dynamically imported module: https://x/assets/graph-abc.js"),
      ),
    ).toBe(true);
    expect(isTransientLoadError(new TypeError("ChunkLoadError: Loading chunk 42 failed"))).toBe(
      true,
    );
    expect(isTransientLoadError(new Error("Unable to preload CSS for /assets/x.css"))).toBe(true);
    // Cause chains are followed.
    const wrapped = new Error("router failed") as Error & { cause: unknown };
    wrapped.cause = new Error("dynamically imported module 404");
    expect(isTransientLoadError(wrapped)).toBe(true);
  });

  test("does not misclassify real app errors", () => {
    expect(isTransientLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isTransientLoadError(new Error("Supabase is not configured"))).toBe(false);
    expect(isTransientLoadError("plain string failure")).toBe(false);
    expect(isTransientLoadError(null)).toBe(false);
    expect(isTransientLoadError(undefined)).toBe(false);
  });
});

describe("shouldAutoReload", () => {
  test("allows the first reload and blocks reload loops inside the cooldown", () => {
    const now = 1_000_000;
    expect(shouldAutoReload(null, now)).toBe(true);
    expect(shouldAutoReload(Number.NaN, now)).toBe(true);
    expect(shouldAutoReload(now - 1_000, now)).toBe(false);
    expect(shouldAutoReload(now - AUTO_RELOAD_COOLDOWN_MS - 1, now)).toBe(true);
  });

  test("tryAutoReload never fires server-side", () => {
    expect(tryAutoReload(new Error("dynamically imported module failed"))).toBe(false);
  });
});

describe("SafeBoundary", () => {
  // Note: React's server renderer rethrows render errors instead of using
  // client error boundaries (verified locally), so the crashing-widget
  // path is exercised in the real browser, not here. The healthy path and
  // the boundary's static shape are asserted instead.
  test("renders children when healthy", () => {
    const html = renderToString(
      createElement(SafeBoundary, { label: "Widget" }, createElement("p", null, "healthy")),
    );
    expect(html).toContain("healthy");
  });

  test("is a class boundary with derived-state recovery", () => {
    expect(typeof SafeBoundary.getDerivedStateFromError).toBe("function");
    const err = new Error("widget boom");
    expect(SafeBoundary.getDerivedStateFromError(err)).toEqual({ error: err });
  });
});
