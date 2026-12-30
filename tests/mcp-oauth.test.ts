import { describe, expect, test } from "bun:test";
import {
  authorizationServerMetadata,
  decodeSigned,
  encodeSigned,
  MCP_SCOPE,
  parseClientId,
  pkceChallenge,
  protectedResourceMetadata,
  validateAuthorizeParams,
  validateRegistration,
  verifyPkce,
} from "../src/lib/mcp-oauth.server";

const KEY = "test-signing-key";
process.env["NAPIER_MCP_OAUTH_SECRET"] = KEY;
const ORIGIN = "https://napier.example.com";

const clientIdFor = (redirectUris: string[]) =>
  `nap_${encodeSigned({ t: "client", n: "Test client", r: redirectUris, a: "none", exp: 4102444800 }, KEY)}`;

describe("OAuth discovery metadata", () => {
  test("protected resource metadata names the MCP endpoint and issuer", () => {
    const meta = protectedResourceMetadata(ORIGIN);
    expect(meta.resource).toBe(`${ORIGIN}/api/mcp`);
    expect(meta.authorization_servers).toEqual([ORIGIN]);
    expect(meta.scopes_supported).toContain(MCP_SCOPE);
  });

  test("authorization server metadata advertises the endpoints clients probe", () => {
    const meta = authorizationServerMetadata(ORIGIN);
    expect(meta.issuer).toBe(ORIGIN);
    expect(meta.authorization_endpoint).toBe(`${ORIGIN}/api/mcp/oauth/authorize`);
    expect(meta.token_endpoint).toBe(`${ORIGIN}/api/mcp/oauth/token`);
    expect(meta.registration_endpoint).toBe(`${ORIGIN}/api/mcp/oauth/register`);
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
  });
});

describe("dynamic client registration validation", () => {
  test("accepts https callbacks and localhost http callbacks", () => {
    expect(
      validateRegistration({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }).ok,
    ).toBe(true);
    expect(validateRegistration({ redirect_uris: ["http://localhost:8765/callback"] }).ok).toBe(true);
    expect(validateRegistration({ redirect_uris: ["http://127.0.0.1:9999/cb"] }).ok).toBe(true);
  });

  test("rejects fragments, plain-http hosts, unknown scopes and missing callbacks", () => {
    expect(validateRegistration({ redirect_uris: ["https://x.example/cb#frag"] }).ok).toBe(false);
    expect(validateRegistration({ redirect_uris: ["http://evil.example/cb"] }).ok).toBe(false);
    expect(validateRegistration({ redirect_uris: ["https://x.example/cb"], scope: "admin" }).ok).toBe(false);
    expect(validateRegistration({}).ok).toBe(false);
    expect(validateRegistration("nope").ok).toBe(false);
  });

  test("a signed client_id round-trips its registered redirect URIs", () => {
    const client = parseClientId(clientIdFor(["https://claude.ai/api/mcp/auth_callback"]));
    expect(client?.redirectUris).toEqual(["https://claude.ai/api/mcp/auth_callback"]);
    expect(client?.authMethod).toBe("none");
    expect(parseClientId("nap_forged.payload")).toBeNull();
  });
});

describe("PKCE", () => {
  test("matches the RFC 7636 appendix B vector", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(pkceChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(verifyPkce(verifier, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(true);
    expect(verifyPkce("wrong-verifier-that-is-long-enough-to-pass-length", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(false);
  });
});

describe("authorize request validation", () => {
  const redirectUri = "https://claude.ai/api/mcp/auth_callback";
  const params = (overrides: Record<string, string>) => {
    const base: Record<string, string> = {
      client_id: clientIdFor([redirectUri]),
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      state: "xyz",
    };
    return new URLSearchParams({ ...base, ...overrides });
  };

  test("accepts a well-formed request", () => {
    const result = validateAuthorizeParams(params({}), ORIGIN);
    expect(result.ok).toBe(true);
  });

  test("never redirects errors to an unregistered redirect_uri", () => {
    const result = validateAuthorizeParams(params({ redirect_uri: "https://evil.example/cb" }), ORIGIN);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.trustedRedirect).toBeNull();
  });

  test("requires PKCE S256 and reports other failures to the trusted callback", () => {
    const plain = validateAuthorizeParams(params({ code_challenge_method: "plain" }), ORIGIN);
    expect(plain.ok).toBe(false);
    if (!plain.ok) expect(plain.trustedRedirect).toBe(redirectUri);
    const scoped = validateAuthorizeParams(params({ scope: "admin" }), ORIGIN);
    expect(scoped.ok).toBe(false);
    if (!scoped.ok) expect(scoped.error).toBe("invalid_scope");
  });
});

describe("signed payloads", () => {
  test("round-trip, reject tampering and expiry", () => {
    const token = encodeSigned({ t: "access", sub: "42", exp: 4102444800 }, KEY);
    expect(decodeSigned<{ t: string; sub: string }>(token, KEY)?.sub).toBe("42");
    expect(decodeSigned(token, "other-key")).toBeNull();
    expect(decodeSigned(`${token}x`, KEY)).toBeNull();
    const expired = encodeSigned({ t: "access", exp: 1 }, KEY);
    expect(decodeSigned(expired, KEY)).toBeNull();
  });
});

describe("token endpoint", () => {
  test("code exchange issues prefixed access/refresh tokens that refresh and authenticate", async () => {
    const { handleTokenRequest, userForOauthToken } = await import("../src/lib/mcp-oauth.server");
    const clientId = clientIdFor(["https://claude.ai/api/mcp/auth_callback"]);
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const code = encodeSigned(
      {
        t: "code",
        cid: clientId,
        sub: "424242",
        login: "smoke-user",
        redir: "https://claude.ai/api/mcp/auth_callback",
        chal: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        scope: MCP_SCOPE,
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      KEY,
    );
    const exchange = (body: URLSearchParams) =>
      handleTokenRequest(
        new Request("http://localhost/api/mcp/oauth/token", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
        }),
      );
    const first = await exchange(
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: "https://claude.ai/api/mcp/auth_callback",
        code_verifier: verifier,
      }),
    );
    const tokens = (await first.json()) as { access_token: string; refresh_token: string };
    expect(first.status).toBe(200);
    expect(tokens.access_token.startsWith("nap_at_")).toBe(true);
    expect(tokens.refresh_token.startsWith("nap_rt_")).toBe(true);
    expect(userForOauthToken(tokens.access_token)?.provider_user_id).toBe("424242");

    const refreshed = await exchange(
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      }),
    );
    const next = (await refreshed.json()) as { access_token: string };
    expect(refreshed.status).toBe(200);
    expect(userForOauthToken(next.access_token)?.provider_username).toBe("smoke-user");
  });
});
