import { createFileRoute, useLocation } from "@tanstack/react-router";
import { NapierBoard } from "@/components/NapierBoard";

/**
 * The standalone companion: a small window you keep beside any coding agent.
 * Claude Code and Codex are terminal apps with no UI plugin API — this is the
 * same experience everywhere: the agent runs, and Napier's board sits next to it.
 *
 * With ?embed=1 it becomes the panel inside the Loom-style floating widget:
 * no outer padding, and a small close control that tells the host page to hide
 * the bubble's panel.
 */
export const Route = createFileRoute("/companion")({
  component: Companion,
});

function Companion() {
  const location = useLocation();
  const embed = "embed" in (location.search as Record<string, unknown>);

  if (embed) {
    return (
      <main className="bg-background flex h-screen min-h-0 flex-col">
        <div className="flex h-8 shrink-0 items-center justify-end px-2">
          <button
            type="button"
            aria-label="Close Napier panel"
            title="Close"
            onClick={() => {
              if (window.parent !== window) window.parent.postMessage("napier:close", "*");
              else window.close();
            }}
            className="text-muted-foreground hover:bg-surface-2 hover:text-foreground rounded-md px-2 text-xs"
          >
            Close ×
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <NapierBoard standalone columns />
        </div>
      </main>
    );
  }

  return (
    <main className="bg-background flex h-screen items-stretch justify-center p-3">
      <NapierBoard standalone columns />
    </main>
  );
}
