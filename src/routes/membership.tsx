import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/membership")({
  component: () => (
    <PublicInfoPage
      eyebrow="Membership · Nykst"
      title="Company membership for Nykst"
      intro="Nykst is free to use for a single repository with the deterministic engine. Membership is for teams that want shared consequences, guarded changes, and the company memory that compounds across every engineer."
      stackedSections
      sections={[
        {
          title: "What membership adds",
          body: "A shared consequence ledger: every guarded change, its real CI outcome, and the lesson attributed back to the rule that caught it — or the one that missed it. That memory is inherited by every agent through `nykst_consequence`, so the team never repeats the same mistake twice.",
        },
        {
          title: "Guarded changes",
          body: "The blast-radius guard runs on every pull request before merge. If the change would break a dependent and Rust is unavailable, the verdict is withheld — not silently substituted. You see `engine: \"typescript\"`, `ok: false`, and the visible `limitations[]` before you decide.",
        },
        {
          title: "Shared team workspace",
          body: "One repository model, shared drafts, and company-shared findings. Everyone works from the same impact graph instead of reconstructing the system from memory.",
        },
        {
          title: "No hidden pricing here",
          body: "Membership terms are set per company. Contact us through the MCP endpoint or the settings page to enable team access for your repository. There are no fake tiers or invented limits on this page.",
        },
      ]}
    />
  ),
});
