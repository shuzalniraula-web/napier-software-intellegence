import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

export const Route = createFileRoute("/refund")({
  component: RefundPage,
});

function RefundPage() {
  return (
    <main
      className="relative min-h-screen px-4 py-10 text-[#0d0d0f]"
      style={{
        color: "#0d0d0f",
        background: "linear-gradient(#ffffff, #e0f2fe 40%, #e0f2fe 70%, #ffffff)",
      }}
    >
      <style>{`.refund-page :focus-visible{outline:2px solid #2b7bb9;outline-offset:2px}`}</style>
      <div className="refund-page mx-auto max-w-2xl">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-[#4b5563] transition-colors hover:text-[#0d0d0f]"
        >
          <ArrowLeft className="size-4" /> Back to Napier
        </Link>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight text-[#0d0d0f]">
          Refund &amp; Cancellation Policy
        </h1>
        <div className="mt-6 space-y-5 text-[15px] leading-relaxed text-[#4b5563]">
          <section>
            <h2 className="text-base font-semibold text-[#0d0d0f]">Free trial</h2>
            <p className="mt-1">
              Paid plans begin with a 7-day free trial. No charge is made during
              the trial, and you can cancel before it ends to avoid any payment.
            </p>
          </section>
          <section>
            <h2 className="text-base font-semibold text-[#0d0d0f]">Cancellation</h2>
            <p className="mt-1">
              You can cancel anytime from your{" "}
              <Link to="/account/billing" className="font-medium text-[#0d0d0f] underline underline-offset-4">
                billing portal
              </Link>
              . Cancellation takes effect at the end of the current paid period —
              you keep full access until then and are not charged again.
            </p>
          </section>
          <section>
            <h2 className="text-base font-semibold text-[#0d0d0f]">Refunds</h2>
            <p className="mt-1">
              Napier memberships are billed by Paddle as our payment provider.
              If you believe a charge was made in error, contact us through the
              Napier app and we will review it promptly. Approved refunds are
              returned to your original payment method by Paddle.
            </p>
          </section>
          <section>
            <h2 className="text-base font-semibold text-[#0d0d0f]">Third-party subscriptions</h2>
            <p className="mt-1">
              Napier membership is separate from any Claude, Cursor, or other
              provider subscription you hold directly. Those stay yours, billed
              by their makers, and are governed by their own refund policies.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
