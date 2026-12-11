/**
 * The industry layer: every company's lessons are private gold, and the whole
 * point of a network is that the aggregate is worth more than any single hoard.
 *
 * This module turns a workspace's own consequence lessons into anonymised
 * buckets — a language role, a well-known domain word, and the lesson kind —
 * and aggregates them across all Napier workspaces. What leaves a company is
 * never its repository, its paths, its dates or its evidence: only counts
 * inside buckets coarse enough that no single contributor can be identified,
 * and never published at all until enough distinct companies contribute.
 */

/** The well-known domain words that carry industry signal. */
const DOMAIN_WORDS = new Set([
  "billing",
  "checkout",
  "payment",
  "payments",
  "auth",
  "authentication",
  "user",
  "users",
  "account",
  "accounts",
  "order",
  "orders",
  "cart",
  "catalog",
  "product",
  "products",
  "search",
  "notification",
  "notifications",
  "email",
  "report",
  "reports",
  "admin",
  "dashboard",
  "settings",
  "profile",
  "invoice",
  "subscription",
  "webhook",
  "webhooks",
  "migration",
  "migrations",
  "schema",
  "database",
  "cache",
  "queue",
  "worker",
  "middleware",
  "session",
  "token",
  "permission",
  "permissions",
  "upload",
  "download",
  "export",
  "import",
  "validation",
  "logging",
  "metrics",
]);

function normalize(path: string) {
  return path.replace(/\\/g, "/").replace(/^\.?\//, "");
}

/** Coarse role from the path shape — no company-specific directory names. */
export function roleOfPath(path: string | null): string {
  if (!path) return "unknown";
  const value = normalize(path);
  const name = value.split("/").pop() ?? "";
  if (/\.(test|spec|e2e)\.[cm]?[jt]sx?$/.test(name)) return "test";
  if (/(^|\/)(__tests__|tests?|e2e|cypress|playwright)\//.test(value)) return "test";
  if (/(^|\/)routes\/api\./.test(value) || (/(^|\/)api\./.test(value) && /\//.test(value)))
    return "api";
  if (/(^|\/)routes\//.test(value)) return "route";
  if (/(^|\/)(components?|pages?|views?)\//.test(value)) return "component";
  if (/(^|\/)(hooks?|use[A-Z])/.test(value)) return "hook";
  if (/(^|\/)server\//.test(value)) return "server";
  if (/(^|\/)(lib|utils?|helpers?|shared)\//.test(value)) return "lib";
  return "other";
}

/** The first well-known domain word in the path, or "other". */
export function domainOfPath(path: string | null): string {
  if (!path) return "other";
  for (const segment of normalize(path).toLowerCase().split("/")) {
    const word = segment.replace(/\.[^.]+$/, "").replace(/[^a-z]/g, "");
    if (DOMAIN_WORDS.has(word)) return word;
  }
  return "other";
}

export type LessonBucket = {
  role: string;
  domain: string;
  kind: string;
  key: string;
};

/** The anonymous bucket a lesson contributes to. */
export function bucketFor(path: string | null, kind: string): LessonBucket {
  const role = roleOfPath(path);
  const domain = domainOfPath(path);
  return { role, domain, kind, key: `${role}|${domain}|${kind}` };
}

/* ----------------------------- aggregation ------------------------------ */

export type BucketAggregate = {
  bucket: LessonBucket;
  lessons: number;
  reviews: number;
  resolved: number;
  breaks: number;
  caught: number;
  misses: number;
  falseAlarms: number;
  /** distinct contributors, as salted hashes — never identities */
  contributors: string[];
};

/** Merges one workspace's lessons into bucket aggregates. */
export function aggregateLessons(
  lessons: Array<{
    path: string | null;
    kind: string;
    reviews: number;
    resolved: number;
    breaks: number;
    caught: number;
    misses: number;
    falseAlarms: number;
  }>,
): BucketAggregate[] {
  const buckets = new Map<string, BucketAggregate>();
  for (const lesson of lessons) {
    const bucket = bucketFor(lesson.path, lesson.kind);
    const entry =
      buckets.get(bucket.key) ??
      {
        bucket,
        lessons: 0,
        reviews: 0,
        resolved: 0,
        breaks: 0,
        caught: 0,
        misses: 0,
        falseAlarms: 0,
        contributors: [],
      };
    entry.lessons += 1;
    entry.reviews += lesson.reviews;
    entry.resolved += lesson.resolved;
    entry.breaks += lesson.breaks;
    entry.caught += lesson.caught;
    entry.misses += lesson.misses;
    entry.falseAlarms += lesson.falseAlarms;
    buckets.set(bucket.key, entry);
  }
  return [...buckets.values()];
}

/** A cohort this small could be one company published under a nickname. */
export const MIN_COHORT = 3;

export type IndustryPrior = {
  bucket: LessonBucket;
  breakRatePercent: number | null;
  baseRatePercent: number | null;
  lift: number | null;
  catchRatePercent: number | null;
  samples: number;
  outcomes: number;
  companies: number;
  /** plain language, safe to quote */
  headline: string;
  detail: string;
};

/**
 * The published form of a bucket aggregate: rounded, cohort-checked, and free
 * of anything that identifies a contributor.
 */
export function industryPrior(aggregate: BucketAggregate): IndustryPrior | null {
  if (aggregate.contributors.length < MIN_COHORT) return null;
  const breakRate = aggregate.resolved ? aggregate.breaks / aggregate.resolved : null;
  const catchRate = aggregate.breaks ? aggregate.caught / aggregate.breaks : null;
  const noun = aggregate.breaks === 1 ? "change" : "changes";
  return {
    bucket: aggregate.bucket,
    breakRatePercent: breakRate === null ? null : Math.round(breakRate * 100),
    baseRatePercent: null,
    lift: null,
    catchRatePercent: catchRate === null ? null : Math.round(catchRate * 100),
    samples: aggregate.lessons,
    outcomes: aggregate.resolved,
    companies: aggregate.contributors.length,
    headline:
      breakRate === null
        ? `Across ${aggregate.contributors.length} companies, ${aggregate.reviews} changes like this have been reviewed.`
        : `Across ${aggregate.contributors.length} companies, ${Math.round(breakRate * 100)}% of changes like this broke something (${aggregate.resolved} observed outcomes).`,
    detail: `This is an industry benchmark, not your own history: ${aggregate.reviews} reviewed changes in ${aggregate.bucket.role} code${aggregate.bucket.domain === "other" ? "" : ` touching ${aggregate.bucket.domain}`}, kind "${aggregate.bucket.kind}". Napier's guard caught ${Math.round((catchRate ?? 0) * 100)}% of the ones that broke.`,
  };
}

/**
 * The blend: a company's own evidence always wins; the industry layer only
 * speaks when the company has nothing to say. That keeps every verdict owned
 * by the company that earned it, while new companies start from day one.
 */
export function blendWithIndustry<T extends { matched: boolean }>(
  own: T,
  prior: IndustryPrior | null,
): { own: T; industry: IndustryPrior | null; industryOnly: boolean } {
  return { own, industry: prior, industryOnly: !own.matched && prior !== null };
}