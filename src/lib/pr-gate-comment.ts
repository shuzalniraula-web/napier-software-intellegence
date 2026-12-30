/**
 * The words Napier says on a pull request. Pure and testable: it takes a report
 * and returns a comment, so the exact text a reviewer reads is locked by tests
 * rather than by whatever the GitHub call happens to send.
 */

export type CommentEvidence = {
  verdict: "block" | "warn" | "clear";
  reasons: string[];
  breaks: string[];
  impact: { tests: string[] };
  consequence: {
    headline: string;
    lesson: string;
    breaks: number;
    resolved: number;
    confidence: number;
  } | null;
};

const MAX_BREAKS = 5;
const MAX_TESTS = 6;

export const COMMENT_MARKER = "<!-- napier-guard -->";
/** Pre-rename marker, still recognized so old guard comments are replaced, not duplicated. */
export const LEGACY_COMMENT_MARKER = "<!-- nykst-guard -->";

export function buildGuardComment(report: CommentEvidence): string {
  const head =
    report.verdict === "block" ? "Do not merge yet" : "Worth knowing before you merge";
  const lines: string[] = [COMMENT_MARKER, `## ${head}`, ""];

  if (report.verdict === "block") {
    const breaking = report.breaks.slice(0, MAX_BREAKS);
    if (breaking.length)
      lines.push(
        `This change breaks ${breaking.length} dependent${breaking.length === 1 ? "" : "s"}:`,
      );
    else lines.push("This change was flagged as breaking.");
    for (const path of breaking) lines.push(`- \`${path}\``);
    const hidden = report.breaks.length - breaking.length;
    if (hidden > 0) lines.push(`- …and ${hidden} more`);
    lines.push("Fix the change or update the importers first. The check run carries the full list.");
  } else lines.push(report.reasons[0] ?? "No dependent imports break on this change.");

  if (report.consequence && report.consequence.resolved > 0)
    lines.push(
      "",
      `**What happened here before:** ${report.consequence.headline} (${report.consequence.breaks} of ${report.consequence.resolved} changes broke something, confidence ${Math.round(report.consequence.confidence * 100)}%).`,
      `> ${report.consequence.lesson}`,
    );

  if (report.impact.tests.length)
    lines.push("", `Tests to run: ${report.impact.tests.slice(0, MAX_TESTS).join(", ")}`);

  lines.push(
    "",
    "Napier read your real code and your real outcomes. It did not run your tests — CI stays authoritative.",
  );
  return lines.join("\n");
}