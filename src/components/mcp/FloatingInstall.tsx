import { useState } from "react";
import { ExternalLink, Monitor, MousePointer2, Sparkles } from "lucide-react";
import { CopyLine } from "@/components/mcp/CopyLine";
import { cn } from "@/lib/utils";

/**
 * One place to get the floating Napier board.
 *
 * On any web page it is one script tag. In a terminal agent it cannot be a
 * floating overlay — Claude Code and Codex have no UI plugin API — so the
 * same board opens as a small standalone window beside the agent, and the
 * agent itself reaches Napier through MCP (the token step on this page).
 *
 * "Try it here" loads the published widget on this very page, so the install
 * is demonstrated rather than described: the user clicks the bubble they would
 * get on their own site and sees the real board before copying anything.
 */

const ORIGIN =
  typeof window === "undefined"
    ? "https://Napier-software-intellegence.shuzalniraula.workers.dev"
    : window.location.origin;

const SCRIPT_TAG = `<script src="${ORIGIN}/Napier-float.js"></script>`;
const BOOKMARKLET = `javascript:(function(){var s=document.createElement('script');s.src='${ORIGIN}/Napier-float.js';document.body.appendChild(s)})()`;

function tryWidget() {
  // The published script is idempotent (window.__NapierFloatLoaded), so calling
  // it twice is safe: the second injection is a no-op rather than two bubbles.
  if (document.getElementById("Napier-float-host")) return;
  const script = document.createElement("script");
  script.src = "/Napier-float.js";
  document.body.appendChild(script);
}

function openCompanion() {
  window.open(
    "/companion",
    "Napier-companion",
    "width=440,height=720,left=120,top=80,menubar=no,toolbar=no,location=no",
  );
}

export function FloatingInstall() {
  const [tried, setTried] = useState(false);

  return (
    <section
      id="floating-Napier"
      className="border-primary/25 bg-primary/5 rounded-2xl border px-5 py-5 sm:px-6"
    >
      <div className="flex items-start gap-3">
        <span className="border-primary/30 bg-primary/15 text-primary grid size-8 shrink-0 place-items-center rounded-lg border">
          <Sparkles className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold tracking-tight">
            Floating Napier — one click, any website
          </h2>
          <p className="text-muted-foreground mt-1 text-[12px] leading-relaxed">
            A small bubble that drags anywhere. Click it and the full Napier board opens in a panel —
            evidence, impact, the graph and your team, without leaving the page you are on.
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            tryWidget();
            setTried(true);
          }}
          className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
        >
          <MousePointer2 className="size-3.5" />
          {tried ? "Bubble added — click it" : "Try it on this page"}
        </button>
        <button
          type="button"
          onClick={openCompanion}
          className="border-border bg-card inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold"
        >
          <Monitor className="size-3.5" /> Open beside my agent
        </button>
      </div>
      {tried && (
        <p className="text-primary mt-2 text-[11px]">
          Look for the Napier bubble in the corner. Drag it, click it, and close it with ×.
        </p>
      )}

      <div className="mt-5 space-y-3">
        <div>
          <p className="mb-1.5 text-[10px] font-semibold tracking-wide uppercase">
            On any website — paste before &lt;/body&gt;
          </p>
          <CopyLine text={SCRIPT_TAG} />
        </div>
        <div>
          <p className="mb-1.5 text-[10px] font-semibold tracking-wide uppercase">
            Or drag this onto your bookmarks bar
          </p>
          <CopyLine text={BOOKMARKLET} label="Add Napier to this page (bookmarklet)" />
        </div>
      </div>

      <div className="mt-5 border-t border-border pt-4">
        <p className="text-[11px] font-semibold">In Claude Code, Codex, Cursor or VS Code</p>
        <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
          Terminal agents have no UI plugin API, so a bubble cannot live inside them. Two things
          work everywhere: the standalone window button above sits beside the agent, and the token
          below connects the agent to Napier's 11 tools so it can ask what a change will break.
          Cursor and VS Code also support a one-click MCP install from the dashboard.
        </p>
        <a
          href="/"
          className={cn(
            "text-primary mt-2 inline-flex items-center gap-1.5 text-[11px] hover:underline",
          )}
        >
          One-click connect on the dashboard <ExternalLink className="size-3" />
        </a>
      </div>
    </section>
  );
}
