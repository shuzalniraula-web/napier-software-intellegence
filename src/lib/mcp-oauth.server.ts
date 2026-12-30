import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { githubUser, readCookie, cookie } from "@/lib/integrations/github";

/**
 * OAuth 2.1 authorization server for the MCP endpoint, implemented so clients
 * that cannot send a static header — claude.ai and ChatGPT custom connectors,
 * and OAuth-capable coding tools — can connect. Coding tools that prefer a
 * static token keep using `nyk_…` bearer tokens (see mcp.server.ts); both
 * credentials identify the same GitHub user.
 *
 * Stateless by design: dynamically registered clients, authorization codes
 * and access/refresh tokens are HMAC-signed payloads, so no OAuth tables have
 * to exist in Supabase and every Worker isolate verifies the same values.
 * Codes live five minutes and require PKCE, which is what makes a code
 * useless without the client that requested it. Refresh tokens are valid
 * for 30 days and cannot be individually revoked without a store — the
 * trade-off for needing no migration; access tokens expire hourly.
 */

export const MCP_SCOPE = "napier:mcp";
const CODE_TTL_SECONDS = 600;
const ACCESS_TTL_SECONDS = 3600;
const REFRESH_TTL_SECONDS = 30 * 24 * 3600;

export const mcpCorsHeaders: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "authorization, content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version, www-authenticate",
  "access-control-max-age": "86400",
};

export const handleOAuthOptions = () =>
  new Response(null, { status: 204, headers: mcpCorsHeaders });

function oauthJson(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: { ...mcpCorsHeaders, "cache-control": "no-store", ...extraHeaders },
  });
}

function oauthError(error: string, description: string, status = 400) {
  return oauthJson({ error, error_description: description }, status);
}

export const mcpResourceUrl = (origin: string) => `${origin}/api/mcp`;

/** RFC 9728. The WWW-Authenticate header on a 401 points clients here. */
export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_documentation: `${origin}/mcp`,
  };
}

