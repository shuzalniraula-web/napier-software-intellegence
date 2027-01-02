import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { bouncyOverlay } from "@/lib/motion";
import {
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import {
  fetchKeyStatus,
  localListModels,
  localTestProvider,
  clearLocalKey,
  readLocalKey,
  writeLocalKey,
  type KeyStatus,
} from "@/lib/ai-client";
import { PROVIDER_GROUPS, getProvider, resolveProviderId, searchProviders } from "@/lib/providers";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

const EMPTY_STATUS: KeyStatus = { configured: false, provider: null, last4: null };
type SettingsSection = "ai" | "account" | "about";

export function ApiSettingsListener() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<KeyStatus>(EMPTY_STATUS);

  useEffect(() => {
    const handler = () => {
      void fetchKeyStatus({ force: true }).then((next) => {
        setStatus(next);
        setOpen(true);
      });
    };
    window.addEventListener("Napier:open-api-settings", handler);
    return () => window.removeEventListener("Napier:open-api-settings", handler);
  }, []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && <ApiSettingsDialog status={status} onStatus={setStatus} onClose={() => setOpen(false)} />}
    </AnimatePresence>,
    document.body,
  );
}

export function ApiSettingsButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<KeyStatus>(EMPTY_STATUS);

  useEffect(() => {
    void fetchKeyStatus().then(setStatus);
    const handler = () => setOpen(true);
    window.addEventListener("Napier:open-api-settings", handler);
    const refresh = () => void fetchKeyStatus({ force: true }).then(setStatus);
    window.addEventListener("Napier:api-key-updated", refresh);
    return () => {
      window.removeEventListener("Napier:open-api-settings", handler);
      window.removeEventListener("Napier:api-key-updated", refresh);
    };
  }, []);

  const connected = getProvider(resolveProviderId(status.provider));

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={cn(
          "border-border bg-surface hover:border-primary/40 flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
          className,
        )}
      >
        <KeyRound className="size-3.5" />
        AI Providers
        <span className={cn("ml-1 size-1.5 rounded-full", status.configured ? "bg-primary glow-ring" : "bg-muted-foreground/50")} />
      </button>
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && <ApiSettingsDialog status={status} onStatus={setStatus} onClose={() => setOpen(false)} />}
          </AnimatePresence>,
          document.body,
        )}
      <span className="sr-only">{connected ? `${connected.label} connected` : ""}</span>
    </>
  );
}

function ApiSettingsDialog({
  status,
  onStatus,
  onClose,
}: {
  status: KeyStatus;
  onStatus: (s: KeyStatus) => void;
  onClose: () => void;
}) {
  const [section, setSection] = useState<SettingsSection>("ai");

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const sections: Array<{ id: SettingsSection; label: string; icon: typeof KeyRound; hint: string }> = [
    { id: "ai", label: "AI provider", icon: KeyRound, hint: "Model and key" },
    { id: "account", label: "Account & plan", icon: UserRound, hint: "Sign-in and billing" },
    { id: "about", label: "About", icon: Info, hint: "Links and legal" },
  ];

  return (
    <motion.div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      variants={bouncyOverlay}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      <motion.div
        onClick={(event) => event.stopPropagation()}
        className="premium-panel Napier-surface flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl"
        variants={bouncyOverlay}
      >
        <div className="border-border flex items-start justify-between gap-4 border-b px-6 py-5">
          <div>
            <p className="text-primary text-[10px] font-mono tracking-normal">Workspace settings</p>
            <h2 className="mt-1 text-lg font-semibold">Settings</h2>
            <p className="text-muted-foreground mt-1 text-xs">
              Manage your AI provider, account, and plan. Changes are saved to your account or this browser where noted.
            </p>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground text-sm" aria-label="Close">✕</button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav className="border-border border-b p-3 md:w-56 md:border-b-0 md:border-r">
            <div className="space-y-1">
              {sections.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setSection(item.id)}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                      active ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-surface-2/70 hover:text-foreground",
                    )}
                  >
                    <Icon className={cn("mt-0.5 size-4 shrink-0", active ? "text-primary" : "")} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{item.label}</span>
                      <span className="block text-[11px] opacity-80">{item.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto p-6">
            {section === "ai" && <AiProviderSettings status={status} onStatus={onStatus} />}
            {section === "account" && <AccountSettings />}
            {section === "about" && <AboutSettings />}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function Row({ label, value, action }: { label: string; value: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <div className="text-muted-foreground mt-0.5 text-xs">{value}</div>
      </div>
      {action}
    </div>
  );
}

function LinkButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="border-border hover:border-primary/40 hover:text-primary inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors">
      {children}
      <ExternalLink className="size-3.5" />
    </a>
  );
}

