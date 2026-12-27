import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, Github, Mail } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

function getSupabase() {
  try {
    return supabase;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Log in — Napier" },
      { name: "description", content: "Log in to Napier with Google, Apple, email, or GitHub." },
    ],
  }),
  component: LoginPage,
});

type Busy = null | "google" | "apple" | "github" | "email";

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5c-.2 1.3-1 2.4-2.1 3.1v2.6h3.4c2-1.8 3-4.5 3-7.5Z"/>
      <path fill="#34A853" d="M12 22c2.7 0 5-0.9 6.7-2.4l-3.4-2.6c-.9.6-2.1 1-3.3 1-2.6 0-4.8-1.8-5.6-4.1H2.9v2.7C4.6 19.9 8 22 12 22Z"/>
      <path fill="#FBBC05" d="M6.4 13.9c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9V7.4H2.9A10 10 0 0 0 2 12c0 1.6.4 3.1 1 4.6l3.4-2.7Z"/>
      <path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.9 1.5l2.9-2.9C17 2.9 14.7 2 12 2 8 2 4.6 4.1 2.9 7.4l3.5 2.7c.8-2.3 3-4.1 5.6-4.1Z"/>
    </svg>
  );
}

function AppleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16.37 12.2c.01 2.36 2.07 3.15 2.09 3.16-.02.06-.33 1.12-1.08 2.22-.65.95-1.33 1.9-2.4 1.92-1.05.02-1.39-.62-2.59-.62-1.2 0-1.58.6-2.57.64-1.03.04-1.82-1.03-2.48-1.97-1.35-1.95-2.38-5.52-1-7.93.69-1.2 1.92-1.96 3.26-1.98 1.02-.02 1.98.69 2.6.69.62 0 1.79-.85 3.02-.72.51.02 1.95.21 2.87 1.56-.07.05-1.72 1-1.72 3.03ZM14.39 5.96c.55-.66.92-1.58.82-2.5-.79.03-1.75.53-2.32 1.19-.51.59-.96 1.53-.84 2.44.89.07 1.79-.45 2.34-1.13Z"/>
    </svg>
  );
}

