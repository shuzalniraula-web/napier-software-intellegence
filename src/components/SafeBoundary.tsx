import { Component, type ReactNode } from "react";
import { reportLovableError } from "@/lib/lovable-error-reporting";

/**
 * Widget-level error boundary: one panel crashing shows a small inline
 * fallback with a Retry button instead of taking the whole page down to
 * the root "This page didn't load" screen. Retry remounts the subtree
 * (state reset) — transient data shapes usually render fine the 2nd time.
 */
export class SafeBoundary extends Component<
  { label: string; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error) {
    console.error(error);
    try {
      reportLovableError(error, { boundary: "safe_section", label: this.props.label });
    } catch {
      // Reporting must never mask the fallback.
    }
  }

  override render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="border-amber-400/30 bg-amber-400/5 space-y-2 rounded-xl border px-4 py-3"
        >
          <p className="text-[12px] font-medium text-amber-200">
            {this.props.label} ran into trouble.
          </p>
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            The rest of Napier is unaffected. You can retry this section without losing the page.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="border-amber-400/40 text-amber-200 hover:bg-amber-400/10 rounded-lg border px-3 py-1.5 text-[11px] font-semibold"
          >
            Retry {this.props.label}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
