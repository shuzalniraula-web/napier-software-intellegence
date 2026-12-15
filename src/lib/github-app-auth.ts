import { createSign } from "node:crypto";

/**
 * GitHub App authentication: RS256 app JWT → installation access token.
 *
 * This is the write channel. With it Napier can post the blast-radius verdict
 * as a real GitHub check run — required by branch protection, so the pipeline
 * itself cannot merge a change the gate blocks. It activates only when both
 * GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY are configured; otherwise every
 * helper here reports "not configured" and callers keep their current,
 * read-only behaviour.
 */

const GITHUB_API = "https://api.github.com";
const USER_AGENT = "napier-software-intelligence";

function appId() {
  return process.env["GITHUB_APP_ID"]?.trim() || "";
}

/** Accepts a PEM with real newlines or \n escapes, with or without headers. */
export function normalizePrivateKey(raw: string) {
  const value = raw.replace(/\\n/g, "\n").trim();
  if (value.startsWith("-----BEGIN")) return value;
  const body = value
    .replace(/-----BEGIN[^-]+-----/g, "")
    .replace(/-----END[^-]+-----/g, "")
    .replace(/\s+/g, "");
  if (!body) throw new Error("GITHUB_APP_PRIVATE_KEY is empty.");
  return `-----BEGIN PRIVATE KEY-----\n${(body.match(/.{1,64}/g) ?? []).join("\n")}\n-----END PRIVATE KEY-----`;
}

export function githubAppConfigured() {
  return Boolean(appId()) && Boolean(process.env["GITHUB_APP_PRIVATE_KEY"]?.trim());
}

function base64url(value: string | Buffer) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * A short-lived JWT the App identifies itself with. GitHub allows at most
 * ten minutes; thirty seconds of drift allowance keeps clock skew safe.
 */
export function createAppJwt(now = Date.now()) {
  const id = appId();
  const key = process.env["GITHUB_APP_PRIVATE_KEY"];
  if (!id || !key) throw new Error("The GitHub App write channel is not configured.");
  const iat = Math.floor(now / 1000) - 30;
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat, exp: iat + 9 * 60, iss: id }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  signer.end();
  let signature: Buffer;
  try {
    signature = signer.sign(normalizePrivateKey(key));
  } catch {
    throw new Error(
      "GITHUB_APP_PRIVATE_KEY is not a valid RSA private key. Paste the full PEM GitHub generates.",
    );
  }
  return `${header}.${payload}.${base64url(signature)}`;
}

export type InstallationToken = { token: string; expiresAt: number };

// Worker isolates are short-lived, but a PR gate can make many calls, so a
// per-isolate token cache keeps every posting run to one token exchange.
const tokenCache = new Map<string, InstallationToken>();

export async function installationToken(
  installationId: string | number,
  now = Date.now(),
): Promise<InstallationToken> {
  const key = String(installationId);
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt - now > 60_000) return cached;
  const response = await fetch(
    `${GITHUB_API}/app/installations/${encodeURIComponent(key)}/access_tokens`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${createAppJwt(now)}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": USER_AGENT,
      },
    },
  );
  const body = (await response.json().catch(() => null)) as {
    token?: string;
    expires_at?: string;
    message?: string;
  } | null;
  if (!response.ok || !body?.token)
    throw new Error(body?.message ?? `GitHub refused the installation token (${response.status})`);
  const token = {
    token: body.token,
    expiresAt: Date.parse(body.expires_at ?? "") || now + 50 * 60_000,
  };
  tokenCache.set(key, token);
  return token;
}

/** The check name branch protection should require, and what the PR sees. */
export const CHECK_RUN_NAME = "Napier blast-radius gate";
