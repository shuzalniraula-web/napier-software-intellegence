import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { CopyButton } from "@/components/mcp/CodeBlock";
import { CONNECTOR_CATALOG, CONNECTOR_CATEGORIES } from "@/lib/connectors/catalog";

type Status = {
  configured: { slack: boolean; jira: boolean; gmail: boolean };
  slack: { label: string; channel: string } | null;
  jira: { label: string; url: string } | null;
  gmail: { label: string } | null;
  tokens?: Record<string, { label: string } | null>;
};
type Issue = { key: string; summary: string; status: string };
type Analysis = { key: string; summary: string; lines: string[]; commented: boolean };

const button =
  "border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 rounded-lg border px-4 py-2 text-xs font-semibold disabled:opacity-60";
const quiet =
  "border-border bg-surface text-foreground hover:bg-surface-2 rounded-lg border px-4 py-2 text-xs font-semibold disabled:opacity-60";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(body?.error ?? "Something went wrong. Please try again.");
  return body as T;
}

/**
 * Slack and Jira connections. Slack: Napier answers "/Napier impact <file>" in a channel and can
 * post an impact report. Jira: analyze a ticket against the repository and comment the result
 * on the ticket. Everything shown comes from the real repository analysis.
 */
export function ConnectorsPanel({
  open,
  onClose,
  message,
}: {
  open: boolean;
  onClose: () => void;
  message?: string | null;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogCategory, setCatalogCategory] = useState<string>("All");
  const [openProvider, setOpenProvider] = useState<string | null>(null);
  const [tokenValues, setTokenValues] = useState<Record<string, Record<string, string>>>({});
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [ticket, setTicket] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await api<Status>("/api/integrations/connectors"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load connections.");
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const failed = Boolean(message && /failed/i.test(message));
    setError(failed ? message! : null);
    setNotice(!failed && message ? message : null);
    void load();
  }, [open, load, message]);

  useEffect(() => {
    if (!open || !status?.jira) return;
    api<{ issues: Issue[] }>("/api/integrations/jira/issues")
      .then((data) => setIssues(data.issues))
      .catch((err: Error) => setError(err.message));
  }, [open, status?.jira]);

  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  };

  const disconnect = (kind: "slack" | "jira" | "gmail") =>
    run(`disconnect-${kind}`, async () => {
      await api(`/api/integrations/connectors?kind=${kind}`, { method: "DELETE" });
      if (kind === "jira") {
        setIssues(null);
        setAnalysis(null);
      }
      await load();
    });

  const post = () =>
    run("post", async () => {
      const result = await api<{ channel: string }>("/api/integrations/slack/notify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query }),
      });
      setNotice(`Posted to ${result.channel || "your Slack channel"}.`);
    });

  const analyze = (key: string, comment: boolean) =>
    run(`jira-${comment ? "comment" : "analyze"}`, async () => {
      const result = await api<Analysis>("/api/integrations/jira/issues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key, comment }),
      });
      setAnalysis(result);
      if (result.commented) setNotice(`Commented on ${result.key} in Jira.`);
    });

  const connectToken = (provider: string, name: string) =>
    run(`catalog-${provider}`, async () => {
      const result = await api<{ label: string }>("/api/integrations/catalog", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, values: tokenValues[provider] ?? {} }),
      });
      setNotice(`${name} connected — ${result.label}. Verified against ${name}'s API and stored encrypted.`);
      setOpenProvider(null);
      setTokenValues((current) => ({ ...current, [provider]: {} }));
      await load();
    });

  const disconnectToken = (provider: string, name: string) =>
    run(`catalog-disconnect-${provider}`, async () => {
      await api(`/api/integrations/catalog?provider=${provider}`, { method: "DELETE" });
      setNotice(`${name} disconnected. Its stored credential was deleted.`);
      await load();
    });

  const visibleCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return CONNECTOR_CATALOG.filter((entry) => {
      if (catalogCategory !== "All" && entry.category !== catalogCategory) return false;
      if (!q) return true;
      return `${entry.name} ${entry.category} ${entry.blurb}`.toLowerCase().includes(q);
    });
  }, [catalogQuery, catalogCategory]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto">
        <div className="space-y-5">
          <div>
            <p className="text-primary font-mono text-[10px] tracking-normal">
              Connectors
            </p>
            <h2 className="mt-1 text-lg font-semibold">Work where your team already works</h2>
            <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
              Ask Napier from Slack what a change will break, and let it analyze Jira tickets against
              your code and comment the result back.
            </p>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-400">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-xs text-emerald-400">
              {notice}
            </p>
          )}
          {!status && !error && <p className="text-muted-foreground text-xs">Loading…</p>}

          {status && (
            <>
              <section className="border-border space-y-3 rounded-xl border p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">Slack</h3>
                    <p className="text-muted-foreground text-xs">
                      {status.slack
                        ? `Connected to ${status.slack.label}${status.slack.channel ? ` · posts to ${status.slack.channel}` : ""}`
                        : "Use /Napier in a channel and get impact reports posted for you."}
                    </p>
                  </div>
                  {status.slack ? (
                    <button
                      className={quiet}
                      disabled={busy !== null}
                      onClick={() => void disconnect("slack")}
                    >
                      Disconnect
                    </button>
                  ) : status.configured.slack ? (
                    <a className={button} href="/api/integrations/slack/start">
                      Connect Slack
                    </a>
                  ) : (
                    <span className="text-muted-foreground text-xs">Not set up on this server</span>
                  )}
                </div>
                {status.slack && (
                  <div className="space-y-2">
                    <p className="text-muted-foreground text-xs">
                      In Slack, try{" "}
                      <span className="text-foreground font-mono">
                        /Napier impact src/lib/auth.ts
                      </span>{" "}
                      or <span className="text-foreground font-mono">/Napier overview</span>. Or post
                      a report now:
                    </p>
                    <div className="flex gap-2">
                      <label className="sr-only" htmlFor="slack-query">
                        File, folder or description
                      </label>
                      <input
                        id="slack-query"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="File, folder or description"
                        className="border-border bg-surface min-w-0 flex-1 rounded-lg border px-3 py-2 text-xs"
                      />
                      <button
                        className={button}
                        disabled={busy !== null || !query.trim()}
                        onClick={() => void post()}
                      >
                        {busy === "post" ? "Posting…" : "Post impact"}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="border-border space-y-3 rounded-xl border p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">Jira</h3>
                    <p className="text-muted-foreground text-xs">
                      {status.jira
                        ? `Connected to ${status.jira.label}`
                        : "Analyze a ticket against your code and comment what it touches."}
                    </p>
                  </div>
                  {status.jira ? (
                    <button
                      className={quiet}
                      disabled={busy !== null}
                      onClick={() => void disconnect("jira")}
                    >
                      Disconnect
                    </button>
                  ) : status.configured.jira ? (
                    <a className={button} href="/api/integrations/jira/start">
                      Connect Jira
                    </a>
                  ) : (
                    <span className="text-muted-foreground text-xs">Not set up on this server</span>
                  )}
                </div>
                {status.jira && (
                  <div className="space-y-3">
                    <div className="flex gap-2">
                      <label className="sr-only" htmlFor="jira-ticket">
                        Ticket key
                      </label>
                      <input
                        id="jira-ticket"
                        value={ticket}
                        onChange={(event) => setTicket(event.target.value.toUpperCase())}
                        placeholder="Ticket key, e.g. ABC-123"
                        className="border-border bg-surface min-w-0 flex-1 rounded-lg border px-3 py-2 text-xs"
                      />
                      <button
                        className={quiet}
                        disabled={busy !== null || !ticket.trim()}
                        onClick={() => void analyze(ticket.trim(), false)}
                      >
                        Analyze
                      </button>
                    </div>
                    {issues && issues.length > 0 && (
                      <ul className="border-border max-h-40 divide-y overflow-y-auto rounded-lg border text-xs">
                        {issues.map((issue) => (
                          <li key={issue.key}>
                            <button
                              className="hover:bg-surface-2 flex w-full items-center gap-2 px-3 py-2 text-left"
                              onClick={() => {
                                setTicket(issue.key);
                                void analyze(issue.key, false);
                              }}
                            >
                              <span className="text-primary font-mono">{issue.key}</span>
                              <span className="min-w-0 flex-1 truncate">{issue.summary}</span>
                              <span className="text-muted-foreground">{issue.status}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {issues && issues.length === 0 && (
                      <p className="text-muted-foreground text-xs">
                        No tickets were updated in the last 60 days.
                      </p>
                    )}
                    {analysis && (
                      <div className="bg-surface border-border space-y-2 rounded-lg border p-3">
                        <p className="text-xs font-semibold">
                          {analysis.key}: {analysis.summary}
                        </p>
                        {analysis.lines.map((line, index) => (
                          <p key={index} className="text-muted-foreground text-xs leading-relaxed">
                            {line}
                          </p>
                        ))}
                        {!analysis.commented && (
                          <button
                            className={button}
                            disabled={busy !== null}
                            onClick={() => void analyze(analysis.key, true)}
                          >
                            {busy === "jira-comment" ? "Commenting…" : "Comment this on the ticket"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
              <section className="border-border space-y-3 rounded-xl border p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">Gmail</h3>
                    <p className="text-muted-foreground text-xs">
                      {status.gmail
                        ? `Connected as ${status.gmail.label}. Read-only email evidence appears in the company graph.`
                        : "Bring read-only Gmail evidence into the team workspace graph."}
                    </p>
                  </div>
                  {status.gmail ? (
                    <button
                      className={quiet}
                      disabled={busy !== null}
                      onClick={() => void disconnect("gmail")}
                    >
                      Disconnect
                    </button>
                  ) : status.configured.gmail ? (
                    <a className={button} href="/api/integrations/gmail/start">
                      Connect Gmail
                    </a>
                  ) : (
                    <span className="text-muted-foreground text-xs">Not set up on this server</span>
                  )}
                </div>
              </section>

              <section className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold">More ways to connect</h3>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                    {CONNECTOR_CATALOG.length} game-changers for Napier.{" "}
                    <span className="text-foreground">API token</span> connectors are verified against
                    the provider&apos;s real API and stored encrypted.{" "}
                    <span className="text-foreground">MCP</span> entries connect your agent directly
                    to the vendor&apos;s official MCP server — copy the config into Claude Code,
                    Codex or Cursor. <span className="text-foreground">Guide</span> entries link the
                    vendor&apos;s own setup docs.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={catalogQuery}
                    onChange={(event) => setCatalogQuery(event.target.value)}
                    placeholder="Search integrations…"
                    aria-label="Search integrations"
                    className="border-border bg-surface min-w-[180px] flex-1 rounded-lg border px-3 py-2 text-xs"
                  />
                  <div className="flex flex-wrap gap-1">
                    {["All", ...CONNECTOR_CATEGORIES].map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCatalogCategory(cat)}
                        className={
                          catalogCategory === cat
                            ? "border-primary/50 bg-primary/10 text-primary rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                            : "border-border bg-surface text-muted-foreground hover:text-foreground rounded-full border px-2.5 py-1 text-[11px]"
                        }
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {visibleCatalog.map((entry) => {
                    const connected = status.tokens?.[entry.id] ?? null;
                    const isOpen = openProvider === entry.id;
                    const snippet =
                      entry.connect.type === "mcp"
                        ? entry.connect.url
                          ? JSON.stringify(
                              { mcpServers: { [entry.id]: { url: entry.connect.url } } },
                              null,
                              2,
                            )
                          : "npx -y @bytebase/dbhub --dsn \"postgres://USER:PASSWORD@HOST:5432/DB?sslmode=disable\""
                        : "";
                    return (
                      <article
                        key={entry.id}
                        className="border-border bg-surface/60 space-y-2 rounded-xl border p-3"
                      >
                        <div className="flex items-baseline gap-2">
                          <h4 className="text-[13px] font-semibold">{entry.name}</h4>
                          <span className="text-muted-foreground text-[9px] font-semibold tracking-wide uppercase">
                            {entry.category}
                          </span>
                          {connected && (
                            <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                              <span className="size-1.5 rounded-full bg-emerald-400" /> Connected
                            </span>
                          )}
                        </div>
                        <p className="text-muted-foreground text-[11px] leading-relaxed">{entry.blurb}</p>
                        {entry.connect.type === "token" && connected && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground truncate text-[11px]">{connected.label}</span>
                            <button
                              className={quiet}
                              disabled={busy !== null}
                              onClick={() => void disconnectToken(entry.id, entry.name)}
                            >
                              Disconnect
                            </button>
                          </div>
                        )}
                        {entry.connect.type === "token" && !connected && (
                          <>
                            {!isOpen ? (
                              <button className={button} onClick={() => setOpenProvider(entry.id)}>
                                Connect {entry.name}
                              </button>
                            ) : (
                              <div className="space-y-2">
                                {entry.connect.fields.map((field) => (
                                  <label key={field.name} className="block">
                                    <span className="text-muted-foreground text-[10px] font-medium">
                                      {field.label}
                                      {field.required ? " *" : ""}
                                    </span>
                                    <input
                                      type="password"
                                      autoComplete="off"
                                      value={tokenValues[entry.id]?.[field.name] ?? ""}
                                      onChange={(event) =>
                                        setTokenValues((current) => ({
                                          ...current,
                                          [entry.id]: {
                                            ...(current[entry.id] ?? {}),
                                            [field.name]: event.target.value,
                                          },
                                        }))
                                      }
                                      placeholder={field.placeholder}
                                      className="border-border bg-background mt-0.5 w-full rounded-lg border px-2.5 py-1.5 font-mono text-[11px]"
                                    />
                                    {field.hint && (
                                      <span className="text-muted-foreground mt-0.5 block text-[10px]">{field.hint}</span>
                                    )}
                                  </label>
                                ))}
                                <div className="flex gap-2">
                                  <button
                                    className={button}
                                    disabled={
                                      busy !== null ||
                                      entry.connect.fields.some(
                                        (f) => f.required && !(tokenValues[entry.id]?.[f.name] ?? "").trim(),
                                      )
                                    }
                                    onClick={() => void connectToken(entry.id, entry.name)}
                                  >
                                    {busy === `catalog-${entry.id}` ? "Verifying…" : `Verify + connect ${entry.name}`}
                                  </button>
                                  <button className={quiet} onClick={() => setOpenProvider(null)}>
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                        {entry.connect.type === "mcp" && (
                          <div className="space-y-1.5">
                            <CopyButton text={snippet} label="Copy MCP config" />
                            {entry.connect.note && (
                              <p className="text-muted-foreground text-[10px] leading-relaxed">{entry.connect.note}</p>
                            )}
                          </div>
                        )}
                        {entry.connect.type === "docs" && (
                          <a
                            className="text-primary inline-block text-[11px] font-medium underline-offset-4 hover:underline"
                            href={entry.connect.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open setup guide ↗
                          </a>
                        )}
                      </article>
                    );
                  })}
                </div>
                {visibleCatalog.length === 0 && (
                  <p className="text-muted-foreground text-xs">No integrations match that search.</p>
                )}
              </section>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
