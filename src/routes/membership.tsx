import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { SPRING_TACTILE } from "@/lib/motion";
import {
  PRICING_TIERS,
  type PaddleEnvironment,
  type PaddlePublicConfig,
} from "@/lib/paddle-tiers";

/**
 * Membership — 3 tiers (Starter / Pro / Advanced), monthly|yearly toggle.
 *
 * Prices shown are ONLY the `formattedTotals` returned by Paddle
 * PricePreview (country-localized, tax included) — no frontend price math,
 * no reformatting. Subscribe opens the one-page overlay checkout for the
 * exact price shown and redirects to /welcome on success.
 * Config (token/environment/country/email) comes from /api/paddle/config.
 */

type Frequency = "month" | "year";

export const Route = createFileRoute("/membership")({
  component: MembershipPage,
});

function MembershipPage() {
  const [frequency, setFrequency] = useState<Frequency>("month");
  const [config, setConfig] = useState<PaddlePublicConfig | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [pricesLoading, setPricesLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paddleReady, setPaddleReady] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [paddle, setPaddle] = useState<any>(null);

  // Load public config (token/env/country/email) — fails loudly if unset.
  useEffect(() => {
    let alive = true;
    fetch("/api/paddle/config", { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as
          | (PaddlePublicConfig & { error?: string })
          | null;
        if (!res.ok || !body?.token) {
          throw new Error(body?.error ?? "Pricing is not configured yet.");
        }
        return body;
      })
      .then(async (cfg) => {
        if (!alive) return;
        setConfig(cfg);
        const { initializePaddle } = await import("@paddle/paddle-js");
        const instance = await initializePaddle({
          token: cfg.token,
          environment: cfg.environment as PaddleEnvironment,
          // Paddle Retain: pass the signed-in customer's Paddle ID (server-resolved).
          ...(cfg.paddleCustomerId ? { pwCustomer: { id: cfg.paddleCustomerId } } : {}),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
        if (!alive || !instance) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setPaddle(instance as any);
        setPaddleReady(true);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        console.error("Paddle config failed", cause);
        setError("Pricing couldn't load. Please refresh the page.");
        setPricesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Localized prices: both billing periods in one PricePreview call.
  // No country is passed when the server didn't detect one — Paddle then
  // auto-detects from the visitor's IP. Sentinels are never sent to Paddle.
  useEffect(() => {
    if (!paddle || !paddleReady) return;
    let alive = true;
    const priceIdFor = (tier: (typeof PRICING_TIERS)[number], f: Frequency) =>
      config?.environment === "production"
        ? (tier.livePriceId?.[f] ?? "")
        : tier.priceId[f];
    const items = PRICING_TIERS.flatMap((tier) =>
      [priceIdFor(tier, "month"), priceIdFor(tier, "year")]
        .filter(Boolean)
        .map((priceId) => ({ priceId, quantity: 1 })),
    );
    setPricesLoading(true);
    paddle
      .PricePreview({
        items,
        ...(config?.countryCode
          ? { address: { countryCode: config.countryCode } }
          : {}),
      })
      .then((response: { data?: { details?: { lineItems?: Array<{ price: { id: string }; formattedTotals: { total: string } }> } } }) => {
        if (!alive) return;
        const next: Record<string, string> = {};
        for (const item of response?.data?.details?.lineItems ?? []) {
          next[item.price.id] = item.formattedTotals.total;
        }
        setPrices(next);
      })
      .catch((err: unknown) => {
        console.error("Paddle.PricePreview failed", err);
        if (alive) setError("We couldn't load prices. Please refresh the page.");
      })
      .finally(() => {
        if (alive) setPricesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [paddle, paddleReady, config?.countryCode]);

  const subscribe = (priceId: string) => {
    if (!priceId) {
      setError("Live pricing is not configured yet. Please check back soon.");
      return;
    }
    if (!paddle) {
      setError("Secure checkout couldn't open — please try again in a moment.");
      return;
    }
    try {
      paddle.Checkout.open({
        items: [{ priceId, quantity: 1 }],
        ...(config?.email
          ? {
              customer: {
                email: config.email,
                ...(config.countryCode
                  ? { address: { countryCode: config.countryCode } }
                  : {}),
              },
            }
          : {}),
        settings: {
          displayMode: "overlay",
          variant: "one-page",
          successUrl: `${window.location.origin}/welcome`,
        },
      });
    } catch (cause) {
      console.error("Paddle.Checkout.open failed", cause);
      setError("Secure checkout couldn't open — please try again in a moment.");
    }
  };

  return (
    <main
      className="membership-theme relative min-h-screen overflow-x-clip px-4 py-8 text-[#0d0d0f] sm:px-8 sm:py-10"
      style={{
        color: "#0d0d0f",
        background: "linear-gradient(#ffffff, #e0f2fe 40%, #e0f2fe 70%, #ffffff)",
      }}
    >
      <style>{`.membership-theme{color:#0d0d0f}.membership-theme h1,.membership-theme h2,.membership-theme h3{color:#0d0d0f}.membership-theme :focus-visible{outline:2px solid #2b7bb9;outline-offset:2px}`}</style>
      <div className="relative mx-auto max-w-5xl">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-[#4b5563] transition-colors hover:text-[#0d0d0f]"
        >
          <ArrowLeft className="size-4" /> Back to Napier
        </Link>

        <motion.header
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING_TACTILE}
          className="mt-6 mb-8 text-center"
        >
          <p className="font-mono text-[10px] tracking-[0.22em] text-[#0d0d0f] uppercase">
            Membership
          </p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-[#0d0d0f] sm:text-[40px]">
            Plans that grow with you.
          </h1>
          <motion.span
            aria-hidden="true"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ delay: 0.35, duration: 0.7, ease: [0.22, 0.9, 0.28, 1] }}
            className="mx-auto mt-5 block h-[3px] w-28 origin-center rounded-full bg-[#0d0d0f]"
          />
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-[#4b5563]">
            Every plan includes a 7-day free trial. Prices shown in your local
            currency, taxes included.
          </p>

          <div
            className="mt-6 inline-flex rounded-full border border-[#7a9bb5]/40 bg-[rgba(255,255,255,0.7)] p-1"
            role="group"
            aria-label="Billing frequency"
          >
            {(["month", "year"] as Frequency[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={frequency === f}
                onClick={() => setFrequency(f)}
                className={`rounded-full px-4 py-1.5 text-[13px] font-semibold transition-colors ${
                  frequency === f
                    ? "bg-[#0d0d0f] text-white"
                    : "text-[#4b5563] hover:text-[#0d0d0f]"
                }`}
              >
                {f === "month" ? "Monthly" : "Yearly −10%"}
              </button>
            ))}
          </div>

          {error && (
            <p
              role="alert"
              className="mx-auto mt-5 inline-block rounded-full border border-[#7a9bb5]/50 bg-[rgba(255,255,255,0.8)] px-4 py-2 text-[13px] font-medium text-[#0d0d0f]"
            >
              {error}
            </p>
          )}
        </motion.header>

        <div className="grid items-stretch gap-5 lg:grid-cols-3">
          {PRICING_TIERS.map((tier, i) => {
            const priceId =
              config?.environment === "production"
                ? (tier.livePriceId?.[frequency] ?? "")
                : tier.priceId[frequency];
            const formatted = prices[priceId];
            return (
              <motion.section
                key={tier.name}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING_TACTILE, delay: 0.05 + i * 0.07 }}
                whileHover={{ y: -4 }}
                className={
                  tier.featured
                    ? "border-[#0d0d0f]/60 relative group flex flex-col overflow-hidden rounded-[20px] border-2 bg-[rgba(255,255,255,0.92)] p-7 shadow-[0_20px_55px_-24px_rgba(13,13,15,0.35)]"
                    : "border-[#7a9bb5]/35 group relative flex flex-col overflow-hidden rounded-[20px] border bg-[rgba(255,255,255,0.85)] p-7 shadow-[0_12px_40px_-22px_rgba(13,13,15,0.22)] transition-colors"
                }
              >
                {tier.featured && (
                  <span className="mb-4 self-start rounded-full bg-[#0d0d0f] px-3 py-1 text-[11px] font-semibold text-white">
                    Most popular
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
                />
                <h2 className="text-xl font-semibold tracking-tight text-[#0d0d0f]">
                  {tier.name}
                </h2>
                <p className="mt-1 text-sm text-[#4b5563]">{tier.description}</p>
                <p className="mt-5 flex items-end gap-2">
                  <span className="text-4xl leading-none font-semibold tracking-tight text-[#0d0d0f]">
                    {pricesLoading || !formatted ? (
                      <span className="inline-block animate-pulse text-[#7a9bb5]">…</span>
                    ) : (
                      formatted
                    )}
                  </span>
                  <span className="pb-1 text-xs leading-tight font-normal text-[#4b5563]">
                    /{frequency === "month" ? "month" : "year"}
                  </span>
                </p>
                <p className="mt-2 text-xs font-medium text-[#4b5563]">
                  7-day free trial included
                </p>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING_TACTILE}
                  onClick={() => subscribe(priceId)}
                  className="group relative mt-6 w-full overflow-hidden rounded-lg bg-[#0d0d0f] py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-full"
                  />
                  Subscribe
                </motion.button>
                <div className="mt-6 border-t border-[#7a9bb5]/30 pt-5">
                  <ul className="space-y-2">
                    {tier.features.map((feature, fi) => (
                      <motion.li
                        key={feature}
                        initial={{ opacity: 0, x: -6 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ ...SPRING_TACTILE, delay: 0.25 + i * 0.07 + fi * 0.05 }}
                        className="flex items-start gap-2.5 text-[13.5px] leading-[1.55]"
                      >
                        <Check className="mt-0.5 size-3.5 shrink-0 text-[#7a9bb5]" />
                        <span className="text-[#0d0d0f]">{feature}</span>
                      </motion.li>
                    ))}
                  </ul>
                </div>
              </motion.section>
            );
          })}
        </div>

        <p className="mt-6 text-center text-xs text-[#4b5563]">
          No commitment · Cancel anytime · Secure checkout by Paddle (test mode)
        </p>
      </div>
    </main>
  );
}
