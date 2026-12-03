/**
 * Plain-language explanations for the website board. Each one says what the
 * feature does and what it shows — no navigation, no jargon, no promises
 * Nykst cannot keep.
 */

export const FEATURE_ABOUT: Record<string, string> = {
  map: "Nykst reads your real code with the TypeScript compiler and maps files, imports, services and data. You see what connects to what, with the exact line where the connection exists. Nothing is guessed from file names.",
  understand:
    "Before you edit, Nykst compares the exact before and after and resolves which files import what you change. A block verdict names the file and line that will break. It never claims it ran your tests.",
  agents:
    "Several agents work on one question at the same time, each with a role and a different lens. Their answers come from your company's real code, history and outcomes — and they can keep working without an API key.",
  coding:
    "A draft is the reviewed record of an exact edit: the guard verdict, the blast result, the reasons and the score. Drafts flow to the team and back into the consequence loop, so the next change starts from what you learned.",
  memory:
    "Every reviewed change is a prediction. When CI reports what actually happened, Nykst joins the two and derives a lesson with a confidence score. Only observed outcomes count — a path with no history stays neutral.",
  report:
    "The scorecard measures the guard against what CI went on to say: verdict accuracy, right-when-it-flagged, break rates with an interval, and the changes that never got an outcome. It states what it cannot see.",
  team:
    "A team workspace is one system for every person and repository. Every edit is checked against all shared repositories, and one outcome teaches everyone. A lead sees the whole team's work in one view.",
  mcp:
    "MCP is the bridge from Nykst to any coding agent. The tools are read-only by default; your token gives the agent Nykst's map and memory, and nothing else. You can revoke it at any time.",
  "one-system":
    "Individuals work in their own repositories; a team combines them into one shared model. The same code, people and outcomes appear in one system instead of separate tools.",
  "team-guard":
    "When someone edits a file, the guard checks importers in the other team repositories too — not just this one. A break in another team's code is visible before the change merges.",
  "shared-memory":
    "One real outcome becomes one lesson for the whole company. The next person — or agent — touching that path starts from what the company already paid for, instead of repeating the mistake.",
  "team-agents":
    "Co Work agents carry your team's context and a role lens: reviewer, mentor, planner. They answer from the company's evidence, including decisions and findings other people left behind.",
  "team-work":
    "The workspace shows who is active, which areas are being worked on, and what moved recently — pulled from the same signals the activity feed uses, so individual and team views are the same data from two angles.",
  "company-report":
    "The company scorecard shows how well the guard is really doing against real CI outcomes, with attribution quality and open questions. It is measured, not asserted.",
};

export type EvidenceGroupCopy = {
  title: string;
  blurb: string;
  items: Array<{ label: string; about: string; example: string }>;
};

export const EVIDENCE_GROUPS: EvidenceGroupCopy[] = [
  {
    title: "Risk",
    blurb: "What history says about this area.",
    items: [
      {
        label: "Hotspots",
        about: "Files that change often and have broken things before. Nykst counts real commits and real outcomes — it does not label a file risky just because it looks complex.",
        example: "Changed 11 times · broke 3 times",
      },
      {
        label: "Incidents and reverts",
        about: "Past failures tied to this area. Only outcomes that name the file are counted — a company-wide outage is not evidence about one path.",
        example: "A real failure was recorded here on 2026-12-02",
      },
      {
        label: "Untested impact",
        about: "Files a change would affect that no test in the analysis covers. This is the most useful line: it names the gap before you merge.",
        example: "11 dependent files have no covering test",
      },
    ],
  },
  {
    title: "Contracts",
    blurb: "Who depends on this, and what it reaches.",
    items: [
      {
        label: "API, data and event contracts",
        about: "Exports, tables and services this file touches, with the callers that use them. Changing an export means updating every caller — Nykst names them.",
        example: "12 callers across 1 repo · reads the users table",
      },
      {
        label: "Contracts shared with other repositories",
        about: "When the same service, table or environment variable is used by another repository on your team, nothing imports it in your repo — but the contract is real. Nykst shows the shared link and names the repositories.",
        example: "Contract across repositories: supabase also used by 2 other team repositories",
      },
      {
        label: "Config and feature flags",
        about: "Environment variables and flags that make code behave differently per environment. They connect files that look unrelated in the import graph.",
        example: "Reads FEATURE_BILLING_V2",
      },
    ],
  },
  {
    title: "Structure",
    blurb: "How this part fits — and where it is tangled.",
    items: [
      {
        label: "Architecture rules",
        about: "The role a file plays and what it is allowed to depend on. Nykst shows the real edges, so a rule being broken is visible as a line, not an opinion.",
        example: "Role: lib · imports 1 file · 12 direct importers",
      },
      {
        label: "Circular and tightly coupled areas",
        about: "Import cycles and files that changed together many times. These are hard to change safely — an agent in one session cannot see the co-change signal alone.",
        example: "Part of an import cycle · changed together 7 times but never imports it",
      },
      {
        label: "Dead code",
        about: "Nothing depends on this file in the stored graph. That is a deletion candidate — with the honest limit that runtime-only imports may not appear.",
        example: "No dependents in the analysis",
      },
    ],
  },
  {
    title: "Operations",
    blurb: "What this code actually serves.",
    items: [
      {
        label: "Production link",
        about: "Entrypoints that reach this code and the services it calls, with file and line evidence. These are real connections from the analysis, not assumptions.",
        example: "3 endpoints reach this code · calls Supabase at auth.ts:36",
      },
      {
        label: "Deploy relationships",
        about: "Files that changed together in past commits — a plain signal from git history about what ships together. Across repositories, Nykst also shows the ones that changed on the same day, which no single agent session can see.",
        example: "Ships with retries.ts — changed together in 9 commits · co-shipped with acme/checkout on 3 days",
      },
      {
        label: "Cost and dependency health",
        about: "Nykst counts the external packages a file imports but does not connect versions, vulnerabilities or spend. It says so instead of inventing a number; check your own cost and dependency tools.",
        example: "7 external packages imported here · versions and vulnerabilities not connected",
      },
    ],
  },
];