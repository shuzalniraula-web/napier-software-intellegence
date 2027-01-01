import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/PublicInfoPage";

export const Route = createFileRoute("/privacy")({
  component: () => (
    <PublicInfoPage
      eyebrow="Legal"
      title="Privacy Policy"
      intro="Last updated: 1 January 2027. This page explains what data Napier processes, why, and who it goes to — in the same plain terms Napier uses everywhere else: no invented claims, no silent fallbacks."
      stackedSections
      sections={[
        {
          title: "What Napier collects",
          body: "Account data from GitHub sign-in (your GitHub user id and the access needed to read repositories you connect). The repositories you choose to connect or analyse, including clones created in Napier's sandbox for agent runs. Prompts you send to agents and the outputs and diffs they produce in your workspace. Agent credentials you choose to save (API keys or subscription tokens for headless runs), stored encrypted as described below. Technical data needed to operate the service: session tokens in your browser's local storage, and rate-limit counters keyed by caller.",
        },
        {
          title: "How your data is used",
          body: "To analyse your repositories (dependency graphs, blast radius, drift, issue classification), to run coding agents in your sandbox clone, and to learn from your own repository's outcomes — verdicts are compared only with that repository's own CI results, never with another customer's data. Napier's deterministic engines compute verdicts without sending your code to a language model; code is sent to a model provider only when you run an agent or chat feature backed by that provider, under the credential in effect for that run.",
        },
        {
          title: "Payments",
          body: "Napier membership payments are processed by Paddle, our payment provider and merchant of record. When you subscribe, Paddle collects your email address and payment details directly — Napier never receives or stores your card number. To operate your membership, Napier stores the Paddle customer ID, the email you provided at checkout, and your subscription ID, status, plan (price/product) IDs and any scheduled plan changes, mirrored from Paddle's verified webhooks. Managing your payment method, cancelling, and viewing invoices happens in Paddle's hosted customer portal; Paddle's privacy policy governs data it processes as payment provider.",
        },
        {
          title: "Credentials and subscription logins",
          body: "Saved agent credentials are encrypted at rest (AES-256-GCM with a server-side key), decrypted only on the server for your own runs, and never returned to the browser (the UI shows at most the last four characters). Subscription logins you complete inside a native workspace (Claude Code, Cursor) happen in your browser against the provider, and the resulting login lives only inside your isolated workspace home directory on the sandbox machine — Napier does not receive your provider password or session token for that path. Disconnecting an agent deletes its stored credential.",
        },
        {
          title: "Who processes your data",
          body: "Infrastructure providers that host Napier: Cloudflare (web workers and the Rust analysis workers) and Supabase (account and encrypted credential storage). Paddle (payment processing and merchant of record for membership purchases). Optional agent workspaces, when an operator enables them, run on a self-hosted sandbox server. Model/agent providers you choose to run: Anthropic, OpenAI, Cursor, Google, Qwen/Alibaba, OpenCode and other OpenCode providers, and GitHub for repository access. Free-model runs use the provider's free tier under its terms. Napier does not sell personal data.",
        },
        {
          title: "Retention and deletion",
          body: "Analytical results and per-repository learning records are kept while your workspace is active so the product works. Membership records (customer/subscription IDs and status) are kept while your subscription is active, and afterwards only as needed for billing records and dispute handling. Sandbox clones and native-workspace logins live on the sandbox machine for the machine's lifetime and are not guaranteed durable across redeploys. You may delete saved agent credentials at any time by disconnecting the agent. To request deletion of your account data, contact the project through its public GitHub repository (shuzalniraula-web/napier-software-intellegence) and Napier will delete it and confirm.",
        },
        {
          title: "Your rights and contact",
          body: "You may ask what data Napier holds about you, request its correction or deletion, and withdraw connected credentials at any time. Because Napier learning is computed per repository from that repository's own outcomes, deleting a repository's data removes its learned record. Questions or requests: the public GitHub repository above. This policy describes Napier's current operation; material changes will update the 'last updated' date on this page.",
        },
      ]}
    />
  ),
});
