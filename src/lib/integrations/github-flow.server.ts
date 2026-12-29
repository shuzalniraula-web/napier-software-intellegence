import {
  cookie,
  createOauthState,
  exchangeGithubCode,
  githubAuthorizeUrl,
  githubCookieOptions,
  githubInstallUrl,
  githubIsApp,
  githubRedirectUri,
  githubUser,
  githubUserInstallations,
  oauthCookieOptions,
  oauthStatePhase,
  readCookie,
  verifyOauthState,
  type GithubFlowPhase,
} from "@/lib/integrations/github";

const TEAM_RETURN = "/team";
const expiredCookieOptions = ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=0"];

function githubReturnTarget(request: Request) {
  const queryNext = new URL(request.url).searchParams.get("next");
  if (queryNext !== null) return queryNext === TEAM_RETURN ? TEAM_RETURN : null;
  return readCookie(request, "nykst_github_next") === TEAM_RETURN ? TEAM_RETURN : null;
}

function githubStartPath(step: "install" | "authorize", next: string | null) {
  const params = new URLSearchParams({ step });
  if (next) params.set("next", next);
  return `/api/integrations/github/start?${params.toString()}`;
}

/** Local entry point for GitHub's repository picker. */
export function githubManageUrl(request: Request) {
  return githubStartPath("install", githubReturnTarget(request));
}

function redirectWithCookies(location: string, cookies: string[] = []) {
  const headers = new Headers({ Location: location });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 302, headers });
}

function finalRedirect(
  request: Request,
  status: "connected" | "requested" | "expired" | "failed",
  options: { reason?: string; token?: string } = {},
) {
  const next = githubReturnTarget(request);
  const params = new URLSearchParams({ github: status });
  if (options.reason) params.set("reason", options.reason.slice(0, 200));
  let location = `${next ?? "/"}?${params.toString()}`;
  const cookies = [
    cookie("nykst_github_oauth_state", "", expiredCookieOptions),
    cookie("nykst_github_next", "", expiredCookieOptions),
  ];
  // MCP OAuth: the consent page sent an unauthenticated visitor here and set a
  // return cookie naming its own (already validated) authorize URL. Send them
  // back there now that GitHub sign-in succeeded; clear the cookie either way.
  const mcpReturn = readCookie(request, "nykst_mcp_oauth_return");
  if (mcpReturn) cookies.push(cookie("nykst_mcp_oauth_return", "", expiredCookieOptions));
  if (
    status === "connected" &&
    mcpReturn &&
    mcpReturn.startsWith("/api/mcp/oauth/authorize?") &&
    !mcpReturn.startsWith("//")
  )
    location = mcpReturn;
  if (options.token) cookies.push(cookie("nykst_github_token", options.token, githubCookieOptions));
  return redirectWithCookies(location, cookies);
}

/**
 * Starts GitHub App authorization, installation, or the authorization step that follows an
 * installation callback. The step is encoded in signed state so each return can be verified and
 * routed without trusting a caller-provided destination.
 */
export async function startGithubConnection(request: Request) {
  try {
    const url = new URL(request.url);
    // Reuse a working token instead of restarting a fragile OAuth round trip.
    const existing = readCookie(request, "nykst_github_token");
    if (existing && url.searchParams.get("force") !== "1") {
      try {
        await githubUser(existing);
        return finalRedirect(request, "connected", { token: existing });
      } catch {
        // Stale token — continue to a fresh connection.
      }
    }
    const requestedStep = url.searchParams.get("step");
    const next = githubReturnTarget(request);
    const installTarget = requestedStep === "install" ? githubInstallUrl() : null;
    const phase: GithubFlowPhase = installTarget
      ? "install"
      : requestedStep === "authorize"
        ? "authorize-after-install"
        : "authorize";
    const { value, state } = createOauthState(phase);
    const location =
      phase === "install" ? githubInstallUrl(state) : githubAuthorizeUrl(state, request);
    const cookies = [
      cookie("nykst_github_oauth_state", value, oauthCookieOptions),
      next
        ? cookie("nykst_github_next", next, oauthCookieOptions)
        : cookie("nykst_github_next", "", expiredCookieOptions),
    ];
    return redirectWithCookies(location ?? githubAuthorizeUrl(state, request), cookies);
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "GitHub OAuth is not configured", {
      status: 503,
    });
  }
}

/**
 * Completes GitHub App authorization and makes installation an automatic part of the same flow.
 * A user token is not enough for repository access: the App must also be installed on an account
 * where that user has access.
 */
export async function handleGithubCallback(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const setupAction = url.searchParams.get("setup_action");
  const expectedState = readCookie(request, "nykst_github_oauth_state");
  const isSetupCallback =
    setupAction === "request" || setupAction === "install" || setupAction === "update";

  if (!state) {
    // GitHub can start its own authorization during installation without forwarding the state.
    // Never accept that code; restart the explicit, state-bound authorization flow instead.
    if (isSetupCallback && setupAction === "request") return finalRedirect(request, "requested");
    if (isSetupCallback) {
      const next = githubReturnTarget(request);
      return redirectWithCookies(githubStartPath("authorize", next));
    }
    return finalRedirect(request, "expired");
  }
  if (!verifyOauthState(state, expectedState)) return finalRedirect(request, "expired");

  let phase = oauthStatePhase(state);
  // States created by the previous release did not contain a phase. Preserve their in-flight
  // installation callbacks when GitHub supplies the expected installation code.
  if (isSetupCallback && phase !== "install" && code) phase = "install";
  if (isSetupCallback && phase !== "install") return finalRedirect(request, "expired");

  try {
    // An organization member can request installation without being able to approve it. If GitHub
    // also supplied an authorization code, retain the user's token while we wait for approval.
    if (githubIsApp() && setupAction === "request") {
      const token = code
        ? await exchangeGithubCode(code, githubRedirectUri(request)).then(async (value) => {
            await githubUser(value);
            return value;
          })
        : undefined;
      return finalRedirect(request, "requested", token ? { token } : {});
    }

    // A setup-URL callback has no code because user authorization happens separately. Continue
    // directly to authorization while preserving the signed state and team destination.
    if (phase === "install" && !code) {
      if (!isSetupCallback) return finalRedirect(request, "expired");
      // If a user token already exists, an install/update callback does not
      // need another OAuth round trip — that path was causing a dead loop.
      const existing = readCookie(request, "nykst_github_token");
      if (existing) {
        try {
          await githubUser(existing);
          return finalRedirect(request, "connected", { token: existing });
        } catch {
          // Stale token — continue to authorization below.
        }
      }
      const next = githubReturnTarget(request);
      return redirectWithCookies(githubStartPath("authorize", next));
    }

    if (!code) return finalRedirect(request, "expired");

    const token = await exchangeGithubCode(code, githubRedirectUri(request));
    await githubUser(token);

    if (githubIsApp() && phase === "authorize") {
      const installations = await githubUserInstallations(token);
      if (!installations.length) {
        const next = githubReturnTarget(request);
        return redirectWithCookies(githubStartPath("install", next), [
          cookie("nykst_github_token", token, githubCookieOptions),
        ]);
      }
    }

    return finalRedirect(request, "connected", { token });
  } catch (error) {
    const message = error instanceof Error ? error.message : "GitHub authorization failed.";
    return finalRedirect(request, "failed", { reason: message });
  }
}
