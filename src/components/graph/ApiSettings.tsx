import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { bouncyOverlay } from "@/lib/motion";
import {
  Bell,
  Database,
  ExternalLink,
  History,
  KeyRound,
  Loader2,
  LogOut,
  Paintbrush,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserRound,
  HardDrive,
} from "lucide-react";
import { fetchKeyStatus, openApiSettings, type KeyStatus } from "@/lib/ai-client";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

const EMPTY_STATUS: KeyStatus = { configured: false, provider: null, last4: null };
type Section = "account" | "general" | "usage" | "notifications" | "safety" | "security" | "storage" | "privacy" | "history";

export function ApiSettingsListener() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<KeyStatus>(EMPTY_STATUS);
  useEffect(() => {
    const handler = () => {
      void fetchKeyStatus({ force: true }).then((next) => { setStatus(next); setOpen(true); });
    };
    window.addEventListener("Napier:open-api-settings", handler);
    return () => window.removeEventListener("Napier:open-api-settings", handler);
  }, []);
  if (typeof document === "undefined") return null;
  return createPortal(<AnimatePresence>{open && <SettingsDialog status={status} onClose={() => setOpen(false)} />}</AnimatePresence>, document.body);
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
  return (
    <>
      <button onClick={() => setOpen(true)} className={cn("border-border bg-surface hover:border-primary/40 flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors", className)}>
        <SlidersHorizontal className="size-3.5" /> Settings
      </button>
      {typeof document !== "undefined" && createPortal(<AnimatePresence>{open && <SettingsDialog status={status} onClose={() => setOpen(false)} />}</AnimatePresence>, document.body)}
    </>
  );
}

function useLocalPref(key: string, defaultValue: boolean) {
  const [value, setValue] = useState<boolean>(() => {
    if (typeof window === "undefined") return defaultValue;
    try { const v = window.localStorage.getItem(key); return v === null ? defaultValue : v === "1"; } catch { return defaultValue; }
  });
  const set = (next: boolean) => {
    setValue(next);
    try { window.localStorage.setItem(key, next ? "1" : "0"); } catch {}
  };
  return [value, set] as const;
}

function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description: string }) {
  return (
    <div className="border-border flex items-start justify-between gap-4 border-b py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{description}</p>
      </div>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cn("relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors", checked ? "border-primary/50 bg-primary/80" : "border-border bg-surface-2")}>
        <span className={cn("inline-block size-5 translate-y-px rounded-full bg-white shadow transition-transform", checked ? "translate-x-5" : "translate-x-0.5")} />
      </button>
    </div>
  );
}

function Row({ label, value, action }: { label: string; value: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <div className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{value}</div>
      </div>
      {action}
    </div>
  );
}

function LinkBtn({ href, children, external }: { href: string; children: React.ReactNode; external?: boolean }) {
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})} className="border-border hover:border-primary/40 hover:text-primary inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors">
      {children}{external && <ExternalLink className="size-3.5" />}
    </a>
  );
}

