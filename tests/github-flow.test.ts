import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  handleGithubCallback,
  startGithubConnection,
} from "../src/lib/integrations/github-flow.server";
import { githubAccessibleRepositories } from "../src/lib/integrations/github";

const originalFetch = globalThis.fetch;
const originalEnvironment = {
  GITHUB_CLIENT_ID: process.env["GITHUB_CLIENT_ID"],
  CLIENT_SECRET: process.env["CLIENT_SECRET"],
  GITHUB_CLIENT_SECRET: process.env["GITHUB_CLIENT_SECRET"],
  GITHUB_APP_SLUG: process.env["GITHUB_APP_SLUG"],
};

function responseCookies(response: Response) {
  return response.headers.getSetCookie();
}

function responseCookie(response: Response, name: string) {
  const value = responseCookies(response).find((item) => item.startsWith(`${name}=`));
  if (!value) return "";
  return decodeURIComponent(value.slice(name.length + 1, value.indexOf(";")));
}

function requestCookieHeader(response: Response) {
  return responseCookies(response)
    .map((item) => item.slice(0, item.indexOf(";")))
    .join("; ");
}

function callbackRequest(startResponse: Response, query: string) {
  return new Request(`https://nykst.example/api/integrations/github/callback?${query}`, {
    headers: { cookie: requestCookieHeader(startResponse) },
  });
}

function mockGithubFetch(options: { installations?: boolean; tokenError?: string } = {}) {
  let calls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    calls += 1;
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "https://github.com/login/oauth/access_token") {
      if (options.tokenError)
        return Response.json({
          error: "bad_verification_code",
          error_description: options.tokenError,
        });
      return Response.json({ access_token: "ghu_test_token" });
    }
    if (url === "https://api.github.com/user") return Response.json({ id: 42, login: "octocat" });
    if (url === "https://api.github.com/user/installations?per_page=100")
      return Response.json({
        installations: options.installations
          ? [
              {
                id: 123,
                account: { id: 42, login: "octocat", type: "User" },
                repository_selection: "selected",
              },
            ]
          : [],
      });
    throw new Error(`Unexpected GitHub request: ${url}`);
  }) as typeof fetch;
  return () => calls;
}

beforeAll(() => {
  process.env["GITHUB_CLIENT_ID"] = "Iv23testclientid";
  process.env["CLIENT_SECRET"] = "test-client-secret";
  delete process.env["GITHUB_CLIENT_SECRET"];
  process.env["GITHUB_APP_SLUG"] = "nykst-test-app";
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("GitHub connection start", () => {
  test("starts app authorization without OAuth scopes", async () => {
    const response = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start"),
    );
    const location = new URL(response.headers.get("location") ?? "");

    expect(response.status).toBe(302);
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe("Iv23testclientid");
    expect(location.searchParams.get("state")).toBeTruthy();
    expect(location.searchParams.has("scope")).toBe(false);
    expect(responseCookie(response, "nykst_github_oauth_state")).toBeTruthy();
  });

  test("keeps legacy OAuth app scopes when the app slug is not configured", async () => {
    const previousClientId = process.env["GITHUB_CLIENT_ID"];
    const previousSlug = process.env["GITHUB_APP_SLUG"];
    process.env["GITHUB_CLIENT_ID"] = "Ov23legacyclientid";
    delete process.env["GITHUB_APP_SLUG"];
    try {
      const response = await startGithubConnection(
        new Request("https://nykst.example/api/integrations/github/start"),
      );
      const location = new URL(response.headers.get("location") ?? "");
      expect(location.searchParams.get("scope")).toBe("read:org,repo,read:user");
    } finally {
      process.env["GITHUB_CLIENT_ID"] = previousClientId;
      process.env["GITHUB_APP_SLUG"] = previousSlug;
    }
  });

  test("starts installation with signed state and preserves only the team return", async () => {
    const response = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start?step=install&next=%2Fteam"),
    );
    const location = new URL(response.headers.get("location") ?? "");
    const state = location.searchParams.get("state") ?? "";

    expect(location.origin + location.pathname).toBe(
      "https://github.com/apps/nykst-test-app/installations/new",
    );
    expect(state).toBeTruthy();
    expect(responseCookie(response, "nykst_github_oauth_state")).toBe(
      state.split(".").slice(0, 3).join("."),
    );
    expect(responseCookie(response, "nykst_github_next")).toBe("/team");
  });
});

