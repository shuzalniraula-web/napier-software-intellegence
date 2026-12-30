/**
 * Plain-language explanations for the website board. Each one says what the
 * feature does and what it shows — no navigation, no jargon, no promises
 * Napier cannot keep.
 */

export const FEATURE_ABOUT: Record<string, string> = {
  map: "Napier reads your real code with the TypeScript compiler and maps files, imports, services and data. You see what connects to what, with the exact line where the connection exists. Nothing is guessed from file names.",
  understand:
    "Before you edit, Napier compares the exact before and after and resolves which files import what you change. A block verdict names the file and line that will break. It never claims it ran your tests.",
  impact:
    "The impact explorer lists every place a change actually broke something, ranked by recorded failures. Each entry carries the root cause the company learned, when and how it failed, the dependencies a failure travels along, the code and the pull requests behind it, plus recurrence, a blast-radius preview and a pre-change checklist — so the same issue never comes back.",
  agents:
    "Several agents work on one question at the same time, each with a role and a different lens. Their answers come from your company's real code, history and outcomes — and they can keep working without an API key.",
  coding:
    "Virtual Coding writes the change only after it has read the code that made this part what it is. Before a single line is written it shows the previous version of the file, who touched it, the pull request and commit behind it, the files that import it, the services and endpoints it reaches, and the company lessons on that path. The code it then writes is shaped by all of that — it fits the repository it is going into, not a generic example.",
  memory:
    "Every reviewed change is a prediction. When CI reports what actually happened, Napier joins the two and derives a lesson with a confidence score. Only observed outcomes count — a path with no history stays neutral.",
  report:
    "The scorecard measures the guard against what CI went on to say: verdict accuracy, right-when-it-flagged, break rates with an interval, and the changes that never got an outcome. It states what it cannot see.",
  team: "A team workspace is one system for every person and repository. Every edit is checked against all shared repositories, and one outcome teaches everyone. A lead sees the whole team's work in one view.",
  mcp: "MCP is the bridge from Napier to any coding agent. The tools are read-only by default; your token gives the agent Napier's map and memory, and nothing else. You can revoke it at any time.",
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
        about:
          "Files that change often and have broken things before. Napier counts real commits and real outcomes — it does not label a file risky just because it looks complex.",
        example: "Changed 11 times · broke 3 times",
      },
      {
        label: "Incidents and reverts",
        about:
          "Past failures tied to this area. Only outcomes that name the file are counted — a company-wide outage is not evidence about one path.",
        example: "A real failure was recorded here on 2026-12-02",
      },
      {
        label: "Untested impact",
        about:
          "Files a change would affect that no test in the analysis covers. This is the most useful line: it names the gap before you merge.",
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
        about:
          "Exports, tables and services this file touches, with the callers that use them. Changing an export means updating every caller — Napier names them.",
        example: "12 callers across 1 repo · reads the users table",
      },
      {
        label: "Contracts shared with other repositories",
        about:
          "When the same service, table or environment variable is used by another repository on your team, nothing imports it in your repo — but the contract is real. Napier shows the shared link and names the repositories.",
        example: "Contract across repositories: supabase also used by 2 other team repositories",
      },
      {
        label: "Config and feature flags",
        about:
          "Environment variables and flags that make code behave differently per environment. They connect files that look unrelated in the import graph.",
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
        about:
          "The role a file plays and what it is allowed to depend on. Napier shows the real edges, so a rule being broken is visible as a line, not an opinion.",
        example: "Role: lib · imports 1 file · 12 direct importers",
      },
      {
        label: "Circular and tightly coupled areas",
        about:
          "Import cycles and files that changed together many times. These are hard to change safely — an agent in one session cannot see the co-change signal alone.",
        example: "Part of an import cycle · changed together 7 times but never imports it",
      },
      {
        label: "Dead code",
        about:
          "Nothing depends on this file in the stored graph. That is a deletion candidate — with the honest limit that runtime-only imports may not appear.",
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
        about:
          "Entrypoints that reach this code and the services it calls, with file and line evidence. These are real connections from the analysis, not assumptions.",
        example: "3 endpoints reach this code · calls Supabase at auth.ts:36",
      },
      {
        label: "Deploy relationships",
        about:
          "Files that changed together in past commits — a plain signal from git history about what ships together. Across repositories, Napier also shows the ones that changed on the same day, which no single agent session can see.",
        example:
          "Ships with retries.ts — changed together in 9 commits · co-shipped with acme/checkout on 3 days",
      },
      {
        label: "Cost and dependency health",
        about:
          "Napier counts the external packages a file imports but does not connect versions, vulnerabilities or spend. It says so instead of inventing a number; check your own cost and dependency tools.",
        example: "7 external packages imported here · versions and vulnerabilities not connected",
      },
    ],
  },
];