function SectionShell({ eyebrow, title, description, children }: { eyebrow: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-primary text-[10px] font-mono tracking-normal">{eyebrow}</p>
        <h3 className="mt-1 text-base font-semibold">{title}</h3>
        <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{description}</p>
      </div>
      {children}
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-border bg-surface/30 px-4">{children}</div>;
}

function SettingsDialog({ status, onClose }: { status: KeyStatus; onClose: () => void }) {
  const [section, setSection] = useState<Section>("account");
  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const sections: Array<{ id: Section; label: string; icon: typeof UserRound }> = [
    { id: "account", label: "Account", icon: UserRound },
    { id: "general", label: "General", icon: SlidersHorizontal },
    { id: "usage", label: "Usage & limits", icon: Database },
    { id: "notifications", label: "Notifications", icon: Bell },
    { id: "safety", label: "Safety", icon: ShieldCheck },
    { id: "security", label: "Security & login", icon: Shield },
    { id: "storage", label: "Storage", icon: HardDrive },
    { id: "privacy", label: "Privacy centre", icon: KeyRound },
    { id: "history", label: "History & data", icon: History },
  ];

  return (
    <motion.div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose} role="dialog" aria-modal="true" aria-label="Settings" variants={bouncyOverlay} initial="hidden" animate="visible" exit="exit">
      <motion.div onClick={(e) => e.stopPropagation()} className="premium-panel Napier-surface flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl" variants={bouncyOverlay}>
        <div className="border-border flex items-start justify-between gap-4 border-b px-6 py-5">
          <div>
            <p className="text-primary text-[10px] font-mono tracking-normal">Settings</p>
            <h2 className="mt-1 text-lg font-semibold">Settings</h2>
            <p className="text-muted-foreground mt-1 text-xs">Manage your account, preferences, privacy, and data.</p>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground text-sm" aria-label="Close">✕</button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav className="border-border border-b p-3 md:w-60 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r">
            <div className="space-y-1">
              {sections.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button key={item.id} onClick={() => setSection(item.id)} className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors", active ? "bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:bg-surface-2/70 hover:text-foreground")}>
                    <Icon className={cn("size-4 shrink-0", active ? "text-primary" : "")} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto p-6">
            {section === "account" && <AccountSection />}
            {section === "general" && <GeneralSection />}
            {section === "usage" && <UsageSection />}
            {section === "notifications" && <NotificationsSection />}
            {section === "safety" && <SafetySection />}
            {section === "security" && <SecuritySection />}
            {section === "storage" && <StorageSection />}
            {section === "privacy" && <PrivacySection />}
            {section === "history" && <HistorySection />}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function useSessionInfo() {
  const [email, setEmail] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        const user = data.session?.user;
        setEmail(user?.email ?? null);
        setUserId(user?.id ?? null);
        const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
        setName((meta.full_name as string) || (meta.name as string) || (meta.user_name as string) || null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);
  return { email, name, userId, loading, setEmail, setName, setUserId };
}

function AccountSection() {
  const { email, name, userId, loading, setEmail, setName, setUserId } = useSessionInfo();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [compact, setCompact] = useLocalPref("napier.pref.compact", false);
  const [showHints, setShowHints] = useLocalPref("napier.pref.hints", true);

  const signOut = async () => {
    setBusy(true); setMsg(null);
    try { await supabase.auth.signOut(); setEmail(null); setName(null); setUserId(null); setMsg("Signed out. Go to Start to sign in again."); }
    catch { setMsg("Could not sign out. Please try again."); }
    finally { setBusy(false); }
  };

  return (
    <SectionShell eyebrow="Account" title="Account & customize Napier" description="Your account details and personal preferences for how Napier feels.">
      <Card>
        <Row label="Name" value={loading ? "Loading…" : (name ?? "Not set")} />
        <Row label="Email" value={loading ? "Loading…" : (email ?? "Not signed in")} />
        <Row label="Account ID" value={loading ? "Loading…" : (userId ? <span className="font-mono text-[11px]">{userId}</span> : "—")} />
        <Row label="Session" value={email ? "Signed in on this browser" : "No active session"} action={email ? (
          <button onClick={signOut} disabled={busy} className="border-border hover:border-primary/40 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40"><LogOut className="size-3.5" /> {busy ? "Signing out…" : "Sign out"}</button>
        ) : <LinkBtn href="/start">Go to Start</LinkBtn>} />
      </Card>
      {msg && <p className="text-muted-foreground text-xs">{msg}</p>}

      <div>
        <p className="text-sm font-medium">Customize Napier</p>
        <p className="text-muted-foreground mt-1 text-xs">Personal preferences saved on this device.</p>
      </div>
      <Card>
        <Toggle checked={showHints} onChange={setShowHints} label="Show helpful hints" description="Show guidance text and tips inside the product." />
        <Toggle checked={compact} onChange={setCompact} label="Compact layout preference" description="Prefer tighter spacing where supported. (Saved on this device.)" />
      </Card>
    </SectionShell>
  );
}

function GeneralSection() {
  const [showCode, setShowCode] = useLocalPref("napier.pref.showCodeOnCanvas", false);
  const [autoOpen, setAutoOpen] = useLocalPref("napier.pref.autoOpenInspector", true);
  return (
    <SectionShell eyebrow="General" title="General" description="Basic preferences for how Napier behaves.">
      <Card>
        <Toggle checked={autoOpen} onChange={setAutoOpen} label="Open details when selecting a node" description="When you click a node, show its details panel automatically." />
        <Toggle checked={showCode} onChange={setShowCode} label="Show code labels on canvas (preference)" description="Remember your preference for showing code labels on the graph canvas." />
      </Card>
      <Card>
        <Row label="Language" value="English (default)" />
        <Row label="Workspace" value="Your connected GitHub repository workspace." action={<LinkBtn href="/graph">Open Graph</LinkBtn>} />
        <Row label="MCP setup" value="Connect Napier to your editor/agent." action={<LinkBtn href="/mcp">Open MCP</LinkBtn>} />
      </Card>
    </SectionShell>
  );
}

function UsageSection() {
  return (
    <SectionShell eyebrow="Usage" title="Usage & limits" description="Your plan, usage, and limits.">
      <Card>
        <Row label="Plan" value="See your current plan and available features." action={<LinkBtn href="/membership">Membership</LinkBtn>} />
        <Row label="Billing & invoices" value="Manage payment method, invoices, and subscription." action={<LinkBtn href="/account/billing">Billing</LinkBtn>} />
        <Row label="Repository limit" value="Depends on your plan (Starter: up to 2 connected repositories). See Membership for details." action={<LinkBtn href="/membership">View plans</LinkBtn>} />
        <Row label="AI usage" value="AI requests use your connected provider key (BYOK). Usage and limits are set by your provider." />
      </Card>
      <div className="rounded-xl border border-border bg-surface/30 p-4">
        <p className="text-sm font-medium">How limits work</p>
        <p className="text-muted-foreground mt-2 text-xs leading-relaxed">Napier plan limits control connected repositories and product access. AI model usage is billed/limited by the AI provider you connect (not Napier), unless you use a Napier-managed plan feature that states otherwise.</p>
      </div>
    </SectionShell>
  );
}

function NotificationsSection() {
  const [product, setProduct] = useLocalPref("napier.pref.notif.product", true);
  const [security, setSecurity] = useLocalPref("napier.pref.notif.security", true);
  const [tips, setTips] = useLocalPref("napier.pref.notif.tips", false);
  return (
    <SectionShell eyebrow="Notifications" title="Notifications" description="Choose what you want to hear about. These preferences are saved on this device.">
      <Card>
        <Toggle checked={product} onChange={setProduct} label="Product updates" description="Important product changes and new features." />
        <Toggle checked={security} onChange={setSecurity} label="Security alerts" description="Important security and account notices." />
        <Toggle checked={tips} onChange={setTips} label="Tips & guidance" description="Helpful tips for getting value from Napier." />
      </Card>
      <p className="text-muted-foreground text-[11px] leading-relaxed">Note: email delivery for notifications depends on your account setup. Preferences here are saved locally on this device.</p>
    </SectionShell>
  );
}

function SafetySection() {
  const [confirmDestructive, setConfirmDestructive] = useLocalPref("napier.pref.safety.confirm", true);
  const [showRisk, setShowRisk] = useLocalPref("napier.pref.safety.riskHints", true);
  return (
    <SectionShell eyebrow="Safety" title="Safety" description="Controls that help you avoid risky actions.">
      <Card>
        <Toggle checked={confirmDestructive} onChange={setConfirmDestructive} label="Confirm before destructive actions" description="Ask for confirmation before actions that remove or overwrite data (where supported)." />
        <Toggle checked={showRisk} onChange={setShowRisk} label="Show risk hints" description="Show impact/risk warnings when viewing changes and affected areas." />
      </Card>
      <Card>
        <Row label="AI safety" value="Napier uses evidence from your repository snapshot/analysis. Always review AI suggestions before applying changes." />
        <Row label="Report an issue" value="Report bugs or safety concerns." action={<LinkBtn href="https://github.com/shuzalniraula-web/napier-software-intellegence/issues" external>GitHub issues</LinkBtn>} />
      </Card>
    </SectionShell>
  );
}

function SecuritySection() {
  const { email, loading } = useSessionInfo();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const signOut = async () => {
    setBusy(true); setMsg(null);
    try { await supabase.auth.signOut(); setMsg("Signed out on this browser."); }
    catch { setMsg("Could not sign out."); }
    finally { setBusy(false); }
  };
  return (
    <SectionShell eyebrow="Security" title="Security & login" description="Manage your session and account security.">
      <Card>
        <Row label="Login method" value={loading ? "Loading…" : (email ? "Signed in with your account (Supabase/GitHub auth as configured)" : "Not signed in")} />
        <Row label="Active session" value={loading ? "Loading…" : (email ? `Active for ${email}` : "No active session")} action={email ? <button onClick={signOut} disabled={busy} className="border-border hover:border-primary/40 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40"><LogOut className="size-3.5" /> {busy ? "Signing out…" : "Sign out"}</button> : <LinkBtn href="/start">Sign in</LinkBtn>} />
        <Row label="Password & provider security" value="Managed by your sign-in provider (e.g. GitHub/Supabase). Use your provider to change password or enable MFA." />
      </Card>
      {msg && <p className="text-muted-foreground text-xs">{msg}</p>}
      <Card>
        <Row label="API keys" value="Provider keys you connect are handled securely; local runtime keys stay in this browser." />
      </Card>
    </SectionShell>
  );
}

function StorageSection() {
  const [size, setSize] = useState<number>(0);
  const [msg, setMsg] = useState<string | null>(null);
  const refresh = () => {
    try {
      let total = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || "";
        if (k.startsWith("napier") || k.startsWith("nykst")) {
          const v = localStorage.getItem(k) || "";
          total += k.length + v.length;
        }
      }
      setSize(total);
    } catch { setSize(0); }
  };
  useEffect(() => { refresh(); }, []);
  const clearLocal = () => {
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith("napier.") || k.startsWith("nykst."))) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
      refresh();
      setMsg(`Cleared ${keys.length} local Napier item(s). Reload the page to fully apply.`);
    } catch { setMsg("Could not clear local storage."); }
  };
  const kb = (size / 1024).toFixed(1);
  return (
    <SectionShell eyebrow="Storage" title="Storage" description="See and manage data stored on this device.">
      <Card>
        <Row label="Local browser data" value={`${kb} KB used by Napier settings/cache in this browser.`} action={<button onClick={refresh} className="border-border hover:border-primary/40 rounded-lg border px-3 py-1.5 text-xs font-medium">Refresh</button>} />
        <Row label="Server data" value="Your connected repository snapshots, analysis, and account data are stored in your Napier/Supabase account." />
        <Row label="Clear local data" value="Removes Napier preferences/cache saved in this browser (does not delete your server account data)." action={<button onClick={clearLocal} className="border-border hover:border-destructive/40 hover:text-destructive inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"><Trash2 className="size-3.5" /> Clear local data</button>} />
      </Card>
      {msg && <p className="text-muted-foreground text-xs">{msg}</p>}
    </SectionShell>
  );
}

