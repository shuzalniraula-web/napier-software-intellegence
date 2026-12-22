/**
 * System-issue grouping: the company-language rollup of raw GitHub issues.
 *
 * Repo mode shows issues exactly as they are (technical, per repository).
 * System mode groups the same real issues by what they affect in company
 * terms — authentication, payments, data, frontend, core features,
 * infrastructure — derived only from real signals already on the issue:
 * GitHub labels, touched file paths, and the issue's own title/area text.
 * No issue is rewritten or reclassified by guessing: unmatched issues land
 * in "Other", stated as plainly as matched ones.
 */

export interface IssueGroupInput {
  title: string;
  labels?: string[];
  touchedPaths?: string[];
  /** Extra real text to consider (repository name, detector area, body…). */
  haystack?: string[];
}

export interface IssueGroup<T> {
  id: string;
  label: string;
  issues: T[];
}

const LABELS: Record<string, string> = {
  auth: "Authentication",
  payments: "Payments & orders",
  data: "Data",
  frontend: "Frontend",
  features: "Features & core",
  infra: "Infrastructure & launch",
  other: "Other",
};

const ORDER = ["auth", "payments", "data", "frontend", "features", "infra", "other"];

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

const RULES: Array<{
  id: string;
  test: (haystack: string, paths: string[]) => boolean;
}> = [
  {
    id: "auth",
    test: (hay, paths) =>
      matchesAny(hay, [/auth/, /login/, /sign[- ]?in/, /session/, /oauth/, /credential/, /\btoken\b/]) ||
      paths.some((p) => /auth|session|login|token/i.test(p)),
  },
  {
    id: "payments",
    test: (hay, paths) =>
      matchesAny(hay, [
        /payment/,
        /\border/,
        /checkout/,
        /billing/,
        /invoice/,
        /refund/,
        /stripe/,
        /\bcard/,
      ]) ||
      paths.some((p) => /payment|order|checkout|billing|invoice|refund|stripe/i.test(p)),
  },
  {
    id: "data",
    test: (hay, paths) =>
      matchesAny(hay, [/database/, /migration/, /schema/, /supabase/, /prisma/]) ||
      paths.some((p) => /migration|schema|supabase|prisma/i.test(p)),
  },
  {
    id: "frontend",
    test: (hay, paths) =>
      matchesAny(hay, [/frontend/, /\bui\b/, /\bux\b/, /screen/, /button/, /\bform\b/]) ||
      paths.some(
        (p) =>
          /\/components?\//i.test(p) || /\/pages?\//i.test(p) || /\.tsx$/i.test(p),
      ),
  },
  {
    id: "infra",
    test: (hay, paths) =>
      matchesAny(hay, [
        /fly\.io/,
        /infrastructure/,
        /\binfra\b/,
        /deploy/,
        /docker/,
        /kubernetes/,
        /\bk8s\b/,
        /terraform/,
        /wrangler/,
        /launch config/,
      ]) ||
      paths.some(
        (p) =>
          /\.github\//i.test(p) ||
          /docker|wrangler|terraform/i.test(p) ||
          /(^|\/)infra\//i.test(p),
      ),
  },
  {
    id: "features",
    // Real code anchor (any touched path) with no stronger theme above.
    test: (_hay, paths) => paths.length > 0,
  },
];

export function systemIssueGroupId(issue: IssueGroupInput): string {
  const haystack = [issue.title, ...(issue.labels ?? []), ...(issue.haystack ?? [])]
    .join(" ")
    .toLowerCase();
  const paths = issue.touchedPaths ?? [];
  for (const rule of RULES) {
    if (rule.test(haystack, paths)) return rule.id;
  }
  return "other";
}

export function groupIssuesBySystem<T>(
  issues: T[],
  toInput: (issue: T) => IssueGroupInput,
): Array<IssueGroup<T>> {
  const byId = new Map<string, T[]>();
  for (const issue of issues) {
    const id = systemIssueGroupId(toInput(issue));
    const list = byId.get(id) ?? [];
    list.push(issue);
    byId.set(id, list);
  }
  return ORDER.filter((id) => byId.has(id)).map((id) => ({
    id,
    label: LABELS[id] ?? id,
    issues: byId.get(id)!,
  }));
}
