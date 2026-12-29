-- Token-based connector catalog (Datadog, Sentry, Grafana, New Relic,
-- PagerDuty, Linear, GitLab, Vercel, Cloudflare, Stripe). Tokens are stored
-- AES-256-GCM encrypted in `secrets`, same as Slack/Jira/Gmail connections.
-- Apply with: supabase db push   (or paste into the Supabase SQL editor)

alter table public.integration_connections drop constraint if exists integration_connections_kind_check;

alter table public.integration_connections add constraint integration_connections_kind_check
  check (kind in (
    'slack', 'jira', 'gmail',
    'datadog', 'sentry', 'grafana', 'newrelic', 'pagerduty',
    'linear', 'gitlab', 'vercel', 'cloudflare', 'stripe'
  ));