function PrivacySection() {
  return (
    <SectionShell eyebrow="Privacy" title="Privacy centre" description="Understand how your data is handled and manage your choices.">
      <Card>
        <Row label="Privacy policy" value="How Napier collects and uses data." action={<LinkBtn href="/privacy">View</LinkBtn>} />
        <Row label="Terms of service" value="The terms that apply to using Napier." action={<LinkBtn href="/terms">View</LinkBtn>} />
        <Row label="Refund policy" value="Refund and cancellation terms." action={<LinkBtn href="/refund">View</LinkBtn>} />
      </Card>
      <Card>
        <Row label="Your repository data" value="Napier reads repository data you connect to generate graphs, impact, and history evidence. You control which repo is connected." action={<LinkBtn href="/graph">Open Graph</LinkBtn>} />
        <Row label="AI provider data" value="When you use Ask Napier, prompts/context are sent to the AI provider you configured (BYOK). Local runtimes run on your machine." />
        <Row label="Account data" value="You can sign out anytime. For account/data requests, contact support through the project channel." action={<LinkBtn href="https://github.com/shuzalniraula-web/napier-software-intellegence/issues" external>Contact/support</LinkBtn>} />
      </Card>
    </SectionShell>
  );
}

function HistorySection() {
  const [msg, setMsg] = useState<string | null>(null);
  const clearLocalHistory = () => {
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.includes("history") || k.includes("recent") || k.includes("tour") || k.includes("napier.task"))) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
      setMsg(keys.length ? `Cleared ${keys.length} local history item(s).` : "No local history items found.");
    } catch { setMsg("Could not clear local history."); }
  };
  return (
    <SectionShell eyebrow="History & data" title="History & data" description="Manage local history and see where your Napier data lives.">
      <Card>
        <Row label="Activity in Napier" value="Your graph, issues, memory, and scorecard are based on your connected repository data." action={<LinkBtn href="/graph">Open Graph</LinkBtn>} />
        <Row label="Memory & evidence" value="Napier stores real evidence (commits, analysis, impact) for your workspace." action={<LinkBtn href="/graph">View in Graph</LinkBtn>} />
        <Row label="Clear local history" value="Clears local tour/recent/history preferences from this browser only." action={<button onClick={clearLocalHistory} className="border-border hover:border-destructive/40 hover:text-destructive inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"><Trash2 className="size-3.5" /> Clear</button>} />
      </Card>
      {msg && <p className="text-muted-foreground text-xs">{msg}</p>}
      <Card>
        <Row label="Export / data requests" value="For server-side data export or deletion requests, use the support channel." action={<LinkBtn href="https://github.com/shuzalniraula-web/napier-software-intellegence/issues" external>Support</LinkBtn>} />
      </Card>
    </SectionShell>
  );
}


