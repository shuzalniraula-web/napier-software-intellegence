/**
 * Connector catalog — the integrations Napier can plug into, beyond the
 * first-party OAuth connectors (Slack, Jira, Gmail) handled above in the
 * Connectors panel.
 *
 * Honesty rules for every entry:
 *  - `token`: Napier verifies the credential against the provider's real
 *    API (see catalog.server.ts probes), stores it AES-encrypted in
 *    integration_connections, and shows it connected only after the probe
 *    passes. No fake "connected" state.
 *  - `mcp`: the vendor hosts an official MCP server; we ship the verified
 *    endpoint URL as a copyable client config. The agent connects directly
 *    to the vendor — Napier stores nothing.
 *  - `docs`: no Napier-side connection exists yet; the card links the
 *    vendor's own setup guide so users are never misled by a dead button.
 */

export type TokenConnectorId =
  | "datadog"
  | "sentry"
  | "grafana"
  | "newrelic"
  | "pagerduty"
  | "linear"
  | "gitlab"
  | "vercel"
  | "cloudflare"
  | "stripe";

export const TOKEN_CONNECTOR_IDS: TokenConnectorId[] = [
  "datadog",
  "sentry",
  "grafana",
  "newrelic",
  "pagerduty",
  "linear",
  "gitlab",
  "vercel",
  "cloudflare",
  "stripe",
];

export const isTokenConnectorId = (value: string): value is TokenConnectorId =>
  (TOKEN_CONNECTOR_IDS as string[]).includes(value);

export type ConnectorField = {
  name: string;
  label: string;
  placeholder: string;
  required?: boolean;
  hint?: string;
};

export type CatalogEntry = {
  id: string;
  name: string;
  category: string;
  blurb: string;
  connect:
    | { type: "token"; fields: ConnectorField[] }
    | { type: "mcp"; url: string; note?: string }
    | { type: "docs"; url: string };
};

export const CONNECTOR_CATEGORIES = [
  "Observability & incidents",
  "Issues & projects",
  "Chat & comms",
  "CI/CD & deploy",
  "Data",
  "Docs & design",
  "Business",
  "Security",
] as const;

const token = (fields: ConnectorField[]): CatalogEntry["connect"] => ({ type: "token", fields });
const mcp = (url: string, note?: string): CatalogEntry["connect"] => ({ type: "mcp", url, note });
const docs = (url: string): CatalogEntry["connect"] => ({ type: "docs", url });

