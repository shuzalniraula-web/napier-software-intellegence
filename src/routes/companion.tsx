import { createFileRoute } from "@tanstack/react-router";
import { NykstBoard } from "@/components/NykstBoard";

/**
 * The standalone companion: a small window you keep beside any coding agent.
 * Claude Code and Codex are terminal apps with no UI plugin API — this is the
 * same experience everywhere: the agent runs, and Nykst's board sits next to it.
 */
export const Route = createFileRoute("/companion")({
  component: Companion,
});

function Companion() {
  return (
    <main className="bg-background flex h-screen items-stretch justify-center p-3">
      <NykstBoard standalone />
    </main>
  );
}