/** RFC 8414 metadata for issuer == origin. */
export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/api/mcp/oauth/authorize`,
    token_endpoint: `${origin}/api/mcp/oauth/token`,
    registration_endpoint: `${origin}/api/mcp/oauth/register`,
    scopes_supported: [MCP_SCOPE],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    code_challenge_methods_supported: ["S256"],
    subject_types_supported: ["public"],
    authorization_response_iss_parameter_supported: true,
  };
}

export const handleProtectedResource = (request: Request) =>
  Response.json(protectedResourceMetadata(new URL(request.url).origin), {
    headers: { ...mcpCorsHeaders, "cache-control": "public, max-age=300" },
  });

export const handleAuthorizationServerMetadata = (request: Request) =>
  Response.json(authorizationServerMetadata(new URL(request.url).origin), {
    headers: { ...mcpCorsHeaders, "cache-control": "public, max-age=300" },
  });

/* ----------------------------- signed payloads ----------------------------- */

function signingKey(): string {
  const secret =
    (process.env["NAPIER_MCP_OAUTH_SECRET"] ?? process.env["NYKST_MCP_OAUTH_SECRET"])?.trim() ||
    process.env["CLIENT_SECRET"]?.trim() ||
    process.env["GITHUB_CLIENT_SECRET"]?.trim() ||
    process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  if (!secret) throw new Error("OAuth signing secret is not configured.");
  return secret;
}

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

export function encodeSigned(payload: Record<string, unknown>, key: string): string {
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(createHmac("sha256", key).update(body).digest());
  return `${body}.${sig}`;
}

export function decodeSigned<T extends { exp?: unknown }>(
  token: string,
  key: string,
): (T & { exp: number }) | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const received = token.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(received)) return null;
  const expected = b64url(createHmac("sha256", key).update(body).digest());
  const receivedBytes = Buffer.from(received);
  const expectedBytes = Buffer.from(expected);
  if (receivedBytes.length !== expectedBytes.length || !timingSafeEqual(receivedBytes, expectedBytes))
    return null;
  let payload: T & { exp?: unknown };
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { exp?: unknown };
  } catch {
    return null;
  }
  if (typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) return null;
  return payload as T & { exp: number };
}

const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

/* ---------------------------------- PKCE ----------------------------------- */

export const pkceChallenge = (verifier: string) =>
  b64url(createHash("sha256").update(verifier).digest());

const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
export const verifyPkce = (verifier: string, challenge: string) =>
  VERIFIER_RE.test(verifier) && safeEqual(pkceChallenge(verifier), challenge);

/* --------------------------- dynamic registration -------------------------- */

export type McpOAuthClient = {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  authMethod: "none" | "client_secret_basic" | "client_secret_post";
  scope: string;
};

export function isValidRedirectUri(value: string): boolean {
  if (!value || /\s/.test(value) || value.includes("#")) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  // Plain HTTP is only acceptable for loopback callbacks (native apps, local tools).
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1")
  );
}

/** The client_id embeds the approved redirect URIs under our signature. */
export function parseClientId(clientId: string): McpOAuthClient | null {
  if (!clientId.startsWith("nap_")) return null;
  try {
    const payload = decodeSigned<{
      t: string;
      n?: string;
      r?: string[];
      a?: string;
      s?: string;
    }>(clientId.slice(4), signingKey());
    if (!payload || payload.t !== "client" || !Array.isArray(payload.r) || !payload.r.length)
      return null;
    if (!payload.r.every((uri) => typeof uri === "string" && isValidRedirectUri(uri))) return null;
    const authMethod =
      payload.a === "none" || payload.a === "client_secret_post"
        ? payload.a
        : "client_secret_basic";
    return {
      clientId,
      clientName: typeof payload.n === "string" && payload.n ? payload.n.slice(0, 100) : "MCP client",
      redirectUris: payload.r,
      authMethod,
      scope: MCP_SCOPE,
    };
  } catch {
    return null;
  }
}

const clientSecretFor = (clientId: string, key: string) =>
  b64url(createHmac("sha256", key).update(`client-secret:${clientId}`).digest());

type RegistrationInput = {
  redirectUris: string[];
  clientName: string;
  authMethod: McpOAuthClient["authMethod"];
};

export function validateRegistration(input: unknown):
  | { ok: true; value: RegistrationInput }
  | { ok: false; description: string } {
  if (!input || typeof input !== "object") return { ok: false, description: "A JSON object is required." };
  const row = input as Record<string, unknown>;
  const uris = row["redirect_uris"];
  if (!Array.isArray(uris) || !uris.length || uris.length > 5)
    return { ok: false, description: "redirect_uris must list between 1 and 5 callback URLs." };
  if (!uris.every((uri) => typeof uri === "string" && isValidRedirectUri(uri)))
    return {
      ok: false,
      description:
        "Each redirect_uri must be an https URL (http only for localhost) without a fragment.",
    };
  const responseTypes = row["response_types_supported"];
  if (
    responseTypes !== undefined &&
    (!Array.isArray(responseTypes) || responseTypes.some((value) => value !== "code"))
  )
    return { ok: false, description: "Only the code response type is supported." };
  const grantTypes = row["grant_types_supported"];
  if (
    grantTypes !== undefined &&
    (!Array.isArray(grantTypes) ||
      grantTypes.some((value) => value !== "authorization_code" && value !== "refresh_token"))
  )
    return { ok: false, description: "Supported grants are authorization_code and refresh_token." };
  const scope = typeof row["scope"] === "string" ? row["scope"] : "";
  if (scope && scope.split(/\s+/).some((part) => part !== MCP_SCOPE))
    return { ok: false, description: `The only scope is ${MCP_SCOPE}.` };
  const method = row["token_endpoint_auth_method"];
  if (
    method !== undefined &&
    method !== "none" &&
    method !== "client_secret_basic" &&
    method !== "client_secret_post"
  )
    return { ok: false, description: "Unsupported token_endpoint_auth_method." };
  return {
    ok: true,
    value: {
      redirectUris: uris as string[],
      clientName:
        typeof row["client_name"] === "string" && row["client_name"]
          ? (row["client_name"] as string).slice(0, 100)
          : "MCP client",
      // RFC 7591's default is client_secret_basic; public PKCE clients ask for "none".
      authMethod:
        method === "none" ? "none" : method === "client_secret_post" ? "client_secret_post" : "client_secret_basic",
    },
  };
}

export async function handleClientRegistration(request: Request) {
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return oauthError("invalid_client_metadata", "Registration must be a JSON object.");
  }
  const validated = validateRegistration(input);
  if (!validated.ok) return oauthError("invalid_client_metadata", validated.description);
  let key: string;
  try {
    key = signingKey();
  } catch {
    return oauthError("server_error", "OAuth is not configured on this deployment.", 500);
  }
  const { redirectUris, clientName, authMethod } = validated.value;
  const clientId = `nap_${encodeSigned(
    { t: "client", n: clientName, r: redirectUris, a: authMethod, exp: 4102444800 },
    key,
  )}`;
  const body: Record<string, unknown> = {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types_supported: ["authorization_code", "refresh_token"],
    response_types_supported: ["code"],
    token_endpoint_auth_method: authMethod,
    scope: MCP_SCOPE,
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
  if (authMethod !== "none") body["client_secret"] = clientSecretFor(clientId, key);
  return oauthJson(body, 201);
}

/* ------------------------------- authorize -------------------------------- */

export type AuthorizeParams = {
  clientId: string;
  redirectUri: string;
  state: string | null;
  scope: string;
  codeChallenge: string;
};

export function validateAuthorizeParams(params: URLSearchParams, origin: string):
  | { ok: true; client: McpOAuthClient; value: AuthorizeParams }
  | { ok: false; error: string; description: string; trustedRedirect: string | null; state: string | null } {
  const fail = (error: string, description: string, trustedRedirect: string | null = null) => ({
    ok: false as const,
    error,
    description,
    trustedRedirect,
    state: params.get("state"),
  });
  const clientId = params.get("client_id") ?? "";
  const client = clientId ? parseClientId(clientId) : null;
  if (!client) return fail("invalid_client", "Unknown or malformed client_id. Register this client first.");
  const redirectUri = params.get("redirect_uri") ?? "";
  if (!client.redirectUris.includes(redirectUri))
    return fail("invalid_request", "redirect_uri is not registered for this client.");
  if (params.get("response_type") !== "code")
    return fail("unsupported_response_type", "Only response_type=code is supported.", redirectUri);
  const challenge = params.get("code_challenge") ?? "";
  if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge))
    return fail("invalid_request", "PKCE with S256 (code_challenge) is required.", redirectUri);
  const scope = params.get("scope") ?? "";
  if (scope && scope.split(/\s+/).some((part) => part !== MCP_SCOPE))
    return fail("invalid_scope", `The only scope is ${MCP_SCOPE}.`, redirectUri);
  const resource = params.get("resource");
  if (resource && resource !== mcpResourceUrl(origin))
    return fail("invalid_target", `This authorization server serves ${mcpResourceUrl(origin)}.`, redirectUri);
  return {
    ok: true,
    client,
    value: {
      clientId,
      redirectUri,
      state: params.get("state"),
      scope: MCP_SCOPE,
      codeChallenge: challenge,
    },
  };
}

function redirectWithParams(base: string, params: Record<string, string | null>, origin: string) {
  const url = new URL(base);
  for (const [name, value] of Object.entries(params)) if (value) url.searchParams.set(name, value);
  url.searchParams.set("iss", origin);
  return new Response(null, {
    status: 302,
    headers: { location: url.toString(), ...mcpCorsHeaders, "cache-control": "no-store" },
  });
}

const escapeHtml = (value: string) =>
  value.replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[char]!);

function htmlPage(title: string, body: string, status = 200, setCookie?: string) {
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-frame-options": "DENY",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    ...mcpCorsHeaders,
  });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font-family:system-ui,sans-serif;background:#0b1020;color:#e5e7eb;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1rem}.card{max-width:26rem;width:100%;background:#111827;border:1px solid #263244;border-radius:1rem;padding:1.5rem}h1{font-size:1.1rem;margin:0 0 .5rem}p{color:#9ca3af;font-size:.9rem;line-height:1.5}.row{display:flex;gap:.5rem;margin-top:1rem}button,a.btn{flex:1;text-align:center;border-radius:.6rem;padding:.6rem 1rem;font-size:.9rem;font-weight:600;text-decoration:none;border:1px solid #374151;background:transparent;color:#e5e7eb;cursor:pointer}button.primary{background:#22d3ee;border-color:#22d3ee;color:#04222b}</style></head><body><main class="card">${body}</main></body></html>`,
    { status, headers },
  );
}

