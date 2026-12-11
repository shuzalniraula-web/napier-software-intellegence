import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowLeft, Github, KeyRound } from "lucide-react";

/**
 * Alternative GitHub connection for environments where the OAuth App is not
 * available. The token goes straight to a server route that verifies it with
 * GitHub and sets an HttpOnly, Secure, SameSite cookie — it is never stored in
 * browser storage and never appears in a URL.
 */
export const Route = createFileRoute("/connect")({
  head: () => ({
    meta: [
      { title: "Connect GitHub with a token — Napier" },
      {
        name: "description",
        content:
          "Connect a GitHub personal access token. The token is verified with GitHub and stored only in an HttpOnly cookie.",
      },
    ],
  }),
  component: ConnectPage,
});

function ConnectPage() {
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/integrations/github/token-connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: token.trim() }),
      });
      const data = (await response.json()) as { error?: string; login?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not connect that token.");
      setToken("");
      window.location.assign("/graph");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Connection failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="bg-background text-foreground min-h-screen">
      <header className="border-border flex items-center gap-3 border-b px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={() => void navigate({ to: "/graph" })}
          className="text-muted-foreground inline-flex items-center gap-1 text-xs hover:text-foreground"
        >
          <ArrowLeft className="size-3" /> Graph
        </button>
        <span className="text-[13px] font-semibold">Napier</span>
      </header>

      <div className="mx-auto w-full max-w-md px-4 py-12">
        <div className="border-border bg-card/60 rounded-2xl border p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="text-primary size-4" />
            <h1 className="text-lg font-semibold">Connect with a token</h1>
          </div>
          <p className="text-muted-foreground mt-2 text-[12px] leading-relaxed">
            If the GitHub App is not available here, paste a personal access token. Napier verifies
            it with GitHub and keeps it in an HttpOnly cookie — never in local storage, never in a
            URL.
          </p>
          <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-3">
            <label className="block text-[11px] font-medium">
              Personal access token
              <input
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="ghp_…"
                autoComplete="off"
                className="border-border bg-background mt-1.5 w-full rounded-lg border px-3 py-2.5 font-mono text-xs outline-none focus:border-primary"
              />
            </label>
            {error && (
              <p role="alert" className="text-[11px] text-rose-400">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || !token.trim()}
              className="bg-primary text-primary-foreground inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold disabled:opacity-50"
            >
              <Github className="size-3.5" /> {busy ? "Verifying…" : "Connect"}
            </button>
          </form>
          <p className="text-muted-foreground mt-4 flex items-center gap-1.5 text-[10px]">
            Prefer the standard flow?{" "}
            <a href="/api/integrations/github/start" className="text-primary hover:underline">
              Connect with GitHub App →
            </a>
          </p>
        </div>
      </div>
    </main>
  );
}