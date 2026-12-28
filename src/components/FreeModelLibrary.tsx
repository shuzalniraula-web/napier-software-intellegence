import { useMemo, useState } from "react";
import { OPENCODE_FREE_MODELS, OPENCODE_FREE_SHORTLIST } from "@/lib/model-catalog";
import { openApiSettings } from "@/lib/ai-client";

/**
 * Free models, Napier-simple.
 *
 * One short list, nothing else:
 *   - "Free in Napier — no key": the OpenCode $0 shortlist. "Use free"
 *     lands directly in Buildspace with that model preselected and ready
 *     to Run — no signup, no card, no search box, no 59-row wall.
 *   - One quiet expander for "free with a free API key" providers, each a
 *     60-second signup. Napier itself is not a coding agent: models run
 *     coding agents in Buildspace's sandbox, and Napier verifies every
 *     diff against its gates before anything is called Ready.
 *
 * Catalog data lives in src/lib/model-catalog.ts (dated snapshot).
 */
function formatContext(context: number | null): string {
  if (!context) return "";
  if (context >= 1_000_000) return `${(context / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (context >= 1000) return `${Math.round(context / 1000)}K`;
  return `${context}`;
}

export function FreeModelLibrary({
  onUseFreeModel,
  onOpenConnect,
  compact = false,
}: {
  /** Defaults to intent and navigate straight into Buildspace when omitted. */
  onUseFreeModel?: (modelId: string) => void;
  onOpenConnect?: () => void;
  compact?: boolean;
}) {
  const [showKeyProviders, setShowKeyProviders] = useState(false);

  const useFree = (modelId: string) => {
    if (onUseFreeModel) {
      onUseFreeModel(modelId);
      return;
    }
    try {
      localStorage.setItem(
        "napier.model-intent",
        JSON.stringify({ agent: "opencode", provider: "opencode-free", model: modelId }),
      );
      // graph.tsx reads this once and opens straight in Buildspace.
      sessionStorage.setItem("napier.open-buildspace", "1");
    } catch {
      // Intent is a hint; navigation still lands in the workspace.
    }
    window.location.assign("/graph");
  };

  const shortlist = useMemo(() => {
    const byId = new Map(OPENCODE_FREE_MODELS.map((m) => [m.id, m]));
    return OPENCODE_FREE_SHORTLIST.map((id) => byId.get(id)).filter(Boolean);
  }, []);

  return (
    <div className="space-y-4">
      <section className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="text-[13px] font-semibold">Free in Napier — no key</h3>
          <span className="text-muted-foreground text-[10px]">
            Coding agents run in Buildspace&apos;s sandbox; Napier verifies every diff. Rate-limited
            by OpenCode.
          </span>
        </div>
      </section>
    </div>
  );
}