export function UserSettingsAvatar({ className }: { className?: string }) {
  const [name, setName] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        const user = data.session?.user;
        setEmail(user?.email ?? null);
        const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
        const full = (meta.full_name as string) || (meta.name as string) || (meta.user_name as string) || user?.email || null;
        setName(full);
      } catch {
        /* ignore */
      }
    })();
    return () => { mounted = false; };
  }, []);

  const label = (name || email || "U").trim();
  const first = label.split(/\s+/)[0] || label;
  const initial = (first[0] || "U").toUpperCase();
  const title = name || email || "Settings";

  return (
    <div className={cn("fixed bottom-4 left-4 z-40 flex flex-col items-start gap-2", className)}>
      <a
        href="/api/integrations/github/start"
        className="inline-flex items-center gap-2 rounded-full border border-border bg-surface/95 px-3 py-2 text-[11px] font-medium text-foreground/90 shadow-lg backdrop-blur transition-colors hover:border-primary/40 hover:text-primary"
        title="Connect GitHub to sync real repo data"
      >
        <GithubIcon />
        <span>Install GitHub App</span>
      </a>
      <button
        type="button"
        onClick={() => openApiSettings()}
        className="group flex items-center gap-2 rounded-full border border-border bg-surface/95 p-1 pr-3 shadow-lg backdrop-blur transition-colors hover:border-primary/40 hover:bg-surface"
        aria-label="Open settings"
        title={title}
      >
        <span className="flex size-8 items-center justify-center rounded-full bg-primary/15 text-[12px] font-semibold text-primary ring-1 ring-primary/20">
          {initial}
        </span>
        <span className="max-w-[120px] truncate text-xs font-medium text-foreground/90">{first}</span>
      </button>
    </div>
  );
}

function GithubIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3.5 fill-current">
      <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38l-.01-1.33c-2.23.49-2.7-1.07-2.7-1.07-.36-.93-.89-1.18-.89-1.18-.73-.5.06-.49.06-.49.81.06 1.23.83 1.23.83.72 1.23 1.88.87 2.34.67.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.03 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48l-.01 2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}
