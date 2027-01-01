import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/refund")({
  component: () => (
    <PublicInfoPage
      eyebrow="Legal"
      title="Refund & Cancellation Policy"
      intro="Last updated: 1 January 2027. Paid Napier plans begin with a 7-day free trial — no charge is made during the trial. This page explains how cancellation and refunds work in plain terms."
      stackedSections
      sections={[
        {
          title: "Cancelling your subscription",
          body: "You can cancel anytime from your billing portal (sign in to Napier, then open Billing — or use the customer portal link in your Paddle receipts). Cancellation takes effect at the end of the current paid billing period: you keep full access until then and are not charged again. Cancelling during the 7-day free trial simply ends the trial with no charge.",
        },
        {
          title: "Refunds for Napier memberships",
          body: "Napier memberships are billed by Paddle, our payment provider and merchant of record. If you believe you were charged in error — for example a duplicate charge, or a charge after you cancelled — contact us through the public GitHub repository (shuzalniraula-web/napier-software-intellegence) with your Paddle invoice number, and we will review it promptly. Approved refunds are returned to your original payment method by Paddle, typically within 5–10 business days of approval depending on your bank.\n\nChange-of-mind refunds after a paid period has started are discretionary: contact us as soon after the charge as possible and we will consider the request in good faith, taking account of how much of the period has been used.",
        },
        {
          title: "What is not refundable by Napier",
          body: "Napier membership is separate from any Claude, Cursor, or other provider subscription you hold directly with that provider. Those subscriptions stay yours, are billed by their makers, and are governed by their own refund policies — Napier cannot refund them. Charges for API usage under your own provider keys are likewise billed by that provider.",
        },
        {
          title: "Failed payments and entitlement",
          body: "If a renewal payment fails, Paddle continues to hold your payment method on file and your subscription moves to a past-due state. Paid access pauses while a payment is past due and resumes automatically once payment succeeds. If payment ultimately cannot be collected, the subscription is cancelled at the end of the dunning process and you are not charged further.",
        },
        {
          title: "Questions",
          body: "Questions about this policy: open an issue or contact the project through its public GitHub repository (shuzalniraula-web/napier-software-intellegence). Material changes to this policy will update the 'last updated' date on this page.",
        },
      ]}
    />
  ),
});
