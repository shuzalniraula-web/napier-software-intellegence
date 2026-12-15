import { afterEach, describe, expect, test } from "bun:test";
import {
  buildInstallUrl,
  githubAppInstallConfigured,
  readInstallationEvent,
} from "../src/lib/github-app-installations.server";

const installationPayload = (action: string, extra: Record<string, unknown> = {}) => ({
  action,
  installation: {
    id: 424242,
    account: { id: 777, login: "acme", type: "Organization" },
  },
  repositories: [{ full_name: "acme/api" }, { full_name: "acme/web" }],
  ...extra,
});

describe("readInstallationEvent", () => {
  test("installation.created carries the granted repository list", () => {
    const parsed = readInstallationEvent("installation", installationPayload("created"));
    expect(parsed).toEqual({
      kind: "installation",
      action: "created",
      installationId: "424242",
      accountId: "777",
      accountLogin: "acme",
      accountType: "Organization",
      repositories: ["acme/api", "acme/web"],
    });
  });

  test("suspend / unsuspend / deleted parse with their actions", () => {
    for (const action of ["suspend", "unsuspend", "deleted", "new_permissions_accepted"] as const) {
      const parsed = readInstallationEvent("installation", installationPayload(action));
      expect(parsed?.kind).toBe("installation");
      if (parsed?.kind === "installation") expect(parsed.action).toBe(action);
    }
  });

  test("installation_repositories splits added vs removed", () => {
    const parsed = readInstallationEvent(
      "installation_repositories",
      installationPayload("added", {
        repositories_added: [{ full_name: "acme/worker" }],
        repositories_removed: [{ full_name: "acme/legacy" }],
      }),
    );
    expect(parsed).toEqual({
      kind: "repositories_changed",
      action: "added",
      installationId: "424242",
      accountId: "777",
      accountLogin: "acme",
      added: ["acme/worker"],
      removed: ["acme/legacy"],
    });
  });

  test("malformed payloads and unknown actions return null", () => {
    expect(readInstallationEvent("installation", {})).toBeNull();
    expect(readInstallationEvent("installation", installationPayload("exploded"))).toBeNull();
    expect(
      readInstallationEvent("installation_repositories", installationPayload("created")),
    ).toBeNull();
    expect(readInstallationEvent("push", installationPayload("created"))).toBeNull();
    expect(
      readInstallationEvent("installation", { action: "created", installation: { account: {} } }),
    ).toBeNull();
  });

  test("repository entries without full_name are dropped, not invented", () => {
    const parsed = readInstallationEvent(
      "installation",
      installationPayload("created", {
        repositories: [{ name: "nope" }, { full_name: "acme/api" }],
      }),
    );
    if (parsed?.kind === "installation") expect(parsed.repositories).toEqual(["acme/api"]);
  });
});

describe("install URL + configuration gate", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  test("buildInstallUrl carries the workspace as state", () => {
    process.env["GITHUB_APP_SLUG"] = "napier-software-intelligence";
    expect(buildInstallUrl("ws-1")).toBe(
      "https://github.com/apps/napier-software-intelligence/installations/new?state=ws-1",
    );
    expect(buildInstallUrl()).toBe(
      "https://github.com/apps/napier-software-intelligence/installations/new",
    );
  });

  test("not configured without slug or keys — UI hides the link", () => {
    delete process.env["GITHUB_APP_SLUG"];
    delete process.env["GITHUB_APP_ID"];
    delete process.env["GITHUB_APP_PRIVATE_KEY"];
    expect(githubAppInstallConfigured()).toBe(false);
    process.env["GITHUB_APP_SLUG"] = "napier";
    expect(githubAppInstallConfigured()).toBe(false);
  });
});