function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    // Surface errors returned by Supabase redirect (e.g. redirect_to not allowlisted).
    const params = new URLSearchParams(window.location.search);
    const urlError =
      params.get("error_description") || params.get("error") || params.get("error_code");
    if (urlError) {
      setError(decodeURIComponent(urlError.replace(/\+/g, " ")));
      window.history.replaceState(null, "", window.location.pathname);
    }

    let active = true;
    let sub: { subscription: { unsubscribe: () => void } } | null = null;
    try {
      const sb = getSupabase();
      if (!sb) {
        setError("Sign-in is not configured on this deployment yet.");
        return;
      }
      void sb.auth.getUser().then(({ data, error }) => {
        if (!active) return;
        if (error) {
          // Ignore missing-session noise; show real errors.
          const msg = error.message || "";
          if (msg && !/session missing|auth session missing/i.test(msg)) setError(msg);
          return;
        }
        setUserEmail(data.user?.email ?? null);
      });
      const res = sb.auth.onAuthStateChange((_event, session) => {
        setUserEmail(session?.user?.email ?? null);
      });
      sub = res.data;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in is not configured on this deployment yet.");
    }
    return () => {
      active = false;
      sub?.subscription.unsubscribe();
    };
  }, []);

  const redirectTo = () => `${window.location.origin}/login`;

  const oauth = async (provider: "google" | "apple" | "github") => {
    setBusy(provider);
    setError(null);
    setNotice(null);
    try {
      const sb = getSupabase();
      if (!sb) throw new Error("Sign-in is not configured on this deployment yet.");
      const { data, error } = await sb.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: redirectTo(),
          skipBrowserRedirect: true,
        },
      });
      if (error) throw error;
      const url = data?.url;
      if (!url) throw new Error("Sign-in could not start. Check that this provider is enabled in Supabase Auth.");
      window.location.assign(url);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not start sign-in.";
      // Make the real cause visible (never a blank/generic failure).
      setError(message || "Could not start sign-in.");
      setBusy(null);
    }
  };

  const emailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!value) return;
    setBusy("email");
    setError(null);
    setNotice(null);
    try {
      const sb = getSupabase();
      if (!sb) throw new Error("Sign-in is not configured on this deployment yet.");
      const { error } = await sb.auth.signInWithOtp({
        email: value,
        options: { emailRedirectTo: redirectTo() },
      });
      if (error) throw error;
      setNotice(`Check ${value} for a sign-in link.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the sign-in link.");
    } finally {
      setBusy(null);
    }
  };

  const signOut = async () => {
    setBusy(null);
    setError(null);
    try {
      const sb = getSupabase();
      if (sb) await sb.auth.signOut();
    } catch {
      // ignore
    }
    setUserEmail(null);
    setNotice("Signed out.");
  };

  return (
    <main className="min-h-screen bg-[#070b14] text-[#f3f2ee]">
      <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-6">
        <header className="flex items-center justify-between">
          <Link to="/" className="text-[18px] font-bold tracking-[-0.01em] text-white">Napier</Link>
          <Link to="/start" className="text-sm text-white/70 hover:text-white">Start for free</Link>
        </header>

        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[440px]">
            <p className="text-[11px] font-semibold tracking-[0.18em] text-white/45 uppercase">Account</p>
            <h1 className="mt-4 text-[34px] font-semibold tracking-[-0.03em] text-white">Log in to Napier</h1>
            <p className="mt-3 text-[15px] leading-7 text-white/65">
              Sign in so we know who you are. Use Google, Apple, email, or GitHub.
            </p>

            {userEmail ? (
              <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.04] p-5">
                <p className="text-sm text-white/70">Signed in as</p>
                <p className="mt-1 text-[15px] font-medium text-white">{userEmail}</p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => void navigate({ to: "/start" })}
                    className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#0a0a0a]"
                  >
                    Continue <ArrowRight className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void signOut()}
                    className="inline-flex items-center rounded-full border border-white/20 px-5 py-2.5 text-sm font-medium text-white hover:bg-white/[0.06]"
                  >
                    Sign out
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-8 space-y-3">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void oauth("google")}
                  className="flex w-full items-center justify-center gap-3 rounded-xl border border-white/12 bg-white/[0.04] px-4 py-3 text-[14px] font-medium text-white transition-colors hover:bg-white/[0.08] disabled:opacity-60"
                >
                  <GoogleMark />
                  {busy === "google" ? "Connecting…" : "Continue with Google"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void oauth("apple")}
                  className="flex w-full items-center justify-center gap-3 rounded-xl border border-white/12 bg-white/[0.04] px-4 py-3 text-[14px] font-medium text-white transition-colors hover:bg-white/[0.08] disabled:opacity-60"
                >
                  <AppleMark />
                  {busy === "apple" ? "Connecting…" : "Continue with Apple"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void oauth("github")}
                  className="flex w-full items-center justify-center gap-3 rounded-xl border border-white/12 bg-white/[0.04] px-4 py-3 text-[14px] font-medium text-white transition-colors hover:bg-white/[0.08] disabled:opacity-60"
                >
                  <Github className="size-[18px]" />
                  {busy === "github" ? "Connecting…" : "Continue with GitHub"}
                </button>

                <div className="flex items-center gap-4 py-2">
                  <div className="h-px flex-1 bg-white/10" />
                  <span className="text-[11px] tracking-[0.12em] text-white/35 uppercase">or email</span>
                  <div className="h-px flex-1 bg-white/10" />
                </div>

                <form onSubmit={(e) => void emailLogin(e)} className="space-y-3">
                  <label className="block">
                    <span className="sr-only">Email address</span>
                    <div className="flex items-center gap-3 rounded-xl border border-white/12 bg-white/[0.04] px-4 py-3 focus-within:border-white/30">
                      <Mail className="size-[18px] text-white/45" />
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@company.com"
                        autoComplete="email"
                        className="w-full bg-transparent text-[14px] text-white outline-none placeholder:text-white/30"
                      />
                    </div>
                  </label>
                  <button
                    type="submit"
                    disabled={busy !== null || !email.trim()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-[14px] font-semibold text-[#0a0a0a] transition-colors hover:bg-[#f3f2ee] disabled:opacity-60"
                  >
                    {busy === "email" ? "Sending link…" : "Continue with email"}
                    <ArrowRight className="size-4" />
                  </button>
                </form>
              </div>
            )}

            {error && (
              <p role="alert" className="mt-4 rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-[13px] leading-6 text-red-200">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="mt-4 rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-[13px] leading-6 text-emerald-100">
                {notice}
              </p>
            )}

            <p className="mt-8 text-[12px] leading-6 text-white/40">
              By continuing, you agree to Napier&apos;s{" "}
              <a href="/terms" className="text-white/60 underline underline-offset-2">Terms</a> and{" "}
              <a href="/privacy" className="text-white/60 underline underline-offset-2">Privacy Policy</a>.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
