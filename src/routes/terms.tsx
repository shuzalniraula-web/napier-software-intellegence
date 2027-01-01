import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/terms")({
  component: () => (
    <PublicInfoPage
      eyebrow="Legal"
      title="Terms of Service"
      intro="Last updated: 1 January 2027. These terms govern your use of Napier. By using Napier you agree to them. If you do not agree, do not use the service."
      stackedSections
      sections={[
        {
          title: "The service",
          body: "Napier provides deterministic software analysis (dependency, blast-radius, drift and issue classification computed in Rust without a language model), sandbox execution of coding agents against clones of repositories you connect, and per-repository learning measured against your own CI outcomes. Napier's verdicts are predictions to guide review: your tests and CI remain authoritative, and nothing merges automatically on Napier's say-so. Agent diffs become candidates only and must pass Napier's gates and your own review.",
        },
        {
          title: "Accounts and repositories",
          body: "You sign in with GitHub and choose which repositories Napier may clone into its sandbox. You are responsible for your account, for having the right to grant Napier access to those repositories, and for activity under your account. Repository clones used for sandbox runs are disposable working copies; production persistence of analytical results follows the Privacy page.",
        },
        {
          title: "Third-party subscriptions and credentials — your responsibility",
          body: "Napier is not affiliated with, endorsed by, or sponsored by Anthropic, OpenAI, Cursor, Google, Qwen/Alibaba, or OpenCode. Coding agents in Napier (Claude Code, Codex, Cursor Agent, Gemini CLI, Qwen Code, OpenCode) are third-party products that run unmodified under credentials you supply or subscriptions you sign into.\n\nIf you connect your own API key, access token, or subscription login to Napier — including signing into a provider inside an isolated Napier workspace (for example Connect Claude Code or Connect Cursor) — you warrant that you are authorised to use that credential or subscription through Napier, and that your use complies with that provider's terms. Provider terms govern your subscription account; Napier's terms cannot override them.\n\nYou assume the risk that a provider may limit, suspend, or terminate a subscription or credential it believes is used in breach of its terms, and Napier accepts no liability for lost subscription access, usage quota, or account standing caused by provider enforcement. Napier may restrict or disable credential-based or native-login features at any time, including where a provider requires it, without refunding any separate Napier membership fee.\n\nFree models offered through Buildspace (for example OpenCode's $0 models) are provided by their respective providers under their own terms and rate limits, which may throttle or refuse requests at any time.",
        },
        {
          title: "How credentials are handled",
          body: "Credentials you save in Napier (API keys and subscription tokens for headless agents) are encrypted at rest (AES-256-GCM), are decrypted only server-side for your own runs, and are never sent back to your browser — the UI shows at most the last four characters. Subscription logins completed inside a native workspace (Claude Code / Cursor) live only inside your isolated workspace on Napier's sandbox machine; Napier does not receive your provider password. Disconnecting an agent in Napier deletes the stored credential. Napier never sells credentials and never uses one user's credential for another user's runs.",
        },
        {
          title: "Your code and outputs",
          body: "Code you connect remains yours. Agent-produced diffs in the sandbox are outputs generated under your connected provider account and are subject to that provider's terms (including any rights you obtain in outputs). Napier claims no ownership of your repositories or of diffs produced from them. You are responsible for reviewing any agent output before merging it anywhere.",
        },
        {
          title: "Acceptable use",
          body: "Do not use Napier to conduct unauthorised access, to distribute malware, to circumvent provider rate limits or billing, to share credentials you are not entitled to use, or to attack Napier's or providers' infrastructure. Napier applies rate limits and may throttle or refuse runs. Sandbox workspaces are isolated per user; attempting to access another user's workspace, credentials, or results is prohibited.",
        },
        {
          title: "Availability and persistence limits",
          body: "Native workspaces and their persistent logins are stored on sandbox machines and are not guaranteed durable: a machine replacement or redeploy may require you to sign in to a provider again. Napier is provided on an 'as is' and 'as available' basis without warranties of uninterrupted or error-free operation. Free tiers and free models may be throttled, queued, or unavailable when provider quotas are exhausted.",
        },
        {
          title: "Memberships, pricing and billing",
          body: "Paid Napier memberships (Starter, Pro, Advanced) are billed monthly or yearly as shown at checkout, in your local currency with applicable taxes included. Paid plans begin with a 7-day free trial: no charge is made during the trial, and cancelling before it ends avoids any payment.\n\nPayments are processed by Paddle, which acts as merchant of record for Napier membership purchases and handles tax collection and payment processing. Your contract for a Napier membership purchase is with Napier; Paddle's terms govern the payment transaction itself.\n\nSubscriptions renew automatically at the end of each billing period until cancelled. You may cancel anytime through the billing portal linked from your Napier account; cancellation takes effect at the end of the current paid period and you keep full access until then. Prices may change for future billing periods with notice in the product; changes never apply retroactively to a period already paid for.\n\nNapier memberships are separate from third-party subscriptions (for example a Cursor or Claude subscription you hold directly with that provider); Napier does not sell those subscriptions and cannot refund them. Third-party provider charges for API usage under your own keys are billed by the provider to you. Refunds for Napier memberships are governed by our Refund Policy.",
        },
        {
          title: "Limitation of liability",
          body: "To the maximum extent permitted by law, Napier is not liable for indirect, incidental, or consequential damages, lost profits, lost data, or provider enforcement actions arising from your use of the service or of third-party credentials through it. Nothing in these terms limits liability that cannot be limited by law.",
        },
        {
          title: "Changes and contact",
          body: "Napier may update these terms; material changes will be reflected on this page with a new 'last updated' date. Questions about these terms or about deleting your data or credentials: open an issue or contact the project through its public GitHub repository (shuzalniraula-web/napier-software-intellegence).",
        },
      ]}
    />
  ),
});