/**
 * Deeper, technical explanations for the floating board. Tapping a tile opens
 * this instead of navigating away — anyone can learn what Napier does and how it
 * works without connecting GitHub first. Every claim here traces to real code in
 * this repository, and each entry states what it cannot see.
 */

export type FeatureTechnical = {
  /** What the feature does, in one sentence. */
  what: string;
  /** How it actually works — the mechanism, step by step. */
  how: string[];
  /** Where the data comes from, or how to check it yourself. */
  source: string;
  /** What needs a connection, or what this cannot see. */
  limits: string;
};

export const FEATURE_TECHNICAL: Record<string, FeatureTechnical> = {
  map: {
    what: "Builds a live map of a repository from its real source code — files, imports, external services, data resources, and the exact importers of every file.",
    how: [
      "The repository archive is downloaded once, then every JavaScript/TypeScript file is parsed with the TypeScript compiler — the same parser your editor uses.",
      "Each import statement becomes a graph edge. The resolver tries .ts/.tsx/.js/.jsx and /index variants before it calls a target unresolved, so the graph reflects real code, not naming guesses.",
      "Services and data resources are detected from actual imports and call sites (for example @supabase/supabase-js, api.github.com) and from environment variable reads.",
      "The output is a node graph with LOC, importers, dependents, blast level and import cycles per file — the same numbers the graph header shows.",
    ],
    source:
      "Parsed from the code at one specific commit, shown on the page. The map for this very repository reports 391 files, 1,001 import edges, 10 services and 1 cycle — you can re-run it with Re-analyze.",
    limits:
      "Only JavaScript/TypeScript sources get dependency edges. Imports built from runtime strings (import(variable)) are invisible by design, and other languages appear in the tree without edges.",
  },
  understand: {
    what: "Checks a proposed change before you make it, by resolving exactly which files import what you touched.",
    how: [
      "You give it the exact before and after contents of every file you plan to change.",
      "It re-parses both sides and compares the export surface: what was removed, reshaped or added.",
      "It walks the compiler-built import graph to list every importing file that breaks, the runtime dependents, the entrypoints and the tests that cover the path.",
      "It returns a deterministic verdict — clear, warn or block — with the evidence attached, and records the prediction so the real CI outcome can later confirm or contradict it.",
    ],
    source:
      "The verdict is computed from the stored analysis of your repository (60dede39 for this one) plus your diff. Try it: the companion's blast-radius tool runs on any path.",
    limits:
      "It compares exports and imports only. It does not run tests, build or deploy — CI stays the authority, and a clear verdict never proves behaviour is unchanged.",
  },
  impact: {
    what: "Lists every path where a change actually broke something, ranked by recorded failures, with the full story behind each impact.",
    how: [
      "Real recorded outcomes are joined with consequence lessons: when each failure happened, how it surfaced, and the root cause the company already learned.",
      "The stored analysis adds the dependency facts: who imports the path and breaks if you change it, what the path itself imports, and which services, tests and entrypoints are in scope.",
      "Stored history adds the commits and pull requests that touched the path — the code that moved, not a guess.",
      "Three extras close the loop: recurrence (how many times it failed and how many the gate caught), a blast-radius preview of touching it now, and a deterministic pre-change checklist.",
    ],
    source:
      "Aggregated from recorded activation events, the consequence lessons and the repository analysis — the same stored evidence the guard and the board use.",
    limits:
      "Only recorded failures appear. A repository with no outcomes yet shows the neutral empty state — Napier never invents an impact that was not observed.",
  },
  agents: {
    what: "Several agents work one question at the same time, each with a role and a different lens, answering from your company's real evidence.",
    how: [
      "A question is routed to the evidence layer: the code map, the consequence memory, the decision ledger and findings other people or agents left.",
      "Each agent takes a role lens — reviewer, mentor, planner — so the same question is examined from several angles instead of one generic answer.",
      "Answers cite their evidence by file and line; anything the system cannot see is stated as a blind spot instead of guessed.",
      "It runs on your own API key if you add one (BYOK), or on a server default; the key never leaves your workspace unencrypted.",
    ],
    source:
      "The answers are built from the same stored analysis that powers the map and the guard — not from the open internet.",
    limits:
      "It answers from what the analysis can prove. Tests, traffic and cost are outside the graph and are reported as blind spots, not estimated.",
  },
  coding: {
    what: "Writes the change virtually first: it reads the previous code, its dependencies, its pull requests and commits, and the team's recorded outcomes — then produces an edit that already understands what it touches.",
    how: [
      "Before writing, Napier shows the earlier code of this part and the commits and pull requests that created it — you can see why it looks the way it does.",
      "It lists what the file imports and what imports it, the services and endpoints the change can reach, and the lessons recorded on that path.",
      "The generated edit is validated: it must parse as code, differ from the original and keep the existing exports and signatures.",
      "The result becomes a reviewed draft with the guard verdict and score, and can be pushed as a real branch and pull request when GitHub is connected.",
    ],
    source:
      "Drafts live in your team workspace (team_workspace_code_drafts) and are visible to the whole team, not one laptop.",
    limits:
      "Pushing code to GitHub needs a connected GitHub account with write access. Reading, reviewing and drafting do not.",
  },
  memory: {
    what: "Learns from what actually happened: every reviewed change is a prediction, and when CI reports the real outcome, Napier joins the two into a lesson.",
    how: [
      "Each blast-radius check is stored as a prediction against a specific commit.",
      "When CI or a deploy confirms the outcome, the prediction is resolved: did it break, and was the verdict right?",
      "From resolved outcomes it derives a break rate with an interval and a confidence score, and adjusts scrutiny on that path.",
      "A path with fewer than two real outcomes stays neutral — history does not get invented.",
    ],
    source:
      "Lessons carry their own numbers: how many changes, how many broke, and the confidence. The lesson on a protected path is quoting those figures, not an opinion.",
    limits:
      "Only observed outcomes count. If a change never gets a CI outcome recorded, that path's history stays incomplete and is flagged as such.",
  },
  report: {
    what: "Measures the guard against what CI went on to say: verdict accuracy, right-when-it-flagged, break rates with an interval, and the changes that never got an outcome.",
    how: [
      "For every resolved prediction, Napier compares the guard's verdict with the real CI outcome.",
      "It counts false positives (flagged, nothing broke) and false negatives (called safe, something broke) separately.",
      "Break rates are reported with an interval, so a path with three changes reads differently from one with three hundred.",
      "It lists the changes that never received an outcome, so the measurement can be audited rather than trusted.",
    ],
    source:
      "The scorecard is computed from the same outcome ledger as the lessons — measured, not asserted.",
    limits:
      "It can only score what CI actually reported. Silence is reported as unmeasured, not as a pass.",
  },
  mcp: {
    what: "Connects Napier to any coding agent — Claude Code, Cursor, Codex, OpenCode — so the agent works from your company's map and memory instead of guessing.",
    how: [
      "Napier exposes an MCP endpoint with a fixed set of read-only tools: the starting position, the blast-radius check, consequence history, the latest artifact and more.",
      "You create a token for the agent; the token is stored hashed in your workspace and can be revoked at any time.",
      "The agent calls the tools from inside its own session — it gets your map, lessons and guard policy without a browser.",
      "Write actions (creating a draft, pushing a PR) stay explicit and separate from the read tools.",
    ],
    source:
      "The tool list is public — the live endpoint exposes seventeen tools, including napier_blast_radius, napier_consequence and napier_propose_change.",
    limits:
      "The token grants access to the evidence layer for one workspace. Revoke it and access stops immediately; nothing else in your account is exposed.",
  },
  "one-system": {
    what: "Puts every person and repository of a team into one living model instead of separate per-repo tools.",
    how: [
      "A workspace lists its members and the repositories they can read.",
      "Each repository is analyzed the same way, so one graph covers all of them with the same evidence rules.",
      "Roles decide what a member can see and do, so a lead's view is a superset, not a different product.",
    ],
    source:
      "Workspace membership and roles are stored server-side in team_workspaces and team_workspace_members.",
    limits:
      "Napier only sees repositories that were analysed or that a connected account can read — it cannot infer access it was never granted.",
  },
  "team-guard": {
    what: "Checks every change against the other repositories your team owns, not just the one you are editing.",
    how: [
      "When an edit touches a file, Napier resolves its importers in every repository the workspace covers.",
      "Shared contracts — the same service, table or environment variable used by another repository — are linked even though nothing imports them in your repo.",
      "A break that would land in another team's repository is reported before the change merges.",
    ],
    source:
      "Cross-repo links come from the shared service/table/env analysis, not from guessing by repository name.",
    limits:
      "It needs the other repositories analysed (or accessible) to resolve their side of the contract.",
  },
  "shared-memory": {
    what: "One real outcome becomes one lesson for the whole company, inherited by every person and agent who touches that path next.",
    how: [
      "Outcomes are recorded against the exact path and commit that caused them.",
      "The derived lesson carries its numbers — changes, breaks, confidence — and travels with the path, not the person.",
      "Any agent session that starts on that path receives the lesson before it proposes an edit.",
    ],
    source:
      "This is the same consequence memory the graph page quotes — including when history disagrees with the current score.",
    limits:
      "A lesson needs at least one real outcome; unproven paths are labelled unproven instead of being given a score.",
  },
  "team-agents": {
    what: "Co Work agents carry your team's context and a role lens, answering from company evidence including decisions other people left behind.",
    how: [
      "The workspace supplies the shared repositories, so an agent's answer spans the team's code, not one repo.",
      "Role lenses (reviewer, mentor, planner) decide which evidence is emphasised for the question asked.",
      "Findings and decisions recorded by people are part of the evidence, so answers reference prior reasoning.",
    ],
    source: "The same evidence layer the map and the guard use, scoped to the workspace.",
    limits:
      "Agents report blind spots honestly: what the analysis cannot see is stated, not filled in.",
  },
  "team-work": {
    what: "Shows who is active, which areas are being worked on, and what moved recently — from the same signals the activity feed uses.",
    how: [
      "Activity comes from workspace events (activation, cowork runs, drafts) rather than from spying on commits.",
      "Areas are derived from the shared graph, so an active area maps to real files.",
      "The individual view and the team view read the same data from two angles, so they cannot disagree.",
    ],
    source: "Workspace events are stored server-side and visible only to workspace members.",
    limits:
      "It shows work recorded in Napier; work that never touches Napier is simply not in the feed.",
  },
  "company-report": {
    what: "The company-wide scorecard: how well the guard is really doing against real CI outcomes, with attribution quality and open questions.",
    how: [
      "It aggregates the outcome ledger across all repositories in the company.",
      "Verdict accuracy, right-when-it-flagged and break rates with intervals are reported per path and overall.",
      "Changes that never got an outcome are listed, so the number can be audited.",
    ],
    source:
      "Computed from the same resolved predictions the lessons come from — no separate, softer metric.",
    limits:
      "Measured only where CI reported. Missing outcomes are shown as gaps, not silently averaged.",
  },
};