type Identity = { id: string; login: string };

async function identityFromRequest(request: Request): Promise<Identity | null> {
  const token = readCookie(request, "nykst_github_token");
  if (!token) return null;
  try {
    const user = await githubUser(token);
    return { id: String(user.id), login: user.login };
  } catch {
    return null;
  }
}

function signInPage(request: Request) {
  const url = new URL(request.url);
  const returnTo = `${url.pathname}${url.search}`;
  return htmlPage(
    "Sign in to Napier",
    `<h1>Sign in to Napier</h1><p>MCP sign-in needs your GitHub account. After signing in you will come back here to approve the connection.</p><div class="row"><a class="btn primary" href="/api/integrations/github/start">Continue with GitHub</a></div>`,
    200,
    cookie("nykst_mcp_oauth_return", returnTo, ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=600"]),
  );
}

export async function handleAuthorizeGet(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const validated = validateAuthorizeParams(url.searchParams, origin);
  if (!validated.ok) {
    if (validated.trustedRedirect)
      return redirectWithParams(
        validated.trustedRedirect,
        { error: validated.error, error_description: validated.description, state: validated.state },
        origin,
      );
    return htmlPage(
      "Authorization failed",
      `<h1>Authorization failed</h1><p>${escapeHtml(validated.description)}</p>`,
      400,
    );
  }
  const identity = await identityFromRequest(request);
  if (!identity) return signInPage(request);
  const nonce = randomBytes(24).toString("hex");
  const hidden = [
    ["client_id", validated.value.clientId],
    ["redirect_uri", validated.value.redirectUri],
    ["response_type", "code"],
    ["code_challenge", validated.value.codeChallenge],
    ["code_challenge_method", "S256"],
    ["scope", validated.value.scope],
    ["state", validated.value.state ?? ""],
    ["consent_token", nonce],
  ]
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`)
    .join("");
  const body =
    `<h1>Connect ${escapeHtml(validated.client.clientName)} to Napier?</h1>` +
    `<p>Signed in as <strong>${escapeHtml(identity.login)}</strong>. This client will be able to call Napier's MCP tools &mdash; repository maps, blast-radius checks and consequence memory &mdash; as you, until the token expires.</p>` +
    `<p>It will return to ${escapeHtml(new URL(validated.value.redirectUri).host)} when you approve.</p>` +
    `<form method="post" action="${escapeHtml(url.pathname)}">${hidden}<div class="row"><button type="submit" name="decision" value="deny">Deny</button><button class="primary" type="submit" name="decision" value="approve">Allow</button></div></form>`;
  return htmlPage(
    "Connect to Napier",
    body,
    200,
    cookie("nykst_mcp_consent", nonce, ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=600"]),
  );
}

export async function handleAuthorizePost(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return oauthError("invalid_request", "Authorization requires the consent form.");
  }
  const params = new URLSearchParams();
  for (const field of ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "scope", "state"])
    params.set(field, String(form.get(field) ?? ""));
  const validated = validateAuthorizeParams(params, origin);
  if (!validated.ok) {
    if (validated.trustedRedirect)
      return redirectWithParams(
        validated.trustedRedirect,
        { error: validated.error, error_description: validated.description, state: validated.state },
        origin,
      );
    return oauthError(validated.error, validated.description, 400);
  }
  const expectedNonce = readCookie(request, "nykst_mcp_consent");
  const givenNonce = String(form.get("consent_token") ?? "");
  if (!expectedNonce || !safeEqual(givenNonce, expectedNonce))
    return oauthError("invalid_request", "Consent expired. Start the connection again.", 400);
  const identity = await identityFromRequest(request);
  if (!identity) return signInPage(request);
  if (String(form.get("decision") ?? "") !== "approve")
    return redirectWithParams(
      validated.value.redirectUri,
      { error: "access_denied", error_description: "The user denied the request.", state: validated.value.state },
      origin,
    );
  let key: string;
  try {
    key = signingKey();
  } catch {
    return oauthError("server_error", "OAuth is not configured on this deployment.", 500);
  }
  const now = Math.floor(Date.now() / 1000);
  const code = encodeSigned(
    {
      t: "code",
      cid: validated.value.clientId,
      sub: identity.id,
      login: identity.login,
      redir: validated.value.redirectUri,
      chal: validated.value.codeChallenge,
      scope: validated.value.scope,
      jti: randomBytes(16).toString("hex"),
      exp: now + CODE_TTL_SECONDS,
    },
    key,
  );
  return redirectWithParams(
    validated.value.redirectUri,
    { code, state: validated.value.state },
    origin,
  );
}