export const CONNECTOR_CATALOG: CatalogEntry[] = [
  // ---- Observability & incidents ----
  {
    id: "datadog",
    name: "Datadog",
    category: "Observability & incidents",
    blurb: "Metrics, traces, logs and monitors next to the code that caused them.",
    connect: token([
      { name: "apiKey", label: "API key", placeholder: "Datadog API key", required: true },
      {
        name: "appKey",
        label: "Application key",
        placeholder: "Datadog APPLICATION key",
        required: true,
        hint: "Organization settings → API keys / Application keys (US site).",
      },
    ]),
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "Observability & incidents",
    blurb: "Real exceptions with stack traces, linked to the files Napier maps.",
    connect: token([
      {
        name: "token",
        label: "Auth token",
        placeholder: "sntrys_…",
        required: true,
        hint: "Settings → Account → API → Auth Tokens (read scopes: org:read, project:read, event:read).",
      },
    ]),
  },
  {
    id: "grafana",
    name: "Grafana",
    category: "Observability & incidents",
    blurb: "Dashboards and alerts beside the services they watch.",
    connect: token([
      {
        name: "instanceUrl",
        label: "Instance URL",
        placeholder: "https://grafana.example.com",
        required: true,
      },
      {
        name: "token",
        label: "Service account token",
        placeholder: "glsa_…",
        required: true,
      },
    ]),
  },
  {
    id: "newrelic",
    name: "New Relic",
    category: "Observability & incidents",
    blurb: "APM errors and slow transactions mapped to your dependency graph.",
    connect: token([
      {
        name: "apiKey",
        label: "User API key",
        placeholder: "NRAK-…",
        required: true,
        hint: "Profile settings → API keys → User key.",
      },
    ]),
  },
  {
    id: "pagerduty",
    name: "PagerDuty",
    category: "Observability & incidents",
    blurb: "Who got paged, when, and what shipped right before it.",
    connect: token([
      {
        name: "apiToken",
        label: "API token",
        placeholder: "PagerDuty API token",
        required: true,
      },
    ]),
  },
  {
    id: "honeycomb",
    name: "Honeycomb",
    category: "Observability & incidents",
    blurb: "High-cardinality traces for the weird questions metrics can't answer.",
    connect: docs("https://docs.honeycomb.io/"),
  },
  {
    id: "dynatrace",
    name: "Dynatrace",
    category: "Observability & incidents",
    blurb: "AI-rooted APM incidents joined to the topology Napier already knows.",
    connect: docs("https://docs.dynatrace.com/"),
  },
  {
    id: "splunk",
    name: "Splunk",
    category: "Observability & incidents",
    blurb: "Log searches that start from a Napier-flagged file, not a blank query box.",
    connect: docs("https://help.splunk.com/"),
  },
  {
    id: "elastic",
    name: "Elastic Observability",
    category: "Observability & incidents",
    blurb: "Logs, metrics and APM under one search, next to deploy markers.",
    connect: docs("https://www.elastic.co/observability"),
  },
  {
    id: "statuspage",
    name: "Statuspage",
    category: "Observability & incidents",
    blurb: "Public incident communication fed by the same evidence Napier stores.",
    connect: docs("https://www.atlassian.com/incident-management/statuspage"),
  },
  // ---- Issues & projects ----
  {
    id: "linear",
    name: "Linear",
    category: "Issues & projects",
    blurb: "Cycles and issues beside the blast radius of fixing them.",
    connect: token([
      {
        name: "apiKey",
        label: "Personal API key",
        placeholder: "lin_api_…",
        required: true,
        hint: "Settings → Account → Security & access → Personal API keys.",
      },
    ]),
  },
  {
    id: "gitlab",
    name: "GitLab",
    category: "Issues & projects",
    blurb: "Merge requests and pipelines for teams whose code lives on GitLab.",
    connect: token([
      {
        name: "token",
        label: "Personal access token",
        placeholder: "glpat-…",
        required: true,
        hint: "User settings → Access tokens (read_api scope is enough).",
      },
    ]),
  },
  {
    id: "bitbucket",
    name: "Bitbucket",
    category: "Issues & projects",
    blurb: "PRs and pipelines through the Atlassian MCP server.",
    connect: mcp("https://mcp.atlassian.com/v2/mcp", "One Atlassian sign-in covers Bitbucket, Jira and Confluence."),
  },
  {
    id: "asana",
    name: "Asana",
    category: "Issues & projects",
    blurb: "Work tracked beside the code changes it requested.",
    connect: mcp("https://mcp.asana.com/v2/mcp", "Sign in with your Asana account in the agent."),
  },
  {
    id: "clickup",
    name: "ClickUp",
    category: "Issues & projects",
    blurb: "Tasks and docs for teams running engineering work in ClickUp.",
    connect: docs("https://clickup.com/integrations"),
  },
  {
    id: "monday",
    name: "Monday.com",
    category: "Issues & projects",
    blurb: "Boards and updates connected to the repos they plan around.",
    connect: docs("https://monday.com/dev"),
  },
  {
    id: "trello",
    name: "Trello",
    category: "Issues & projects",
    blurb: "Boards for small teams, linked to the changes they trigger.",
    connect: docs("https://developer.atlassian.com/cloud/trello/"),
  },
  {
    id: "basecamp",
    name: "Basecamp",
    category: "Issues & projects",
    blurb: "Client-facing project threads next to delivery evidence.",
    connect: docs("https://basecamp.com/help/features/api_docs"),
  },
  // ---- Chat & comms ----
  {
    id: "discord",
    name: "Discord",
    category: "Chat & comms",
    blurb: "Community and team alerts where your users already talk (webhooks).",
    connect: docs("https://discord.com/developers/docs/intro"),
  },
  {
    id: "telegram",
    name: "Telegram",
    category: "Chat & comms",
    blurb: "Bot alerts to the phone in your pocket, no extra app required.",
    connect: docs("https://core.telegram.org/bots/api"),
  },
  {
    id: "msteams",
    name: "Microsoft Teams",
    category: "Chat & comms",
    blurb: "Incident channels and approvals inside Microsoft 365.",
    connect: docs("https://learn.microsoft.com/en-us/microsoftteams/platform/"),
  },
  {
    id: "googlechat",
    name: "Google Chat",
    category: "Chat & comms",
    blurb: "Space notifications from Google Workspace without leaving Gmail's org.",
    connect: docs("https://developers.google.com/chat"),
  },
  {
    id: "mattermost",
    name: "Mattermost",
    category: "Chat & comms",
    blurb: "Self-hosted chat with GitHub/Jira events in incident channels.",
    connect: docs("https://developers.mattermost.com/integrate/"),
  },
  // ---- CI/CD & deploy ----
  {
    id: "vercel",
    name: "Vercel",
    category: "CI/CD & deploy",
    blurb: "Deployments and preview URLs tied to the commits that shipped them.",
    connect: token([
      {
        name: "token",
        label: "Access token",
        placeholder: "Vercel token",
        required: true,
        hint: "Settings → Tokens.",
      },
    ]),
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    category: "CI/CD & deploy",
    blurb: "Workers/pages deploys and edge errors beside the code behind them.",
    connect: token([
      {
        name: "token",
        label: "API token",
        placeholder: "Cloudflare API token",
        required: true,
        hint: "My Profile → API Tokens (read-only template is enough).",
      },
    ]),
  },
  {
    id: "netlify",
    name: "Netlify",
    category: "CI/CD & deploy",
    blurb: "Preview deploys and build logs for every branch Napier reviews.",
    connect: docs("https://docs.netlify.com/"),
  },
  {
    id: "circleci",
    name: "CircleCI",
    category: "CI/CD & deploy",
    blurb: "Pipeline outcomes joined to Napier verdicts on the same commits.",
    connect: docs("https://circleci.com/docs/"),
  },
  {
    id: "buildkite",
    name: "Buildkite",
    category: "CI/CD & deploy",
    blurb: "Hybrid CI runs and agent jobs with the same evidence trail.",
    connect: docs("https://buildkite.com/docs"),
  },
  {
    id: "render",
    name: "Render",
    category: "CI/CD & deploy",
    blurb: "Deploy events and logs for services that live on Render.",
    connect: docs("https://render.com/docs"),
  },
  // ---- Data ----
  {
    id: "snowflake",
    name: "Snowflake",
    category: "Data",
    blurb: "Warehouse queries from the agent, scoped by your Snowflake grants.",
    connect: docs("https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp"),
  },
  {
    id: "bigquery",
    name: "BigQuery",
    category: "Data",
    blurb: "Warehouse tables and jobs next to the pipelines that fill them.",
    connect: docs("https://cloud.google.com/bigquery/docs"),
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    category: "Data",
    blurb: "Schema-aware SQL from your agent (DbHub MCP, read-only DSN recommended).",
    connect: mcp("", "Use the DbHub snippet: npx @bytebase/dbhub --dsn postgres://… (read-only user)."),
  },
  {
    id: "mongodb",
    name: "MongoDB",
    category: "Data",
    blurb: "Collections and query shapes beside the code that writes them.",
    connect: docs("https://www.mongodb.com/docs/"),
  },
  {
    id: "redis",
    name: "Redis",
    category: "Data",
    blurb: "Cache keys and queues your services depend on, made visible.",
    connect: docs("https://redis.io/docs/"),
  },
  // ---- Docs & design ----
  {
    id: "notion",
    name: "Notion",
    category: "Docs & design",
    blurb: "Specs and runbooks the agent can read while it works.",
    connect: mcp("https://mcp.notion.com/mcp", "Sign in with Notion in your MCP client."),
  },
  {
    id: "figma",
    name: "Figma",
    category: "Docs & design",
    blurb: "Design context straight into implementation tasks.",
    connect: mcp("https://mcp.figma.com/mcp", "Sign in with Figma in your MCP client."),
  },
  {
    id: "confluence",
    name: "Confluence",
    category: "Docs & design",
    blurb: "Team knowledge pages as evidence for agent decisions.",
    connect: mcp("https://mcp.atlassian.com/v2/mcp", "One Atlassian sign-in covers Confluence, Jira and Bitbucket."),
  },
  {
    id: "box",
    name: "Box",
    category: "Docs & design",
    blurb: "Shared files and folders your agents can finally read.",
    connect: mcp("https://mcp.box.com", "Box hosts the MCP endpoint; enable it in the Box admin console."),
  },
  // ---- Business ----
  {
    id: "stripe",
    name: "Stripe",
    category: "Business",
    blurb: "Payments, billing and checkout errors tied to the code that charges.",
    connect: token([
      {
        name: "secretKey",
        label: "Restricted or secret key",
        placeholder: "sk_live_… / rk_live_…",
        required: true,
        hint: "Developers → API keys. A restricted read-only key is ideal.",
      },
    ]),
  },
  {
    id: "salesforce",
    name: "Salesforce",
    category: "Business",
    blurb: "CRM context for customer-facing incidents and changes.",
    connect: docs("https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/index.html"),
  },
  {
    id: "hubspot",
    name: "HubSpot",
    category: "Business",
    blurb: "Customer tickets and impact in the incidents your team triages.",
    connect: docs("https://developers.hubspot.com/docs"),
  },
  {
    id: "shopify",
    name: "Shopify",
    category: "Business",
    blurb: "Store, orders and webhooks behind the code that serves them.",
    connect: docs("https://shopify.dev/docs"),
  },
  // ---- Security ----
  {
    id: "snyk",
    name: "Snyk",
    category: "Security",
    blurb: "Vulnerable dependencies ranked by the blast radius Napier computes.",
    connect: docs("https://docs.snyk.io/"),
  },
  {
    id: "vanta",
    name: "Vanta",
    category: "Security",
    blurb: "Compliance evidence gathered from the same systems Napier maps.",
    connect: docs("https://docs.vanta.com/"),
  },
  {
    id: "okta",
    name: "Okta",
    category: "Security",
    blurb: "Identity and access reviews beside the services they protect.",
    connect: docs("https://developer.okta.com/docs/"),
  },
];

export const catalogEntry = (id: string) => CONNECTOR_CATALOG.find((e) => e.id === id);
