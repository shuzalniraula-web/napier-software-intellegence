import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadStoredLessons } from "@/lib/consequence-memory.server";
import {
  aggregateLessons,
  industryPrior,
  type BucketAggregate,
  type IndustryPrior,
  type LessonBucket,
} from "@/lib/industry-memory";

/**
 * The server side of the industry layer.
 *
 * Contribution is automatic and anonymous: on every outcome the workspace's
 * own lessons are bucketed and merged into a shared table under a salted
 * pseudonym, so Napier can count distinct companies without knowing who they
 * are. Reads are cohort-suppressed: a bucket is only published once enough
 * distinct companies contribute that no single one can be picked out.
 *
 * Everything degrades quietly: no table, no salt, or a transient error means
 * the layer stays silent and the product works exactly as before.
 */

let available = true;

/** A bucket this small could be one company published under a nickname. */
const MIN_COHORT = 3;

function tableMissing(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    /could not find the table|does not exist/i.test(error.message ?? "")
  );
}

/** A salted pseudonym for the contributor. The salt is a server secret. */
function pseudonym(workspaceId: string) {
  const salt = (process.env["NAPIER_PRIVACY_SALT"] ?? process.env["NYKST_PRIVACY_SALT"])?.trim();
  if (!salt) return null;
  return createHash("sha256").update(`${salt}:${workspaceId}`).digest("hex").slice(0, 24);
}

type PriorRow = {
  bucket_key: string;
  role: string;
  domain: string;
  kind: string;
  lessons: number;
  reviews: number;
  resolved: number;
  breaks: number;
  caught: number;
  misses: number;
  false_alarms: number;
  contributors: string[];
};

async function readRow(bucketKey: string): Promise<PriorRow | null> {
  const { data, error } = await (
    supabaseAdmin as unknown as {
      from(name: string): {
        select(columns: string): {
          eq(column: string, value: string): { maybeSingle(): Promise<{ data: PriorRow | null; error: unknown }> };
        };
      };
    }
  )
    .from("nykst_industry_priors")
    .select(
      "bucket_key, role, domain, kind, lessons, reviews, resolved, breaks, caught, misses, false_alarms, contributors",
    )
    .eq("bucket_key", bucketKey)
    .maybeSingle();
  if (error) return null;
  return (data as PriorRow | null) ?? null;
}

/** Merges this workspace's lessons into the shared, anonymous table. */
export async function contributeIndustryPriors(workspaceId: string): Promise<number> {
  if (!available) return 0;
  const contributor = pseudonym(workspaceId);
  if (!contributor) return 0; // no salt: counting distinct companies is impossible, so stay silent
  let lessons: Awaited<ReturnType<typeof loadStoredLessons>>;
  try {
    lessons = await loadStoredLessons(workspaceId);
  } catch {
    return 0;
  }
  if (!lessons.length) return 0;
  const aggregates = aggregateLessons(lessons);
  let contributed = 0;
  for (const aggregate of aggregates) {
    try {
      const existing = await readRow(aggregate.bucket.key);
      const merged: BucketAggregate = existing
        ? {
            bucket: { ...aggregate.bucket },
            lessons: Number(existing.lessons) + aggregate.lessons,
            reviews: Number(existing.reviews) + aggregate.reviews,
            resolved: Number(existing.resolved) + aggregate.resolved,
            breaks: Number(existing.breaks) + aggregate.breaks,
            caught: Number(existing.caught) + aggregate.caught,
            misses: Number(existing.misses) + aggregate.misses,
            falseAlarms: Number(existing.false_alarms) + aggregate.falseAlarms,
            contributors: [...new Set([...(existing.contributors ?? []), contributor])],
          }
        : { ...aggregate, contributors: [contributor] };
      const { error } = await (
        supabaseAdmin as unknown as {
          from(name: string): {
            upsert(row: Record<string, unknown>, options: { onConflict: string }): Promise<{ error: unknown }>;
          };
        }
      )
        .from("nykst_industry_priors")
        .upsert(
          {
            bucket_key: merged.bucket.key,
            role: merged.bucket.role,
            domain: merged.bucket.domain,
            kind: merged.bucket.kind,
            lessons: merged.lessons,
            reviews: merged.reviews,
            resolved: merged.resolved,
            breaks: merged.breaks,
            caught: merged.caught,
            misses: merged.misses,
            false_alarms: merged.falseAlarms,
            contributors: merged.contributors,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "bucket_key" },
        );
      if (error) {
        if (tableMissing(error as { code?: string; message?: string })) available = false;
        continue;
      }
      contributed += 1;
    } catch {
      // One bucket failing must never stop the others.
    }
  }
  return contributed;
}

/** The published industry prior for a bucket, or null when it can't be told safely. */
export async function industryPriorFor(bucket: LessonBucket): Promise<IndustryPrior | null> {
  if (!available) return null;
  try {
    const row = await readRow(bucket.key);
    if (!row) return null;
    if ((row.contributors ?? []).length < MIN_COHORT) return null;
    const prior = industryPrior({
      bucket,
      lessons: Number(row.lessons),
      reviews: Number(row.reviews),
      resolved: Number(row.resolved),
      breaks: Number(row.breaks),
      caught: Number(row.caught),
      misses: Number(row.misses),
      falseAlarms: Number(row.false_alarms),
      contributors: row.contributors ?? [],
    });
    return prior;
  } catch {
    return null;
  }
}

/**
 * The strongest published industry benchmarks: the buckets with the most
 * verified outcomes that pass the cohort floor. Cohort suppression happens
 * here, so a small bucket never reaches a reader.
 */
export async function topIndustryPriors(limit = 8): Promise<IndustryPrior[]> {
  if (!available) return [];
  try {
    const rows = await (
      supabaseAdmin as unknown as {
        from(name: string): {
          select(columns: string): {
            order(column: string, options: { ascending: boolean }): {
              limit(count: number): Promise<{ data: PriorRow[] | null; error: unknown }>;
            };
          };
        };
      }
    )
      .from("nykst_industry_priors")
      .select(
        "bucket_key, role, domain, kind, lessons, reviews, resolved, breaks, caught, misses, false_alarms, contributors",
      )
      .order("resolved", { ascending: false })
      .limit(60);
    if (rows.error) return [];
    const priors = (rows.data ?? [])
      .filter((row) => (row.contributors ?? []).length >= MIN_COHORT)
      .slice(0, limit)
      .map((row) =>
        industryPrior({
          bucket: {
            role: row.role,
            domain: row.domain,
            kind: row.kind,
            key: row.bucket_key,
          },
          lessons: Number(row.lessons),
          reviews: Number(row.reviews),
          resolved: Number(row.resolved),
          breaks: Number(row.breaks),
          caught: Number(row.caught),
          misses: Number(row.misses),
          falseAlarms: Number(row.false_alarms),
          contributors: row.contributors ?? [],
        }),
      )
      .filter((prior): prior is IndustryPrior => prior !== null);
    return priors;
  } catch {
    return [];
  }
}

/** Whether the industry layer has anything to say right now. */
export async function industryLayerHealth() {
  if (!available) return { available: false, saltConfigured: Boolean((process.env["NAPIER_PRIVACY_SALT"] ?? process.env["NYKST_PRIVACY_SALT"])) };
  return { available: true, saltConfigured: Boolean((process.env["NAPIER_PRIVACY_SALT"] ?? process.env["NYKST_PRIVACY_SALT"])) };
}