/* ---------------------------------- token ---------------------------------- */

type TokenPayload = {
  t: string;
  cid: string;
  sub: string;
  login: string;
  scope: string;
  exp: number;
};

function issueTokenPair(identity: Identity, clientId: string, scope: string, key: string) {
  const now = Math.floor(Date.now() / 1000);
  const base = { cid: clientId, sub: identity.id, login: identity.login, scope };
  return {
    access_token: `nap_at_${encodeSigned(
      { ...base, t: "access", jti: randomBytes(16).toString("hex"), exp: now + ACCESS_TTL_SECONDS },
      key,
    )}`,
    refresh_token: `nap_rt_${encodeSigned(
      { ...base, t: "refresh", jti: randomBytes(16).toString("hex"), exp: now + REFRESH_TTL_SECONDS },
      key,
    )}`,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_SECONDS,
    scope,
  };
}

function authenticateClient(request: Request, params: URLSearchParams):
  | { ok: true; client: McpOAuthClient }
  | { ok: false; response: Response } {
  let clientId = params.get("client_id") ?? "";
  let secret = params.get("client_secret") ?? "";
  const auth = request.headers.get("authorization") ?? "";
  const basic = /^Basic\s+(.+)$/i.exec(auth);
  if (basic) {
    try {
      const decoded = Buffer.from(basic[1]!, "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator > 0) {
        clientId = decodeURIComponent(decoded.slice(0, separator));
        secret = decodeURIComponent(decoded.slice(separator + 1));
      }
    } catch {
      // fall through to the invalid-client error below
    }
  }
  const client = clientId ? parseClientId(clientId) : null;
  if (!client)
    return { ok: false, response: oauthError("invalid_client", "Unknown client.", 401) };
  if (client.authMethod !== "none") {
    let expected: string;
    try {
      expected = clientSecretFor(clientId, signingKey());
    } catch {
      return { ok: false, response: oauthError("server_error", "OAuth is not configured.", 500) };
    }
    if (!secret || !safeEqual(secret, expected))
      return { ok: false, response: oauthError("invalid_client", "Client authentication failed.", 401) };
  }
  return { ok: true, client };
}

