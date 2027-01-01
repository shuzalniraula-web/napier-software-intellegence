/** Read-only check: do public.customers / public.subscriptions exist, and how many rows? */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
function loadEnv(file) {
  const env = {};
  if (!existsSync(join(root, file))) return env;
  for (const line of readFileSync(join(root, file), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}
const env = { ...loadEnv(".env"), ...loadEnv(".dev.vars") };
const url = env.SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing in .env"); process.exit(1); }
console.log("service key shape: len", key.length, "prefix", key.slice(0, 6), "dots", (key.match(/\./g) || []).length);

for (const table of ["customers", "subscriptions"]) {
  const r = await fetch(`${url}/rest/v1/${table}?select=*&limit=3`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const text = await r.text();
  console.log(table, "status", r.status, text.slice(0, 220));
}
