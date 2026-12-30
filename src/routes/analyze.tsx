import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Copy, Play, ShieldAlert, X } from "lucide-react";

export const Route = createFileRoute("/analyze")({
  head: () => ({ meta: [{ title: "Analyze any repository — Napier" }] }),
  component: AnalyzePage,
});

type AnalyzeResult = {
  ok: boolean;
  repository?: string;
  filesAnalyzed?: number;
  services?: number;
  dependencyCycles?: number;
  errors?: number;
  lessons?: number;
  error?: string;
};

function AnalyzePage() {
  const [repository, setRepository] = useState("");
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [loading, setLoading] = useState(false);

  const runAnalyze = async () => {
    setLoading(true);
    setResult(null);
    try {
      const response = await fetch("/api/self/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repositoryFullName: repository || undefined }),
      });
      const body = (await response.json()) as AnalyzeResult;
      if (!response.ok) throw new Error(body.error ?? "Analysis failed.");
      setResult(body);
    } catch (error) {
      setResult({ ok: false, error: error instanceof Error ? error.message : "Analysis failed." });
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
        <span className="font-mono text-sm font-semibold tracking-normal">Napier / Analyze</span>
      </header>

      <section className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <p className="text-primary font-mono text-[10px] font-semibold tracking-normal">
          Public analysis
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          Analyze any repository
        </h1>
        <p className="text-muted-foreground mt-3 max-w-2xl text-sm leading-relaxed">
          Run Napier's own analysis engine over any public GitHub repository. The numbers are
          measured from real source — not invented, not placeholder scores. Leave the repository
          blank to analyze Napier itself.
        </p>

        <div className="border-border bg-card/50 mt-8 rounded-2xl border p-5 sm:p-8">
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-6">
            <div>
              <label className="text-[10px] font-semibold text-muted-foreground tracking-wide block mb-2">
                Repository (owner/name)
              </label>
              <input
                value={repository}
                onChange={(e) => setRepository(e.target.value)}
                placeholder="shuzalniraula-web/napier-software-intellegence"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs font-mono focus:border-primary"
              />
              <p className="text-[10px] text-muted-foreground mt-1">
                Leave blank to analyze Napier itself.
              </p>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={runAnalyze}
                disabled={loading}
                className="bg-primary text-primary-foreground flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold disabled:opacity-60"
              >
                <Play className="size-4" /> Analyze
              </button>
            </div>
          </div>
        </div>

        {loading && (
          <p className="mt-6 text-muted-foreground text-sm font-mono">Analyzing…</p>
        )}

        {result && !loading && result.ok && (
          <div className="mt-8">
            <div className="flex items-center gap-2 mb-3">
              <ShieldAlert className="size-5 text-primary" />
              <span className="text-sm font-semibold">
                Analysis:{" "}
                <span className="font-mono text-primary">{result.repository ?? "Napier"}</span>
              </span>
              <button
                type="button"
                onClick={copyResult}
                className="ml-auto text-[10px] text-muted-foreground hover:text-foreground underline"
              >
                <Copy className="size-3.5" /> Copy JSON
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[["Files analyzed", result.filesAnalyzed ?? "—"], ["Services", result.services ?? "—"], ["Dependency cycles", result.dependencyCycles ?? "—"], ["Errors", result.errors ?? "—"]].map(([label, value]) => (
                <div key={label} className="border-border rounded-xl border p-4">
                  <p className="text-[10px] font-semibold text-muted-foreground">{label}</p>
                  <p className="mt-1 text-lg font-mono font-semibold">{value}</p>
                </div>
              ))}
            </div>
            {result.lessons !== undefined && (
              <div className="mt-4 border-border rounded-xl border p-4">
                <p className="text-[10px] font-semibold text-muted-foreground">Lessons learned</p>
                <p className="mt-1 text-lg font-mono font-semibold">{result.lessons}</p>
              </div>
            )}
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