export async function handleTokenRequest(request: Request) {
  let params: URLSearchParams;
  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("application/json")) {
      const json = (await request.json()) as Record<string, unknown>;
      params = new URLSearchParams();
      for (const [name, value] of Object.entries(json)) params.set(name, typeof value === "string" ? value : "");
    } else {
      params = new URLSearchParams(await request.text());
    }
  } catch {
    return oauthError("invalid_request", "Token request body could not be read.");
  }
  const origin = new URL(request.url).origin;
  const resource = params.get("resource");
  if (resource && resource !== mcpResourceUrl(origin))
    return oauthError("invalid_target", `This server serves ${mcpResourceUrl(origin)}.`);
  const auth = authenticateClient(request, params);
  if (!auth.ok) return auth.response;
  let key: string;
  try {
    key = signingKey();
  } catch {
    return oauthError("server_error", "OAuth is not configured on this deployment.", 500);
  }
  const grantType = params.get("grant_type") ?? "";
  if (grantType === "authorization_code") {
    const code = decodeSigned<TokenPayload & { redir: string; chal: string }>(
      params.get("code") ?? "",
      key,
    );
    if (!code || code.t !== "code" || code.cid !== auth.client.clientId)
      return oauthError("invalid_grant", "The authorization code is invalid or expired.");
    if ((params.get("redirect_uri") ?? "") !== code.redir)
      return oauthError("invalid_grant", "redirect_uri does not match the authorization request.");
    if (!verifyPkce(params.get("code_verifier") ?? "", code.chal))
      return oauthError("invalid_grant", "PKCE verification failed.");
    return oauthJson(
      issueTokenPair({ id: code.sub, login: code.login }, code.cid, code.scope || MCP_SCOPE, key),
    );
  }
  if (grantType === "refresh_token") {
    const refresh = decodeSigned<TokenPayload>(
      (params.get("refresh_token") ?? "").replace(/^nap_rt_/, ""),
      key,
    );
    if (!refresh || refresh.t !== "refresh" || refresh.cid !== auth.client.clientId)
      return oauthError("invalid_grant", "The refresh token is invalid or expired.");
    return oauthJson(
      issueTokenPair({ id: refresh.sub, login: refresh.login }, refresh.cid, refresh.scope || MCP_SCOPE, key),
    );
  }
  return oauthError("unsupported_grant_type", "Supported grants are authorization_code and refresh_token.");
}

/** Identity for a Napier OAuth access token, in the shape mcp.server expects. */
export function userForOauthToken(token: string): { provider_user_id: string; provider_username: string } | null {
  if (!token.startsWith("nap_at_")) return null;
  try {
    const payload = decodeSigned<TokenPayload>(token.slice("nap_at_".length), signingKey());
    if (!payload || payload.t !== "access" || !payload.sub) return null;
    return { provider_user_id: payload.sub, provider_username: payload.login || "agent" };
  } catch {
    return null;
  }
}
