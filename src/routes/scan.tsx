import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Copy, Play, ShieldAlert, X } from "lucide-react";

export const Route = createFileRoute("/scan")({
  head: () => ({ meta: [{ title: "Scan any file for bugs — Napier" }] }),
  component: ScanPage,
});

type Finding = {
  rule: string;
  severity: string;
  path: string;
  line: number;
  endLine?: number;
  snippet?: string;
  evidence?: string;
  fix?: string;
};

type ScanResult = {
  ok: boolean;
  findings?: Finding[];
  error?: string;
};

function ScanPage() {
  const [path, setPath] = useState("");
  const [source, setSource] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [loading, setLoading] = useState(false);

  const runScan = async () => {
    if (!path || !source.trim()) return;
    setLoading(true);
    setResult(null);
    try {
      const response = await fetch("/api/self/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, source }),
      });
      const body = (await response.json()) as ScanResult;
      if (!response.ok) throw new Error(body.error ?? "Scan failed.");
      setResult(body);
    } catch (error) {
      setResult({ ok: false, error: error instanceof Error ? error.message : "Scan failed." });
    } finally {
      setLoading(false);
    }
  };

  const copyResult = () => {
    if (!result) return;
    void navigator.clipboard?.writeText(JSON.stringify(result, null, 2));
  };

  return (
    <main className="bg-background text-foreground min-h-screen">
      <header className="border-border sticky top-0 z-20 flex items-center justify-between border-b px-4 py-3 backdrop-blur sm:px-6">
        <Link to="/" className="text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" />
        </Link>
        <span className="font-mono text-sm font-semibold tracking-normal">Napier / Scan</span>
      </header>

      <section className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <p className="text-primary font-mono text-[10px] font-semibold tracking-normal">
          Public scan
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Scan any file for real bugs
        </h1>
        <p className="text-muted-foreground mt-3 max-w-2xl text-sm leading-relaxed">
          Paste a file path and its source. Napier runs real detection rules — no AI key, no
          invented findings, no placeholder scores. Every finding points to an exact line and
          carries the evidence that produced it.
        </p>

        <div className="border-border bg-card/50 mt-8 rounded-2xl border p-5 sm:p-8">
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-6">
            <div>
              <label className="text-[10px] font-semibold text-muted-foreground tracking-wide block mb-2">
                File path
              </label>
              <input
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="src/lib/util.ts"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-mono focus:border-primary"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={runScan}
                disabled={loading}
                className="bg-primary text-primary-foreground flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold disabled:opacity-60"
              >
                <Play className="size-4" /> Scan
              </button>
            </div>
          </div>
          <div className="mt-4">
            <label className="text-[10px] font-semibold text-muted-foreground tracking-wide block mb-2">
              Source code
            </label>
            <textarea
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="export function add(a: number, b: number) { return a + b; }"
              rows={8}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-mono focus:border-primary"
            />
          </div>
        </div>

        {loading && (
          <p className="mt-6 text-muted-foreground text-sm font-mono">Scanning…</p>
        )}

        {result && !loading && result.ok && result.findings && result.findings.length > 0 && (
          <div className="mt-8">
            <div className="flex items-center gap-2 mb-3">
              <ShieldAlert className="size-5 text-destructive" />
              <span className="text-sm font-semibold text-destructive">
                {result.findings.length} finding{result.findings.length === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                onClick={copyResult}
                className="ml-auto text-[10px] text-muted-foreground hover:text-foreground underline"
              >
                <Copy className="size-3.5" /> Copy JSON
              </button>
            </div>
            <div className="border-border rounded-xl border divide-y divide-border">
              {result.findings.map((finding, i) => (
                <div key={i} className="p-4 sm:p-5">
                  <div className="flex items-center gap-2 mb-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        finding.severity === "critical" || finding.severity === "high"
                          ? "bg-destructive/10 text-destructive border border-destructive/20"
                          : "bg-primary/10 text-primary border border-primary/20"
                      }`}
                    >
                      {finding.severity}
                    </span>
                    <span className="text-xs font-mono text-muted-foreground">{finding.rule}</span>
                  </div>
                  <p className="text-sm font-mono text-foreground mb-2 truncate">
                    {finding.path}:{finding.line}
                  </p>
                  {finding.snippet && (
                    <pre className="bg-surface border border-border rounded-lg p-3 text-xs font-mono overflow-x-auto mb-3">
                      {finding.snippet}
                    </pre>
                  )}
                  {finding.evidence && (
                    <p className="text-[10px] text-muted-foreground mb-3">{finding.evidence}</p>
                  )}
                  {finding.fix && (
                    <div className="bg-positive/10 border border-positive/20 rounded-lg p-3">
                      <p className="text-[10px] font-semibold text-positive mb-1">Deterministic fix</p>
                      <pre className="text-xs font-mono text-foreground">{finding.fix}</pre>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {result && !loading && result.ok && result.findings && result.findings.length === 0 && (
          <div className="mt-8 border-border bg-positive/10 rounded-xl border p-6 text-center">
            <span className="text-[10px] font-semibold text-positive">No findings</span>
            <p className="mt-1 text-sm text-muted-foreground">
              The file passed all detection rules. No real bugs detected.
            </p>
          </div>
        )}

        {result && !loading && result.error && (
          <div className="mt-8 border-border bg-destructive/10 rounded-xl border p-6">
            <p className="text-sm text-destructive">{result.error}</p>
          </div>
        )}
      </section>
    </main>
  );
}
