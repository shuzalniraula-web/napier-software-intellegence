/**
 * Deterministic answer generator for the core 5 pillars.
 *
 * Builds a plain-language answer from stored repository evidence — files,
 * commits, pull requests, imports, dependents and consequences. No AI key,
 * no network, no hallucination: every line is a fact from the analysis.
 */

import type { CoreAiEvidenceBundle, CoreAiPillar, CoreAiSource } from "./core-ai";
import { CORE_AI_PILLAR_META } from "./core-ai";

export type DeterministicAnswer = {
  /** Short headline for the answer. */
  headline: string;
  /** Full plain-language answer the user reads. */
  answer: string;
  /** Which facts back this answer, named explicitly. */
  backing: string[];
  /** True when the evidence is rich enough for a confident answer. */
  confident: boolean;
  /** What the evidence does not cover, stated honestly. */
  limitations: string[];
};

/** Group sources by kind for a natural narrative. */
function group(sources: CoreAiSource[]) {
  const files = sources.filter((s) => s.kind === "file");
  const commits = sources.filter((s) => s.kind === "commit");
  const pulls = sources.filter((s) => s.kind === "pull_request");
  return { files, commits, pulls };
}

/** Build a deterministic answer for a pillar question from its evidence. */
export function deterministicAnswer(
  pillar: CoreAiPillar,
  bundle: CoreAiEvidenceBundle,
  question: string,
): DeterministicAnswer {
  const { files, commits, pulls } = group(bundle.sources);
  const meta = CORE_AI_PILLAR_META[pillar];
  const backing: string[] = [];
  const limitations: string[] = [];
  let answer = "";

  // No evidence at all — say so plainly.
  if (!bundle.sources.length) {
    return {
      headline: `${meta.label}: no stored evidence yet`,
      answer:
        `Napier has no stored analysis for this area yet, so it cannot give a ` +
        `grounded answer. Sync the repository so the map, history and consequences ` +
        `are captured, then ask again.`,
      backing: [],
      confident: false,
      limitations: ["No repository analysis is stored for this area."],
    };
  }

  switch (pillar) {
    case "code": {
      const exact = files.filter((f) => f.strength === "exact");
      answer =
        `${files.length} file(s) are in scope. ` +
        (exact.length
          ? `${exact.length} have the exact source stored (${exact
              .map((f) => f.path)
              .join(", ")}). `
          : `${files.length} are verified in the map (${files
              .map((f) => f.path)
              .join(", ")}), but exact source is not stored for them. `) +
        `Line counts where available: ${
          files
            .filter((f) => f.lineCount)
            .map((f) => `${f.path} · ${f.lineCount} lines`)
            .join("; ") || "unknown"
        }.`;
      for (const f of files) backing.push(`File evidence: ${f.path ?? f.label}`);
      if (!exact.length)
        limitations.push("Exact file contents are not stored, so code-level detail is limited.");
      break;
    }

    case "architecture": {
      answer =
        `${files.length} file(s) sit in this area: ${files
          .map((f) => f.path)
          .join(", ")}. ` +
        `${bundle.verifiedFileCount} file(s) are verified in the repository map with exact paths. ` +
        `The evidence chain behind this answer is ${bundle.exactSourceCount} exact source(s) and ${
          bundle.verifiedFileCount
        } verified path(s).`;
      for (const f of files) backing.push(`Architecture map entry: ${f.path ?? f.label}`);
      limitations.push("Only imported files inside this repository are visible; runtime callers are not captured.");
      break;
    }

    case "impact": {
      const pullsCount = pulls.length;
      answer =
        `A change here reaches ${files.length} file(s) in scope. ` +
        `${commits.length} recent commit(s) and ${pullsCount} pull request(s) touched the same area. ` +
        `Breaking a caller named in the import graph would surface as a compile error — ` +
        `the exact source is ${
          files.some((f) => f.strength === "exact") ? "available" : "not stored"
        }, so Napier does not claim runtime proof.`;
      for (const f of files) backing.push(`Impact surface: ${f.path ?? f.label}`);
      for (const c of commits) backing.push(`Recent change: ${c.label}`);
      if (!files.some((f) => f.strength === "exact"))
        limitations.push("Exact source is not stored, so blast-radius is map-level, not compiler-level.");
      break;
    }

    case "history": {
      answer =
        `${commits.length} commit(s) and ${pulls.length} pull request(s) explain how this area moved. ` +
        (commits.length
          ? `Most recent: ${commits[0]?.label}. `
          : "No commit evidence is stored. ") +
        (pulls.length
          ? `Latest PR: ${pulls[0]?.label}. `
          : "No pull request evidence is stored. ");
      for (const c of commits) backing.push(`Commit: ${c.label}`);
      for (const p of pulls) backing.push(`Pull request: ${p.label}`);
      if (!commits.length && !pulls.length)
        limitations.push("No git history is stored for this area, so change history cannot be summarized.");
      break;
    }

    case "memory": {
      answer =
        `${bundle.exactSourceCount} exact source(s) and ${bundle.verifiedFileCount} verified path(s) ` +
        `carry what Napier proved for this area. ${commits.length} commit(s) and ${
          pulls.length
        } pull request(s) are on record. ` +
        `Consequence memory — the outcome half — is stored separately and is consulted when a real outcome exists.`;
      for (const f of files) backing.push(`Memory anchor: ${f.path ?? f.label}`);
      for (const c of commits) backing.push(`Recorded change: ${c.label}`);
      limitations.push("What consequences followed is stored in the consequence layer, not in this snapshot.");
      break;
    }
  }

  // Always state the repository ref so the answer is traceable.
  const trace = `Source: repository analysis${
    bundle.repository ? ` of ${bundle.repository}` : ""
  }${bundle.ref ? ` at ${bundle.ref}` : ""}.`;
  answer += ` ${trace}`;

  return {
    headline: `${meta.label}: ${files.length} file(s) in scope`,
    answer,
    backing,
    confident: bundle.exactSourceCount > 0 || bundle.verifiedFileCount > 0,
    limitations,
  };
}

/** A compact one-line summary for lists and tooltips. */
export function deterministicSummary(pillar: CoreAiPillar, bundle: CoreAiEvidenceBundle) {
  const { files, commits, pulls } = group(bundle.sources);
  const meta = CORE_AI_PILLAR_META[pillar];
  if (!bundle.sources.length) return `${meta.label}: no stored evidence yet`;
  return `${meta.label}: ${files.length} file(s), ${commits.length} commit(s), ${pulls.length} PR(s)`;
}

/** Whether the question can be answered without AI from the stored evidence. */
export function canAnswerDeterministically(bundle: CoreAiEvidenceBundle) {
  return bundle.sources.length > 0;
}