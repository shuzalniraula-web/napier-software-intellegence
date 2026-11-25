import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Google identity and Gmail evidence, using the same signed-state + HttpOnly
 * cookie pattern as the GitHub connection. Google identities are namespaced as
 * `google:<sub>` so they fit the existing workspace identity columns.
 */

export type GoogleUser = { sub: string; email: string; emailVerified: boolean };
export type GoogleIdentity = { id: string; login: string; email: string };

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

export const googleCookieOptions = [
  "HttpOnly",
  "Secure",
  "SameSite=Lax",
  "Max-Age=31536000",
];
const oauthCookieOptions = ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=1800"];
const expiredCookieOptions = ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=0"];

export function googleConfigured() {
  return Boolean(process.env["GOOGLE_CLIENT_ID"] && process.env["GOOGLE_CLIENT_SECRET"]);
}

function config() {
  const clientId = process.env["GOOGLE_CLIENT_ID"]?.trim();
  const clientSecret = process.env["GOOGLE_CLIENT_SECRET"]?.trim();
  if (!clientId || !clientSecret) throw new Error("Google sign-in is not configured on this server.");
  return { clientId, clientSecret };
}

export function cookie(name: string, value: string, options: string[]) {
  return `${name}=${encodeURIComponent(value)}; Path=/; ${options.join("; ")}`;
}

export function readCookie(request: Request, name: string) {
  const value = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.slice(name.length + 1)) : undefined;
}

function stateKey() {
  const secret = process.env["NYKST_BYOK_SECRET"]?.trim();
  if (!secret) throw new Error("Nykst key encryption is not configured.");
  return secret;
}

export function signGoogleState(mode: "join" | "gmail", next: string | null) {
  const value = `${mode}.${next ?? ""}.${Date.now()}.${randomBytes(12).toString("hex")}`;
  const digest = createHmac("sha256", stateKey()).update(value).digest("hex");
  return { value, state: `${value}.${digest}` };
}

export function verifyGoogleState(state: string) {
  const cut = state.lastIndexOf(".");
  if (cut <= 0) return null;
  const value = state.slice(0, cut);
  const received = state.slice(cut + 1);
  if (!/^[a-f0-9]{64}$/.test(received)) return null;
  const expected = createHmac("sha256", stateKey()).update(value).digest("hex");
  if (!timingSafeEqual(Buffer.from(received, "hex"), Buffer.from(expected, "hex"))) return null;
  const [mode, next, issued] = value.split(".");
  if ((mode !== "join" && mode !== "gmail") || !issued) return null;
  const age = Date.now() - Number(issued);
  if (!Number.isFinite(age) || age < 0 || age > 10 * 60 * 1000) return null;
  return { mode: mode as "join" | "gmail", next: next || null };
}

export function googleRedirectUri(request: Request, path: string) {
  const configuredUri = process.env["GOOGLE_REDIRECT_URI"]?.trim();
  if (configuredUri && path.endsWith("/callback")) return configuredUri;
  return new URL(path, request.url).toString();
}

export function googleAuthorizeUrl(state: string, request: Request, mode: "join" | "gmail") {
  const { clientId } = config();
  const scopes =
    mode === "gmail"
      ? "openid email profile https://www.googleapis.com/auth/gmail.readonly"
      : "openid email profile";
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: googleRedirectUri(request, `/api/integrations/${mode === "gmail" ? "gmail" : "google"}/callback`),
    response_type: "code",
    scope: scopes,
    state,
    access_type: "offline",
    prompt: "consent",
  });
  return `${GOOGLE_AUTH}?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string, request: Request, mode: "join" | "gmail") {
  const { clientId, clientSecret } = config();
  const response = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: googleRedirectUri(request, `/api/integrations/${mode === "gmail" ? "gmail" : "google"}/callback`),
      grant_type: "authorization_code",
    }).toString(),
  });
  if (!response.ok) throw new Error("Google rejected the authorization code.");
  const data = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) throw new Error("Google did not return an access token.");
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000).toISOString() : null,
  };
}

export async function googleUser(accessToken: string): Promise<GoogleUser> {
  const response = await fetch(GOOGLE_USERINFO, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error("Google identity could not be verified.");
  const data = (await response.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
  };
  if (!data.sub || !data.email) throw new Error("Google did not return an identity.");
  return {
    sub: data.sub,
    email: data.email,
    emailVerified: Boolean(data.email_verified),
  };
}

const identityCache = new Map<string, { user: GoogleUser; at: number }>();

/** Verified Google identity for workspace requests; cached briefly per isolate. */
export async function googleIdentity(request: Request): Promise<{
  token: string;
  google: GoogleUser;
  identity: GoogleIdentity;
} | null> {
  const token = readCookie(request, "nykst_google_token");
  if (!token) return null;
  const cached = identityCache.get(token);
  let user: GoogleUser;
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) {
    user = cached.user;
  } else {
    user = await googleUser(token);
    identityCache.set(token, { user, at: Date.now() });
  }
  if (!user.emailVerified) return null;
  return {
    token,
    google: user,
    identity: { id: `google:${user.sub}`, login: user.email, email: user.email },
  };
}

export type GmailMessage = {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
};

/** Bounded, read-only Gmail feed used as workspace evidence. */
export async function gmailMessages(accessToken: string, limit = 12): Promise<GmailMessage[]> {
  const params = new URLSearchParams({ maxResults: String(Math.max(1, Math.min(20, limit))) });
  const listResponse = await fetch(`${GMAIL_API}/messages?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!listResponse.ok) throw new Error(`Gmail returned ${listResponse.status}.`);
  const list = (await listResponse.json()) as { messages?: { id?: string }[] };
  const ids = (list.messages ?? []).map((item) => String(item.id ?? "")).filter(Boolean);
  const messages = await Promise.all(
    ids.slice(0, limit).map(async (id) => {
      const response = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) return null;
      const message = (await response.json()) as {
        id?: string;
        snippet?: string;
        internalDate?: string;
        payload?: { headers?: { name?: string; value?: string }[] };
      };
      const headers = message.payload?.headers ?? [];
      const header = (name: string) =>
        headers.find((item) => item.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
      return {
        id: String(message.id ?? id),
        subject: header("Subject").slice(0, 200) || "(no subject)",
        from: header("From").slice(0, 160),
        date: header("Date") || (message.internalDate ? new Date(Number(message.internalDate)).toISOString() : ""),
        snippet: String(message.snippet ?? "").slice(0, 500),
      } satisfies GmailMessage;
    }),
  );
  return messages.filter((message): message is GmailMessage => message !== null);
}

export const googleOauthCookies = oauthCookieOptions;
export const googleExpiredCookies = expiredCookieOptions;
