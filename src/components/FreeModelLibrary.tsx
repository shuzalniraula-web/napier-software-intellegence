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

type KeyProvider = { id: string; name: string; url: string };

const FREE_KEY_PROVIDERS: KeyProvider[] = [
  {
    id: "google-ai-studio",
    name: "Google AI Studio — Gemini free tier",
    url: "https://aistudio.google.com/apikey",
  },
  { id: "groq", name: "Groq — fast free tier", url: "https://console.groq.com/keys" },
  { id: "mistral", name: "Mistral — free tier", url: "https://console.mistral.ai/" },
  { id: "nvidia-nim", name: "NVIDIA NIM — free credits", url: "https://build.nvidia.com/" },
];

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
  /** Defaults to intent + navigate straight into Buildspace when omitted. */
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
        <div>
          {shortlist.map((model) => (
            <div
              key={model!.id}
              className="flex items-center gap-3 border-b border-border/60 py-2 last:border-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium">{model!.name}</span>
                <span className="text-muted-foreground block font-mono text-[9px]">
                  {formatContext(model!.context) ? `${formatContext(model!.context)} context` : " "}
                </span>
              </span>
              <button
                type="button"
                onClick={() => useFree(model!.id)}
                className="bg-primary text-primary-foreground shrink-0 rounded-lg px-3 py-1.5 text-[11px] font-semibold"
              >
                Use free
              </button>
            </div>
          ))}
        </div>
      </section>

      <section>
        <button
          type="button"
          onClick={() => setShowKeyProviders((v) => !v)}
          aria-expanded={showKeyProviders}
          className="text-primary text-[11px] font-medium hover:underline"
        >
          {showKeyProviders
            ? "Hide free-key providers"
            : compact
              ? "More free models with a free API key →"
              : "More free models with a free API key (60-second signup) →"}
        </button>
        {showKeyProviders && (
          <div className="mt-1">
            {FREE_KEY_PROVIDERS.map((provider) => (
              <div
                key={provider.id}
                className="flex items-center gap-3 border-b border-border/60 py-2 last:border-0"
              >
                <span className="min-w-0 flex-1 truncate text-[12px]">{provider.name}</span>
                <a
                  href={provider.url}
                  target="_blank"
                  rel="noreferrer"
                  className="border-border hover:border-primary/40 shrink-0 rounded-lg border px-3 py-1.5 text-[11px] font-medium"
                >
                  Get key
                </a>
                <button
                  type="button"
                  onClick={() => (onOpenConnect ? onOpenConnect() : openApiSettings())}
                  className="text-muted-foreground hover:text-foreground shrink-0 text-[11px] font-medium"
                >
                  Connect
                </button>
              </div>
            ))}
            <p className="text-muted-foreground pt-2 text-[10px] leading-relaxed">
              Connect once in API Settings — Buildspace picks the key up automatically.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
