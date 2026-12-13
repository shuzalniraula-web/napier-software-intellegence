import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  BuildspaceIcon,
  CoworkIcon,
  IssuesIcon,
  OverviewIcon,
  ScorecardIcon,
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
    // two interlocking rings
    expect(cowork.match(/<circle/g)?.length).toBe(2);
    const buildspace = renderToString(createElement(BuildspaceIcon));
    expect(buildspace).toContain("<path");
    const scorecard = renderToString(createElement(ScorecardIcon));
    expect(scorecard.match(/<path/g)?.length).toBe(3);
  });
});
