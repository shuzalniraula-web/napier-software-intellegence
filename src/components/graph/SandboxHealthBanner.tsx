import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

type Health = {
  ok: boolean;
  stage?: string;
  status?: number;
  error?: string;
  errorCode?: string;
  targetHost?: string;
  configured?: boolean;
  sandbox?: { clis?: Record<string, boolean> };
};

const AGENT_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  gemini: "Gemini CLI",
  qwen: "Qwen Code",
  opencode: "OpenCode",
};

const BRIDGE_KEY = "napier.bridgeUrl";

export function readLocalBridgeUrl(): string {
  try { return localStorage.getItem(BRIDGE_KEY) ?? ""; } catch { return ""; }
}
export function saveLocalBridgeUrl(value: string) {
  try {
    const v = value.trim();
    if (v) localStorage.setItem(BRIDGE_KEY, v);
    else localStorage.removeItem(BRIDGE_KEY);
  } catch { /* ignore */ }
}

export function SandboxHealthBanner({ minimal = false }: { minimal?: boolean }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [bridgeUrl, setBridgeUrl] = useState("");
  const [showBridge, setShowBridge] = useState(false);

  const load = async (probe?: string) => {
    setLoading(true);
    try {
      const q = probe ? `?url=${encodeURIComponent(probe)}` : "";
      const res = await fetch(`/api/sandbox/health${q}`, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as Health | null;
      setHealth(data ?? { ok: false, error: `Health check returned HTTP ${res.status}.`, status: res.status });
    } catch (e) {
      setHealth({ ok: false, error: e instanceof Error ? e.message : "Health check failed." });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { setBridgeUrl(readLocalBridgeUrl()); void load(); }, []);

  const unhealthy = !loading && health && !health.ok;
  const ok = !loading && health?.ok;
  const clis = ok ? health?.sandbox?.clis : undefined;
  const missingClis = clis
    ? Object.entries(clis).filter(([, found]) => !found).map(([agent]) => AGENT_LABELS[agent] ?? agent)
    : [];

  if (minimal && ok && !missingClis.length && !showBridge) {
    return null;
  }

  return (
    <div className={cn("text-[11px]", minimal && "text-muted-foreground/80")}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        {loading ? (
          <Loader2 className="text-muted-foreground size-3.5 shrink-0 animate-spin" />
        ) : (
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              ok ? "bg-emerald-500/80" : unhealthy ? "bg-amber-400" : "bg-muted-foreground/50",
            )}
          />
        )}
        <span className={cn("font-medium", minimal ? "text-muted-foreground" : "text-foreground/90")}>Sandbox</span>
        {loading ? <span className="text-muted-foreground">Checking…</span>
          : ok ? <span className="text-muted-foreground">Connected{!minimal && health?.targetHost ? ` (${health.targetHost})` : ""}{missingClis.length ? `. ${missingClis.join(", ")} missing on host.` : ""}</span>
          : <span className="text-muted-foreground">{health?.error || "Sandbox is not reachable."}</span>}
        <span className="ml-auto inline-flex items-center gap-3">
          <button type="button" onClick={() => void load()} className="text-muted-foreground/70 hover:text-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline">
            <RefreshCw className="size-3" /> Check
          </button>
          <button type="button" onClick={() => setShowBridge((v) => !v)} className="text-muted-foreground/70 hover:text-foreground underline-offset-4 hover:underline">
            {showBridge ? "Hide bridge" : "Bridge URL"}
          </button>
        </span>
      </div>
      {unhealthy && (
        <p className="text-muted-foreground mt-2.5 border-l border-amber-400/40 pl-3 leading-relaxed">
          {health?.stage === "dns_or_proxy"
            ? "Fix: set NAPIER_SANDBOX_URL to a reachable sandbox/bridge (or a tunnel URL like https://<name>.trycloudflare.com), then redeploy / retry. Error 1016 means the hostname does not resolve."
            : health?.stage === "not_configured"
              ? "Fix: run `wrangler secret put NAPIER_SANDBOX_URL` and `wrangler secret put NAPIER_SANDBOX_KEY` with your sandbox server URL/key, then redeploy."
              : health?.stage === "auth"
                ? "Fix: make sure NAPIER_SANDBOX_KEY matches the sandbox server's SANDBOX_SHARED_SECRET."
                : "Start the sandbox server and make sure NAPIER_SANDBOX_URL points to it."}
        </p>
      )}
      {showBridge && (
        <div className="mt-3 flex flex-wrap items-end gap-x-3 gap-y-2">
          <label className="flex min-w-[260px] flex-1 flex-col gap-1">
            <span className="text-muted-foreground text-[10px] tracking-wide">Local/tunnel bridge URL (optional)</span>
            <input
              value={bridgeUrl}
              onChange={(e) => setBridgeUrl(e.target.value)}
              placeholder="https://your-tunnel.trycloudflare.com"
              className="border-border/70 focus:border-primary/60 bg-transparent text-foreground border-b py-1.5 text-[11px] outline-none transition-colors"
            />
          </label>
          <button
            type="button"
            onClick={() => { saveLocalBridgeUrl(bridgeUrl); void load(bridgeUrl || undefined); }}
            className="text-primary py-1.5 text-[11px] font-medium underline-offset-4 hover:underline"
          >
            Save & test
          </button>
          <span className="text-muted-foreground/80 basis-full text-[10px] leading-relaxed">Use a public tunnel URL (https://...) to your sandbox/bridge. Then set NAPIER_SANDBOX_URL + NAPIER_SANDBOX_KEY on the server to that same bridge. localhost works only when running Napier locally.</span>
        </div>
      )}
    </div>
  );
}