function AccountSettings() {
  const [email, setEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        setEmail(data.session?.user?.email ?? null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  const signOut = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await supabase.auth.signOut();
      setEmail(null);
      setMessage("Signed out. Refresh or go to Start to sign in again.");
    } catch {
      setMessage("Could not sign out. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-primary text-[10px] font-mono tracking-normal">Account</p>
        <h3 className="mt-1 text-base font-semibold">Account &amp; plan</h3>
        <p className="text-muted-foreground mt-1 text-xs">Manage your sign-in and billing from here.</p>
      </div>

      <div className="rounded-xl border border-border bg-surface/30 px-4">
        <Row
          label="Signed in as"
          value={loading ? "Checking session…" : email ?? "Not signed in"}
          action={email ? (
            <button onClick={signOut} disabled={busy} className="border-border hover:border-primary/40 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40">
              <LogOut className="size-3.5" /> {busy ? "Signing out…" : "Sign out"}
            </button>
          ) : (
            <LinkButton href="/start">Go to Start</LinkButton>
          )}
        />
        <Row label="Plan & membership" value="View plans, upgrade, or manage your subscription." action={<LinkButton href="/membership">Membership</LinkButton>} />
        <Row label="Billing" value="Manage payment method and invoices in the billing portal." action={<LinkButton href="/account/billing">Billing</LinkButton>} />
        <Row label="Welcome" value="Return to the welcome page." action={<LinkButton href="/welcome">Open</LinkButton>} />
      </div>

      {message && <p className="text-muted-foreground text-xs">{message}</p>}

      <p className="text-muted-foreground text-[11px] leading-relaxed">
        Security note: your AI provider key is saved to your account (or kept in this browser for local runtimes). Never share it in screenshots or chats.
      </p>
    </div>
  );
}

function AboutSettings() {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-primary text-[10px] font-mono tracking-normal">About</p>
        <h3 className="mt-1 text-base font-semibold">Napier</h3>
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
          Napier maps your codebase, shows real dependencies and impact, and keeps evidence-backed memory for every change.
        </p>
      </div>

      <div className="rounded-xl border border-border bg-surface/30 px-4">
        <Row label="MCP setup" value="Connect Napier to your editor/agent via MCP." action={<LinkButton href="/mcp">Open MCP</LinkButton>} />
        <Row label="Documentation" value="Product and setup docs." action={<LinkButton href="https://github.com/shuzalniraula-web/napier-software-intellegence">GitHub</LinkButton>} />
        <Row label="Terms" value="Terms of service." action={<LinkButton href="/terms">View</LinkButton>} />
        <Row label="Privacy" value="Privacy policy." action={<LinkButton href="/privacy">View</LinkButton>} />
        <Row label="Refund policy" value="Refund and cancellation terms." action={<LinkButton href="/refund">View</LinkButton>} />
      </div>

      <div className="rounded-xl border border-border bg-surface/30 p-4">
        <p className="text-sm font-medium">What settings do</p>
        <ul className="text-muted-foreground mt-2 space-y-1.5 text-xs leading-relaxed">
          <li>• <span className="text-foreground">AI provider</span> controls which model Napier uses for Ask Napier / Co Work.</li>
          <li>• <span className="text-foreground">Account &amp; plan</span> controls sign-in and billing.</li>
          <li>• Graph/repo data comes from your connected GitHub repository and its real analysis snapshot.</li>
        </ul>
      </div>
    </div>
  );
}

function AiProviderSettings({ status, onStatus }: { status: KeyStatus; onStatus: (s: KeyStatus) => void }) {
  const configuredId = resolveProviderId(status.provider);
  const initialId = configuredId ?? "openai";
  const initialDefinition = getProvider(initialId)!;

  const [providerId, setProviderId] = useState(initialId);
  const [endpoint, setEndpoint] = useState(status.baseUrl || initialDefinition.baseUrl);
  const [model, setModel] = useState(status.model || initialDefinition.defaultModel);
  const [apiKey, setApiKey] = useState(initialDefinition.local ? readLocalKey(initialId) : "");
  const [query, setQuery] = useState("");
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<"test" | "save" | "models" | "remove" | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const selected = getProvider(providerId) ?? initialDefinition;
  const editableEndpoint = selected.editableBaseUrl || selected.local;
  const connected = configuredId ? getProvider(configuredId) : null;
  const isCurrentProvider = configuredId === providerId;

  const groups = useMemo(() => {
    const matches = searchProviders(query);
    return PROVIDER_GROUPS.map((group) => ({
      ...group,
      items: matches.filter((provider) => provider.group === group.id),
    })).filter((group) => group.items.length > 0);
  }, [query]);

  const selectProvider = (id: string) => {
    const definition = getProvider(id);
    if (!definition) return;
    const sameProvider = configuredId === id;
    setProviderId(id);
    setEndpoint((sameProvider && status.baseUrl) || definition.baseUrl);
    setModel((sameProvider && status.model) || definition.defaultModel);
    setApiKey(definition.local ? readLocalKey(id) : "");
    setFetchedModels([]);
    setMessage(null);
    setReveal(false);
  };

  const keyReady =
    selected.keyOptional || apiKey.trim().length >= 12 || (isCurrentProvider && Boolean(status.last4));

  const loadModels = async () => {
    setBusy("models");
    setMessage(null);
    try {
      let models: string[];
      if (selected.local) {
        models = await localListModels(selected.id, endpoint, apiKey.trim());
      } else {
        const res = await fetch("/api/ai/models", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider: selected.id, apiKey: apiKey.trim(), apiBaseUrl: endpoint }),
        });
        const data = (await res.json()) as { models?: string[]; error?: string };
        if (!res.ok || data.error) {
          setMessage({ tone: "error", text: data.error ?? "Could not list models." });
          return;
        }
        models = data.models ?? [];
      }
      if (!models.length) {
        setMessage({ tone: "error", text: "This endpoint did not report any models." });
        return;
      }
      setFetchedModels(models);
      if (!models.includes(model)) setModel(models[0]!);
      setMessage({ tone: "ok", text: `Found ${models.length} model(s) on this endpoint.` });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Could not list models." });
    } finally {
      setBusy(null);
    }
  };

  const run = async (kind: "test" | "save") => {
    setBusy(kind);
    setMessage(null);
    try {
      if (selected.local) {
        await localTestProvider(selected.id, endpoint, apiKey.trim() || readLocalKey(selected.id), model);
        if (kind === "test") {
          setMessage({ tone: "ok", text: `${selected.label} responded. It is ready to use.` });
          return;
        }
        writeLocalKey(selected.id, apiKey.trim());
      } else if (kind === "test") {
        const res = await fetch("/api/ai/test", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider: selected.id, apiKey: apiKey.trim(), apiBaseUrl: endpoint, model }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) setMessage({ tone: "error", text: data.error ?? "That key could not be verified." });
        else setMessage({ tone: "ok", text: "Connected successfully. The key works." });
        return;
      }

      const res = await fetch("/api/ai/key", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: selected.id,
          apiKey: selected.local ? "" : apiKey.trim(),
          apiBaseUrl: endpoint,
          model,
        }),
      });
      const data = (await res.json()) as { error?: string; last4?: string | null };
      if (!res.ok) {
        setMessage({ tone: "error", text: data.error ?? "That provider could not be saved." });
        return;
      }
      const next = await fetchKeyStatus({ force: true });
      onStatus(next);
      window.dispatchEvent(new Event("Napier:api-key-updated"));
      setApiKey(selected.local ? readLocalKey(selected.id) : "");
      setMessage({ tone: "ok", text: `${selected.label} saved. Napier features now use ${model}.` });
    } catch (error) {
      const descriptive = error instanceof Error && error.name !== "TypeError" && error.name !== "SyntaxError" && Boolean(error.message);
      setMessage({ tone: "error", text: descriptive ? error.message : "Network error. Please try again." });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      if (configuredId) clearLocalKey(configuredId);
      const res = await fetch("/api/ai/key", { method: "DELETE" });
      if (!res.ok) {
        setMessage({ tone: "error", text: "The provider could not be removed. Please try again." });
        return;
      }
      const next = await fetchKeyStatus({ force: true });
      onStatus(next);
      window.dispatchEvent(new Event("Napier:api-key-updated"));
      setMessage({ tone: "ok", text: "Connected provider removed." });
    } catch {
      setMessage({ tone: "error", text: "Network error. Please try again." });
    } finally {
      setBusy(null);
    }
  };

  const modelOptions = useMemo(() => [...new Set([...selected.models, ...fetchedModels])], [selected, fetchedModels]);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-primary text-[10px] font-mono tracking-normal">Bring your own model</p>
        <h3 className="mt-1 text-base font-semibold">Connect an AI provider</h3>
        <p className="text-muted-foreground mt-1 text-xs">
          Pick any hosted provider, an open-weight host, or a runtime on your own machine. Napier verifies the endpoint before saving it.
        </p>
      </div>

      {status.configured && connected && (
        <div className="border-primary/25 bg-primary/5 flex items-center justify-between gap-3 rounded-xl border px-3 py-2">
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <ShieldCheck className="text-primary size-4 shrink-0" />
            <span className="truncate">
              {connected.label}
              {status.model ? ` · ${status.model}` : ""}
              {status.last4 ? ` · ends in ${status.last4}` : " · no key needed"}
              {status.local ? " · runs in your browser" : ""}
            </span>
          </span>
          <button onClick={remove} disabled={busy !== null} className="text-muted-foreground hover:text-foreground flex shrink-0 items-center gap-1 text-[11px] disabled:opacity-40">
            <Trash2 className="size-3.5" /> Remove
          </button>
        </div>
      )}

      <div className="border-border bg-surface flex items-center gap-2 rounded-xl border px-3">
        <Search className="text-muted-foreground size-3.5 shrink-0" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={`Search ${searchProviders("").length} providers…`}
          className="w-full bg-transparent py-2 text-sm outline-none"
          aria-label="Search providers"
        />
      </div>

      <div className="max-h-[260px] overflow-y-auto pr-1">
        {groups.map((group) => (
          <div key={group.id} className="mb-3">
            <p className="text-muted-foreground text-[10px] font-medium tracking-wide">{group.label}</p>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {group.items.map((item) => (
                <button
                  key={item.id}
                  onClick={() => selectProvider(item.id)}
                  className={cn(
                    "rounded-lg border px-2.5 py-2 text-left transition-colors",
                    providerId === item.id ? "border-primary/60 bg-primary/10" : "border-border bg-surface hover:border-primary/30",
                  )}
                >
                  <span className="flex items-center gap-1 text-xs font-semibold">
                    <span className="truncate">{item.label}</span>
                    {item.local && <Cpu className="text-primary size-3 shrink-0" />}
                  </span>
                  <span className="text-muted-foreground block truncate font-mono text-[10px]">{item.defaultModel}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {groups.length === 0 && <p className="text-muted-foreground py-6 text-center text-xs">No provider matches “{query}”.</p>}
      </div>

      <div className="border-border rounded-xl border px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium">{selected.label}</p>
          <span className="text-muted-foreground font-mono text-[10px]">
            {selected.protocol === "openai" ? "OpenAI-compatible" : selected.protocol === "anthropic" ? "Anthropic-compatible" : selected.protocol === "gemini" ? "Gemini-compatible" : "Ollama-compatible"}
          </span>
        </div>

        {selected.local && (
          <p className="text-muted-foreground mt-1.5 text-[11px] leading-relaxed">
            Runs on your own machine, so your browser connects directly and the key never leaves this browser. If the runtime blocks the page, allow this site&rsquo;s origin (for Ollama: <code className="font-mono">OLLAMA_ORIGINS=*</code>).
          </p>
        )}

        <div className="mt-2.5 grid gap-2.5">
          {editableEndpoint && (
            <label className="text-muted-foreground text-[11px] tracking-wide">
              Endpoint
              <input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder={selected.baseUrl || "https://api.example.com/v1"} spellCheck={false} className="border-border bg-surface mt-1.5 w-full rounded-lg border px-3 py-2 font-mono text-xs outline-none focus:border-primary" />
            </label>
          )}

          <label className="text-muted-foreground text-[11px] tracking-wide">
            Model
            <span className="mt-1.5 flex items-center gap-2">
              <input value={model} onChange={(event) => setModel(event.target.value)} list="Napier-provider-models" placeholder={selected.defaultModel} spellCheck={false} className="border-border bg-surface w-full flex-1 rounded-lg border px-3 py-2 font-mono text-xs outline-none focus:border-primary" />
              <button type="button" onClick={loadModels} disabled={busy !== null} className="border-border hover:border-primary/40 shrink-0 rounded-lg border px-2.5 py-2 text-[11px] font-medium disabled:opacity-40" title={`List models from ${selected.label}`}>
                {busy === "models" ? <Loader2 className="size-3.5 animate-spin" /> : "Fetch models"}
              </button>
            </span>
            <datalist id="Napier-provider-models">
              {modelOptions.map((option) => (<option key={option} value={option} />))}
            </datalist>
          </label>

          <label className="text-muted-foreground text-[11px] tracking-wide">
            API key{selected.keyOptional ? " (optional)" : ""}
            <span className="border-border bg-surface mt-1.5 flex items-center gap-2 rounded-lg border px-3">
              <input value={apiKey} onChange={(event) => setApiKey(event.target.value)} type={reveal ? "text" : "password"} autoComplete="off" spellCheck={false} placeholder={selected.keyHint} className="w-full flex-1 bg-transparent py-2 font-mono text-xs outline-none" />
              <button onClick={() => setReveal((value) => !value)} className="text-muted-foreground hover:text-foreground" aria-label={reveal ? "Hide key" : "Show key"}>
                {reveal ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </button>
            </span>
          </label>
        </div>
      </div>

      {message && <p className={cn("text-xs", message.tone === "ok" ? "text-primary" : "text-destructive")}>{message.text}</p>}

      <div className="flex justify-end gap-2">
        <button onClick={() => run("test")} disabled={busy !== null || (!selected.keyOptional && !keyReady)} className="border-border hover:border-primary/40 flex items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium disabled:opacity-40">
          {busy === "test" && <Loader2 className="size-3.5 animate-spin" />} Test connection
        </button>
        <button onClick={() => run("save")} disabled={busy !== null || !keyReady} className="bg-primary text-primary-foreground flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-40">
          {busy === "save" && <Loader2 className="size-3.5 animate-spin" />} Save provider
        </button>
      </div>
    </div>
  );
}
