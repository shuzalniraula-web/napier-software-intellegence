import { readFileSync, writeFileSync } from "node:fs";
const path = "src/lib/evidence.ts";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");

// Add outages input.
text = text.replace(
  `  lessons?: ConsequenceLesson[];
}): EvidenceReport {
  const { repository, path, analysis, history, lessons = [] } = input;`,
  `  lessons?: ConsequenceLesson[];
  /** observed CI/deploy failures tied to this area */
  outages?: Array<{ summary: string; at: string }>;
}): EvidenceReport {
  const { repository, path, analysis, history, lessons = [], outages = [] } = input;`,
);

// Hotspot + incident history in Risk.
text = text.replace(
  `  if (commits.length)
    risk.lines.push({ text: \`Changed in \${commits.length} observed commit(s).\`, detail: commits[0]?.message });`,
  `  const breaks = relevantLessons.reduce((sum, lesson) => sum + lesson.breaks, 0);
  if (commits.length)
    risk.lines.push({
      text:
        breaks > 0
          ? \`Hotspot: changed \${commits.length} time(s) and broke something \${breaks} time(s).\`
          : \`Changed \${commits.length} time(s), with no break recorded here yet.\`,
      detail: commits[0]?.message,
    });
  for (const outage of outages.slice(0, 2))
    risk.lines.push({
      text: \`A real failure was recorded here: \${outage.summary.slice(0, 90)}.\`,
      detail: outage.at.slice(0, 10),
    });`,
);

// Contracts: connected-to list, flags and "if you change it".
text = text.replace(
  `  if (target?.exports.length)
    contracts.lines.push({
      text: \`Exports \${target.exports.slice(0, 6).join(", ")}\${target.exports.length > 6 ? \` (+\${target.exports.length - 6})\` : ""}.\`,
      detail: \`\${dependents.length} internal importer(s).\`,
    });`,
  `  if (target?.exports.length)
    contracts.lines.push({
      text: \`Connected to: \${dependents.length} caller(s) in this repository.\`,
      detail: \`Exports \${target.exports.slice(0, 6).join(", ")}\${target.exports.length > 6 ? \` (+\${target.exports.length - 6})\` : ""}.\`,
    });
  if (dependents.length)
    contracts.lines.push({
      text: \`If you change it: \${[...new Set(dependents.flatMap((file) => file.services))].slice(0, 4).join(", ") || "no services"} and \${covered.size} test file(s) are in scope.\`,
      detail: dependents.slice(0, 6).map((file) => file.path).join(", "),
    });
  for (const flag of (target?.envVars ?? []).filter((env) => /FLAG|FEATURE|CONFIG|MODE|ENV/i.test(env)).slice(0, 4))
    contracts.lines.push({ text: \`Config flag: \${flag} can make this behave differently by environment.\` });`,
);

// Structure: constraint + tight coupling.
text = text.replace(
  `  for (const cycle of cycles.slice(0, 2))
    structure.lines.push({ text: \`Part of an import cycle: \${cycle.join(" → ")}\` });`,
  `  for (const cycle of cycles.slice(0, 2))
    structure.lines.push({ text: \`Hard to change safely: part of an import cycle (\${cycle.join(" → ")}).\` });
  if (dependents.length && target?.exports.length)
    structure.lines.push({
      text: \`Constraint: changing \${target.exports[0]} means updating \${dependents.length} place(s).\`,
      detail: dependents.slice(0, 6).map((file) => file.path).join(", "),
    });`,
);

// Operations: which endpoints this reaches, ships-with, and honest gaps.
text = text.replace(
  `  if (target?.role === "api" || target?.role === "route")
    operations.lines.push({ text: "This file is an entrypoint — a request can reach it." });`,
  `  if (target?.role === "api" || target?.role === "route")
    operations.lines.push({ text: "This file is an entrypoint — a request can reach it." });
  const reachedEntrypoints = files.filter(
    (file) =>
      (file.role === "api" || file.role === "route") &&
      file.imports.some((ref) => ref.kind === "internal" && ref.target && nearby(ref.target, path)),
  );
  if (reachedEntrypoints.length)
    operations.lines.push({
      text: \`Production link: \${reachedEntrypoints.length} endpoint(s) reach this code.\`,
      detail: reachedEntrypoints.slice(0, 5).map((file) => file.path).join(", "),
    });
  const shipped = [...coChange.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
  for (const [file, count] of shipped)
    operations.lines.push({ text: \`Ships with \${file} — changed together in \${count} commit(s).\`, detail: "Deploy relationship from git history." });`,
);
text = text.replace(
  `  if (!commits.length)
    operations.lines.push({ text: "No deploy or traffic data is connected — Nykst does not claim it." });`,
  `  operations.lines.push({
    text: "Traffic, error rates and cost are not connected — Nykst does not claim them.",
  });`,
);
writeFileSync(path, text);
console.log("evidence deepened");