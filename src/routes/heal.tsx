import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { SelfHealPanel } from "@/components/heal/SelfHealPanel";
import { SelfFailurePatterns } from "@/components/heal/SelfFailurePatterns";
import { SelfErrors } from "@/components/heal/SelfErrors";

/**
 * Heal my system — Napier fixing its own kind, from inside Napier.
 *
 * This is deliberately not an MCP tool. It is a place a person goes: name a
 * repository, press the shield, watch the loop run, read the evidence, and
 * decide whether to apply. The agent gets the same fix through its own flow;
 * this page is the human door into the same engine.
 */
export const Route = createFileRoute("/heal")({
  head: () => ({
    meta: [
      { title: "Heal my system — Napier" },
      {
        name: "description",
        content:
          "Napier reads its own repository, finds bugs with evidence, reuses remembered fixes, generates the rest, and opens a reviewable pull request.",
      },
    ],
  }),
  component: HealPage,
});

function HealPage() {
  return (
    <main className="nykst-surface bg-background text-foreground min-h-screen">
      <header className="premium-header border-border sticky top-0 z-20 flex items-center justify-between border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="text-[13px] font-semibold tracking-normal">Napier</span>
        </Link>
        <nav className="flex items-center gap-4 text-xs">
          <Link to="/graph" className="text-muted-foreground hover:text-foreground">
            Graph
          </Link>
          <Link to="/mcp" className="text-muted-foreground hover:text-foreground">
            MCP
          </Link>
          <Link to="/" className="text-muted-foreground hover:text-foreground">
            Home
          </Link>
        </nav>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 pt-12 pb-24 sm:px-6 sm:pt-16">
        <p className="text-primary inline-flex items-center gap-1.5 font-mono text-[10px] tracking-normal">
          <ShieldCheck className="size-3" /> Self-healing
        </p>
        <h1 className="font-display mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Heal my system.
        </h1>
        <p className="text-muted-foreground mt-3 text-[15px] leading-relaxed">
          One click reads the repository, finds the bugs with a file and a line, reuses any fix it
          already learned, generates the rest — and opens a pull request you can review and revert.
        </p>

        <div className="mt-8 space-y-5">
          <SelfErrors />
          <SelfFailurePatterns />
          <SelfHealPanel />
        </div>

        <div className="text-muted-foreground mt-10 space-y-1.5 border-t border-border pt-5 text-[11px] leading-relaxed">
          <p className="font-semibold text-foreground">What actually happens</p>
          <p>· One tarball request reads the whole repository — no per-file API calls.</p>
          <p>· The Rust wasm engine traverses dependency impact; TypeScript rules name the bugs.</p>
          <p>
            · A remembered fix is reused only when the file still reads exactly as it did when the
            fix was computed.
          </p>
          <p>
            · Deterministic fixes need no key. A model is called only for what needs judgement, and
            its answer is parsed and diffed before it is called a fix.
          </p>
          <p>· CI remains authoritative — Napier does not claim to have run tests.</p>
        </div>
      </div>
    </main>
  );
}
