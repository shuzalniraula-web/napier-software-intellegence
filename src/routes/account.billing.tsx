import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, LoaderCircle } from "lucide-react";
import { useState } from "react";

export const Route = createFileRoute("/account/billing")({
  component: BillingPage,
});

/**
 * Self-service billing: mints a Paddle-hosted customer portal session for
 * the signed-in user (server-resolved customer ID) and redirects there.
 * Payment method updates, cancellation and invoices live in the portal.
 */
function BillingPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openPortal = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/paddle/portal", { cache: "no-store" });
      const body = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;
      if (!res.ok || !body?.url) {
        throw new Error(body?.error ?? "Could not open the billing portal.");
      }
      window.location.href = body.url;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not open the billing portal.",
      );
      setBusy(false);
    }
  };

  return (
    <main
      className="membership-theme relative flex min-h-screen items-center justify-center px-4 py-16"
      style={{
        color: "#0d0d0f",
        background: "linear-gradient(#ffffff, #e0f2fe 40%, #e0f2fe 70%, #ffffff)",
      }}
    >
      <style>{`.membership-theme :focus-visible{outline:2px solid #2b7bb9;outline-offset:2px}`}</style>
      <div className="w-full max-w-md">
        <Link
          to="/"
          className="mb-6 inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-[#4b5563] transition-colors hover:text-[#0d0d0f]"
        >
          <ArrowLeft className="size-4" /> Back to Napier
        </Link>
        <div className="rounded-[20px] border border-[#7a9bb5]/35 bg-[rgba(255,255,255,0.85)] p-8 shadow-[0_12px_40px_-22px_rgba(13,13,15,0.22)]">
          <p className="font-mono text-[10px] tracking-[0.22em] text-[#0d0d0f] uppercase">
            Billing
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#0d0d0f]">
            Manage your subscription
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#4b5563]">
            Update your payment method, cancel, or download invoices in
            Paddle’s secure customer portal.
          </p>
          {error && (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-[#7a9bb5]/50 bg-white/70 px-4 py-3 text-[13px] font-medium text-[#0d0d0f]"
            >
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void openPortal()}
            className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0d0d0f] px-6 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {busy ? (
              <>
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                Opening portal…
              </>
            ) : (
              <>
                Open billing portal <ArrowRight className="size-4" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>
    </main>
  );
}
