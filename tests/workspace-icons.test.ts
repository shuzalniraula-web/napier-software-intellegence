import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  ActivityIcon,
  BuildspaceIcon,
  CompanyIcon,
  CoworkIcon,
  IssuesIcon,
  IssuesPrIcon,
  MapIcon,
  MemoryIcon,
  OverviewIcon,
  PolicyIcon,
  ScorecardIcon,
  ThreadIcon,
  UploadIcon,
} from "../src/components/graph/WorkspaceIcons";

const ICONS = [
  ["Overview", OverviewIcon],
  ["Issues", IssuesIcon],
  ["Co Work", CoworkIcon],
  ["Buildspace", BuildspaceIcon],
  ["Scorecard", ScorecardIcon],
] as const;

describe("bespoke workspace icons", () => {
  test("each renders a 24-grid stroke svg in currentColor", () => {
    for (const [name, Icon] of ICONS) {
      const html = renderToString(createElement(Icon, { size: 16 }));
      expect(html).toContain("<svg");
      expect(html).toContain('viewBox="0 0 24 24"');
      expect(html).toContain('stroke="currentColor"');
      expect(html).toContain('width="16"');
      void name;
    }
  });

  test("geometric primitives per mark (no borrowed clip-art shapes)", () => {
    const overview = renderToString(createElement(OverviewIcon));
    expect(overview).toContain("<circle");
    const cowork = renderToString(createElement(CoworkIcon));
    // two people: one head circle plus shoulder arcs (redesigned mark)
    expect(cowork.match(/<circle/g)?.length).toBe(1);
    expect(cowork.match(/<path/g)?.length).toBeGreaterThanOrEqual(3);
    const buildspace = renderToString(createElement(BuildspaceIcon));
    expect(buildspace).toContain("<path");
    const scorecard = renderToString(createElement(ScorecardIcon));
    expect(scorecard.match(/<path/g)?.length).toBe(3);
  });

  test("team workspace glyphs render on the same grid", () => {
    const teamIcons = [
      CompanyIcon,
      MapIcon,
      ActivityIcon,
      IssuesPrIcon,
      MemoryIcon,
      PolicyIcon,
      ThreadIcon,
      UploadIcon,
    ] as const;
    for (const Icon of teamIcons) {
      const html = renderToString(createElement(Icon, { size: 16 }));
      expect(html).toContain('viewBox="0 0 24 24"');
      expect(html).toContain('stroke="currentColor"');
      expect(html).toContain('width="16"');
    }
    // Memory = layered rings: outer + inner circle + filled center dot.
    const memory = renderToString(createElement(MemoryIcon));
    expect(memory.match(/<circle/g)?.length).toBe(3);
    // Pulse is a single path.
    const pulse = renderToString(createElement(ActivityIcon));
    expect(pulse.match(/<path/g)?.length).toBe(1);
  });
});
