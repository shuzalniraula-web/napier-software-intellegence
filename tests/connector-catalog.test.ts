import { describe, expect, test } from "bun:test";
import {
  CONNECTOR_CATALOG,
  TOKEN_CONNECTOR_IDS,
  isTokenConnectorId,
} from "../src/lib/connectors/catalog";

describe("connector catalog", () => {
  test("ships at least 40 integrations with unique ids", () => {
    expect(CONNECTOR_CATALOG.length).toBeGreaterThanOrEqual(40);
    const ids = CONNECTOR_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("every token connector in the catalog has a probe-backed id and vice versa", () => {
    const tokenEntries = CONNECTOR_CATALOG.filter((e) => e.connect.type === "token").map((e) => e.id);
    expect([...tokenEntries].sort()).toEqual([...TOKEN_CONNECTOR_IDS].sort());
    for (const id of TOKEN_CONNECTOR_IDS) expect(isTokenConnectorId(id)).toBe(true);
    expect(isTokenConnectorId("slack")).toBe(false);
  });

  test("every entry has a blurb and a real destination (token fields, MCP url, or docs url)", () => {
    for (const entry of CONNECTOR_CATALOG) {
      expect(entry.blurb.length).toBeGreaterThan(20);
      if (entry.connect.type === "token") {
        expect(entry.connect.fields.length).toBeGreaterThan(0);
        expect(entry.connect.fields.every((f) => f.name && f.label)).toBe(true);
      } else if (entry.connect.type === "mcp") {
        // Empty url = command-snippet entry (Postgres/DbHub), still a real path.
        expect(entry.connect.url === "" || entry.connect.url.startsWith("https://")).toBe(true);
      } else {
        expect(entry.connect.url.startsWith("https://")).toBe(true);
      }
    }
  });

  test("game-changers are present", () => {
    const names = CONNECTOR_CATALOG.map((e) => e.name);
    for (const expected of ["Datadog", "Sentry", "Grafana", "PagerDuty", "Linear", "GitLab", "Vercel", "Cloudflare", "Stripe", "Notion", "Figma"])
      expect(names).toContain(expected);
  });
});