describe("GitHub repository discovery", () => {
  test("loads selectable repositories from every app installation", async () => {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://api.github.com/user/installations?per_page=100")
        return Response.json({
          installations: [
            { id: 123, account: { id: 1, login: "octocat", type: "User" } },
            { id: 456, account: { id: 2, login: "acme", type: "Organization" } },
          ],
        });
      if (url === "https://api.github.com/user/installations/123/repositories?per_page=100&page=1")
        return Response.json({
          repositories: [
            {
              id: 10,
              name: "first",
              full_name: "octocat/first",
              private: false,
              default_branch: "main",
              html_url: "https://github.com/octocat/first",
              owner: { login: "octocat" },
            },
          ],
        });
      if (url === "https://api.github.com/user/installations/456/repositories?per_page=100&page=1")
        return Response.json({
          repositories: [
            {
              id: 20,
              name: "second",
              full_name: "acme/second",
              private: true,
              default_branch: "main",
              html_url: "https://github.com/acme/second",
              owner: { login: "acme" },
            },
          ],
        });
      throw new Error(`Unexpected GitHub request: ${url}`);
    }) as typeof fetch;

    const repositories = await githubAccessibleRepositories("ghu_test_token");

    expect(repositories.map((repository) => repository.full_name)).toEqual([
      "octocat/first",
      "acme/second",
    ]);
    expect(repositories[1]?.private).toBe(true);
  });
});

describe("GitHub connection callback", () => {
  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("connects a user whose app installation is available", async () => {
    const calls = mockGithubFetch({ installations: true });
    const start = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start"),
    );
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const response = await handleGithubCallback(
      callbackRequest(start, `code=valid-code&state=${state}`),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/?github=connected");
    expect(responseCookie(response, "nykst_github_token")).toBe("ghu_test_token");
    expect(calls()).toBe(3);
    const stateDeletion = responseCookies(response).find((item) =>
      item.startsWith("nykst_github_oauth_state="),
    );
    expect(stateDeletion?.match(/Max-Age=0/g)).toHaveLength(1);
  });

  test("automatically opens installation when authorization has no installation", async () => {
    mockGithubFetch({ installations: false });
    const start = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start?next=%2Fteam"),
    );
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const response = await handleGithubCallback(
      callbackRequest(start, `code=valid-code&state=${state}`),
    );

    expect(response.headers.get("location")).toBe(
      "/api/integrations/github/start?step=install&next=%2Fteam",
    );
    expect(responseCookie(response, "nykst_github_token")).toBe("ghu_test_token");
  });

  test("continues a setup-URL installation into explicit authorization for the team", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("No network call should be made");
    }) as typeof fetch;
    const start = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start?step=install&next=%2Fteam"),
    );
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const response = await handleGithubCallback(
      callbackRequest(start, `setup_action=install&installation_id=123&state=${state}`),
    );

    expect(response.headers.get("location")).toBe(
      "/api/integrations/github/start?step=authorize&next=%2Fteam",
    );
    expect(calls).toBe(0);
  });

  test("never accepts a state-less installation-generated code", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("No network call should be made");
    }) as typeof fetch;
    const request = new Request(
      "https://nykst.example/api/integrations/github/callback?setup_action=install&installation_id=123&code=untrusted",
      { headers: { cookie: "nykst_github_next=%2Fteam" } },
    );

    const response = await handleGithubCallback(request);

    expect(response.headers.get("location")).toBe(
      "/api/integrations/github/start?step=authorize&next=%2Fteam",
    );
    expect(calls).toBe(0);
  });

  test("keeps organization approval requests in the team flow", async () => {
    const start = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start?step=install&next=%2Fteam"),
    );
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const response = await handleGithubCallback(
      callbackRequest(start, `setup_action=request&state=${state}`),
    );

    expect(response.headers.get("location")).toBe("/team?github=requested");
  });

  test("rejects a state that does not match the browser cookie", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("No network call should be made");
    }) as typeof fetch;
    const start = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start?next=%2Fteam"),
    );
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const request = new Request(
      `https://nykst.example/api/integrations/github/callback?code=valid-code&state=${state}`,
      {
        headers: {
          cookie: "nykst_github_oauth_state=another-browser; nykst_github_next=%2Fteam",
        },
      },
    );

    const response = await handleGithubCallback(request);

    expect(response.headers.get("location")).toBe("/team?github=expired");
    expect(calls).toBe(0);
  });

  test("returns a visible failure reason to the team flow", async () => {
    mockGithubFetch({ tokenError: "The code passed is incorrect or expired." });
    const start = await startGithubConnection(
      new Request("https://nykst.example/api/integrations/github/start?next=%2Fteam"),
    );
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";

    const response = await handleGithubCallback(
      callbackRequest(start, `code=bad-code&state=${state}`),
    );

    expect(response.headers.get("location")).toBe(
      "/team?github=failed&reason=The+code+passed+is+incorrect+or+expired.",
    );
  });
});
