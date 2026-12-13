import { describe, expect, test } from "bun:test";
import {
  buildOrgUnits,
  isVisibleAtUnit,
  rollUpCounts,
  type OrgMemberInput,
} from "../src/lib/org-units";

const member = (over: Partial<OrgMemberInput> & { githubUserId: string; githubLogin: string }) =>
  over;

describe("org derivation (inferred, never configured)", () => {
  test("groups members into pods by team name, lead = technical lead", () => {
    const org = buildOrgUnits({
      workspaceName: "Acme",
      members: [
        member({
          githubUserId: "1",
          githubLogin: "amy",
          teamName: "Payments",
          technicalLead: true,
        }),
        member({ githubUserId: "2", githubLogin: "bob", teamName: "Payments" }),
        member({ githubUserId: "3", githubLogin: "cy", teamName: "Checkout" }),
      ],
      repositories: [
        { repositoryFullName: "acme/billing", contributorGithubLogin: "amy" },
        { repositoryFullName: "acme/store", contributorGithubLogin: "cy" },
        { repositoryFullName: "acme/stranger", contributorGithubLogin: "nobody" },
      ],
    });
    const pods = org.units.filter((u) => u.kind === "pod");
    expect(pods.map((p) => p.name)).toEqual(["Checkout", "Payments"]);
    const payments = pods.find((p) => p.name === "Payments")!;
    expect(payments.leadLogin).toBe("amy");
    expect(org.repoToUnitId["acme/billing"]).toBe(payments.id);
    expect(org.unassignedRepositories).toEqual(["acme/stranger"]);
    expect(org.root.repositories).toEqual(["acme/stranger"]);
    expect(org.memberToUnitId["2"]).toBe(payments.id);
  });

  test("members without a team name fall back to their lead's pod", () => {
    const org = buildOrgUnits({
      workspaceName: "Acme",
      members: [
        member({
          githubUserId: "1",
          githubLogin: "amy",
          teamName: "Payments",
          technicalLead: true,
        }),
        member({ githubUserId: "2", githubLogin: "bob", reportsToGithubUserId: "1" }),
      ],
      repositories: [],
    });
    expect(org.memberToUnitId["2"]).toBe(org.memberToUnitId["1"]);
    expect(org.units.filter((u) => u.kind === "pod").length).toBe(1);
  });

  test("two pod leads reporting to one person form a domain", () => {
    const org = buildOrgUnits({
      workspaceName: "Acme",
      members: [
        member({ githubUserId: "9", githubLogin: "dana", role: "engineering_director" }),
        member({
          githubUserId: "1",
          githubLogin: "amy",
          teamName: "Payments",
          technicalLead: true,
          reportsToGithubUserId: "9",
        }),
        member({
          githubUserId: "3",
          githubLogin: "cy",
          teamName: "Checkout",
          technicalLead: true,
          reportsToGithubUserId: "9",
        }),
      ],
      repositories: [],
    });
    const domains = org.units.filter((u) => u.kind === "domain");
    expect(domains.length).toBe(1);
    expect(domains[0]!.leadLogin).toBe("dana");
    const pods = org.units.filter((u) => u.kind === "pod" && u.name !== "Team");
    expect(pods.length).toBe(2);
    expect(pods.every((p) => p.parentId === domains[0]!.id)).toBe(true);
    // Dana has no team of her own, so she falls back to the "Team" pod at
    // the root rather than being double-assigned to the domain.
    expect(org.memberToUnitId["9"]).toBe(org.units.find((u) => u.name === "Team")!.id);
  });

  test("no team names at all still yields one valid pod under the org", () => {
    const org = buildOrgUnits({
      workspaceName: "Solo",
      members: [member({ githubUserId: "1", githubLogin: "amy" })],
      repositories: [{ repositoryFullName: "a/b", contributorGithubLogin: "amy" }],
    });
    expect(org.root.id).toBe("org");
    expect(org.units.filter((u) => u.kind === "pod").length).toBe(1);
    expect(org.repoToUnitId["a/b"]).toBe(org.units.find((u) => u.kind === "pod")!.id);
  });
});

describe("roll-up rule", () => {
  const org = buildOrgUnits({
    workspaceName: "Acme",
    members: [
      member({ githubUserId: "9", githubLogin: "dana", reportsToGithubUserId: null }),
      member({
        githubUserId: "1",
        githubLogin: "amy",
        teamName: "Payments",
        technicalLead: true,
        reportsToGithubUserId: "9",
      }),
      member({
        githubUserId: "3",
        githubLogin: "cy",
        teamName: "Checkout",
        technicalLead: true,
        reportsToGithubUserId: "9",
      }),
    ],
    repositories: [],
  });
  const payments = org.units.find((u) => u.name === "Payments")!;
  const domain = org.units.find((u) => u.kind === "domain")!;

  test("contained items never rise; boundary items do", () => {
    expect(isVisibleAtUnit(org.units, { unitId: payments.id, boundary: false }, "org")).toBe(false);
    expect(isVisibleAtUnit(org.units, { unitId: payments.id, boundary: true }, "org")).toBe(true);
    expect(isVisibleAtUnit(org.units, { unitId: payments.id, boundary: true }, domain.id)).toBe(
      true,
    );
    expect(isVisibleAtUnit(org.units, { unitId: payments.id, boundary: false }, payments.id)).toBe(
      true,
    );
  });

  test("counts per unit apply the same rule everywhere", () => {
    const counts = rollUpCounts(org.units, [
      { unitId: payments.id, boundary: false },
      { unitId: payments.id, boundary: true },
      { unitId: domain.id, boundary: false },
    ]);
    expect(counts[payments.id]).toBe(2);
    expect(counts[domain.id]).toBe(2); // boundary from pod + domain's own
    expect(counts["org"]).toBe(1); // only the boundary item reaches the top
  });
});
