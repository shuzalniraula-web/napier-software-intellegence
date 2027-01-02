/**
 * Clear stale live-health incidents created by the `intelegence` URL typo.
 * Deletes ONLY monitoring rows whose stored target URL contains the typo —
 * no other rows are touched. Prints counts before/after (no secret values).
 *
 * Run: OFFLINE_DB_URL=<your supabase postgres url> node scripts/paddle/clear-typo-incidents.mjs
 * (Connects via psql if available; otherwise use the Supabase SQL editor snippet printed at the end.)
 */
import { execFileSync } from "node:child_process";

const SQL_BEFORE = `select count(*) as typo_rows from public.live_health_targets where target_url like '%intelegence%';`;
const SQL_DELETE = `delete from public.live_health_targets where target_url like '%intelegence%';`;

const dbUrl = process.env.OFFLINE_DB_URL || process.env.DATABASE_URL || "";
if (!dbUrl) {
  console.log("No DATABASE_URL in env — run this in the Supabase SQL editor instead:\n");
  console.log(SQL_BEFORE);
  console.log(SQL_DELETE);
  console.log(SQL_BEFORE);
  process.exit(0);
}
function psql(sql) {
  return execFileSync("psql", [dbUrl, "-t", "-A", "-c", sql], { encoding: "utf8" }).trim();
}
console.log("before:", psql(SQL_BEFORE));
console.log("deleted:", psql(SQL_DELETE + "\nselect 'done';"));
console.log("after:", psql(SQL_BEFORE));
