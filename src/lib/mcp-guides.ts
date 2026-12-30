/**
 * Setup guides for connecting AI coding agents to Napier's MCP endpoint. Each guide renders
 * its snippets from the endpoint URL and an access token (or a placeholder), so the /mcp
 * page can fill in the real values as soon as a token is created.
 *
 * Formats were checked against each tool's own documentation (Claude Code, Cursor, VS Code,
 * Codex, Gemini CLI, Cline, Zed, Windsurf, mcp-remote). Claude Code and the Codex CLI
 * commands were also run against a local Napier endpoint.
 */

export const PRODUCTION_ORIGIN = "https://napier-software-intelligence.shuzalniraula.workers.dev";
export const TOKEN_PLACEHOLDER = "YOUR_NAPIER_TOKEN";

export type GuideContext = { url: string; token: string };

export type Snippet = {
  /** Short label above the block, e.g. "Terminal" or "~/.cursor/mcp.json". */
  title: string;
  language: "bash" | "json" | "toml" | "markdown";
  code: (ctx: GuideContext) => string;
  /** Extra explanation shown under the block. */
  note?: string;
};

export type Guide = {
  id: string;
  name: string;
  /** One line under the tab, shown before the steps. */
  summary: string;
  steps: string[];
  snippets: Snippet[];
  /** How to confirm the connection worked in this tool. */
  verify: string;
  /** Known limits or gotchas for this tool. */
  caveat?: string;
};

const json = (value: unknown) => JSON.stringify(value, null, 2);

const vscodeConfig = (url: string) =>
  json({
    servers: {
      napier: {
        type: "http",
        url,
        headers: { Authorization: "Bearer ${input:napier-token}" },
      },
    },
    inputs: [
      {
        type: "promptString",
        id: "napier-token",
        description: "Napier access token",
        password: true,
      },
    ],
  });

export const GUIDES: Guide[] = [
  {
    id: "claude-ai",
    name: "Claude (claude.ai)",
    summary: "Add Napier as a custom connector and sign in with GitHub. No token to paste.",
    steps: [
      "In claude.ai, open Settings → Connectors and add a custom connector.",
      "Paste the server URL below, then choose Connect and sign in with GitHub when Napier asks.",
      "Approve the access Napier requests. Claude returns on its own and lists Napier's tools.",
      "Start a chat and ask Claude something about your code — it calls Napier's tools itself.",
    ],
    snippets: [
      {
        title: "Server URL",
        language: "markdown",
        code: ({ url }) => url,
        note: "Claude discovers Napier's OAuth sign-in from this URL automatically. It never needs a napier_ token.",
      },
    ],
    verify:
      "Napier shows as a connected connector in Claude, and asking about your repository returns Napier's evidence.",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    summary: "Add Napier as a connector and sign in with GitHub. No token to paste.",
    steps: [
      "In ChatGPT, open Settings → Connectors. If your plan asks for it, enable Developer mode under Advanced.",
      "Create a new connector and paste the server URL below.",
      "Choose Connect, sign in with GitHub when Napier asks, and approve the access it requests.",
      "Start a chat with the connector enabled and ask about your code.",
    ],
    snippets: [
      {
        title: "Server URL",
        language: "markdown",
        code: ({ url }) => url,
        note: "ChatGPT discovers Napier's OAuth sign-in from this URL automatically. It never needs a napier_ token.",
      },
    ],
    verify:
      "Napier appears as a connected connector, and asking about your repository returns Napier's evidence.",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    summary: "One command. Napier is then available in every project.",
    steps: [
      "Make sure Claude Code is installed: running claude --version in a terminal should print a version.",
      "Run the command below in any terminal (macOS, Linux, Windows PowerShell or Command Prompt).",
      "Start Claude Code and type /mcp. napier should be listed as connected.",
    ],
    snippets: [
      {
        title: "Terminal",
        language: "bash",
        code: ({ url, token }) =>
          `claude mcp add --transport http --scope user napier ${url} --header "Authorization: Bearer ${token}"`,
        note: "--scope user makes it available in all your projects. Drop it to add Napier to the current project only.",
      },
      {
        title: "Share with your team: .mcp.json in the repo root",
        language: "json",
        code: ({ url }) =>
          json({
            mcpServers: {
              napier: {
                type: "http",
                url,
                headers: { Authorization: "Bearer ${NAPIER_TOKEN}" },
              },
            },
          }),
        note: "Commit this file, not your token. Each teammate creates their own token and exports NAPIER_TOKEN in their shell.",
      },
    ],
    verify: "claude mcp list shows napier as ✔ Connected, or type /mcp inside a session.",
  },
  {
    id: "cursor",
    name: "Cursor",
    summary: "Add a server to Cursor's MCP config file.",
    steps: [
      "Open ~/.cursor/mcp.json (all projects) or .cursor/mcp.json (this project). Create it if it doesn't exist.",
      "Paste the block below. If the file already lists servers, add only the napier entry inside mcpServers.",
      "Open Cursor Settings → MCP. napier should show a green dot and its tools.",
    ],
    snippets: [
      {
        title: "~/.cursor/mcp.json",
        language: "json",
        code: ({ url, token }) =>
          json({ mcpServers: { napier: { url, headers: { Authorization: `Bearer ${token}` } } } }),
        note: 'For a config file you commit to git, use "Bearer ${env:NAPIER_TOKEN}" instead of the token and set that environment variable.',
      },
    ],
    verify:
      "Cursor Settings → MCP lists napier with a green dot. In chat, agent mode can now call its tools.",
  },
  {
    id: "vscode",
    name: "VS Code",
    summary: "GitHub Copilot agent mode. VS Code asks for the token, so it never sits in a file.",
    steps: [
      "You need VS Code with GitHub Copilot signed in. MCP servers run in Copilot Chat's Agent mode.",
      "Create .vscode/mcp.json in your project (or run the command MCP: Open User Configuration for all projects).",
      "Paste the first block below into that file. It is file content, not a terminal command. Or use one of the terminal options, which create the file for you.",
      "VS Code shows a Start button above the server entry. Click it and paste your token when prompted.",
      "Open Copilot Chat in Agent mode and check the tools icon for napier.",
    ],
    snippets: [
      {
        title: ".vscode/mcp.json",
        language: "json",
        code: ({ url }) => vscodeConfig(url),
        note: "This is the content of a file. Open or create .vscode/mcp.json in VS Code and paste it there. Don't paste it into a terminal.",
      },
      {
        title: "Or create the file from a terminal (Windows PowerShell)",
        language: "bash",
        code: ({ url }) =>
          `New-Item -ItemType Directory -Force .vscode | Out-Null\n@'\n${vscodeConfig(url)}\n'@ | Set-Content .vscode\\mcp.json`,
        note: "Run it in your project folder. It writes the file for you.",
      },
      {
        title: "Or create the file from a terminal (macOS/Linux)",
        language: "bash",
        code: ({ url }) =>
          `mkdir -p .vscode\ncat > .vscode/mcp.json <<'EOF'\n${vscodeConfig(url)}\nEOF`,
        note: "Run it in your project folder. It writes the file for you.",
      },
    ],
    verify:
      "The tools icon in Copilot Chat (Agent mode) lists Napier's tools. If there is an error, run the command MCP: List Servers, choose napier and pick Show Output to read it.",
  },
  {
    id: "codex",
    name: "Codex CLI",
    summary: "Codex reads the token from an environment variable.",
    steps: [
      "Put your token in an environment variable, for example in ~/.zshrc or ~/.bashrc.",
      "Register the server.",
      "Restart Codex.",
    ],
    snippets: [
      {
        title: "Terminal (macOS/Linux)",
        language: "bash",
        code: ({ url, token }) =>
          `export NAPIER_TOKEN="${token}"\ncodex mcp add napier --url ${url} --bearer-token-env-var NAPIER_TOKEN`,
      },
      {
        title: "Terminal (Windows PowerShell)",
        language: "bash",
        code: ({ url, token }) =>
          `setx NAPIER_TOKEN "${token}"\n# Close and reopen the terminal, then:\ncodex mcp add napier --url ${url} --bearer-token-env-var NAPIER_TOKEN`,
        note: "export doesn't exist on Windows. setx saves the variable for new terminals.",
      },
      {
        title: "Or edit ~/.codex/config.toml",
        language: "toml",
        code: ({ url }) =>
          `[mcp_servers.napier]\nurl = "${url}"\nbearer_token_env_var = "NAPIER_TOKEN"`,
        note: "Use .codex/config.toml in a project to scope it to that project.",
      },
    ],
    verify: "codex mcp list shows napier as enabled with a Bearer token.",
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    summary: "One command, or edit settings.json.",
    steps: ["Run the command below.", "Start Gemini CLI and run /mcp to see napier and its tools."],
    snippets: [
      {
        title: "Terminal",
        language: "bash",
        code: ({ url, token }) =>
          `gemini mcp add --transport http --header "Authorization: Bearer ${token}" napier ${url}`,
      },
      {
        title: "Or edit ~/.gemini/settings.json",
        language: "json",
        code: ({ url, token }) =>
          json({
            mcpServers: { napier: { httpUrl: url, headers: { Authorization: `Bearer ${token}` } } },
          }),
        note: "Use .gemini/settings.json in a project to scope it to that project.",
      },
    ],
    verify: "/mcp inside Gemini CLI lists napier and its tools.",
  },
  {
    id: "opencode",
    name: "OpenCode",
    summary: "One entry in opencode.json — Napier in every project.",
    steps: [
      "Open opencode.json in your project (or the global one in ~/.config/opencode/).",
      'Add the entry below inside "mcp". If mcp already exists, add only the napier key.',
      "Restart OpenCode and confirm napier shows as a connected MCP server.",
    ],
    snippets: [
      {
        title: "opencode.json",
        language: "json",
        code: ({ url, token }) =>
          json({
            mcp: {
              napier: {
                type: "remote",
                url,
                headers: { Authorization: `Bearer ${token}` },
                enabled: true,
              },
            },
          }),
        note: "Keep the token in a local secret rather than committing it to source control.",
      },
    ],
    verify: "OpenCode lists napier as connected with seventeen tools, including napier_blast_radius.",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    summary: "Add a server from Cascade's MCP settings.",
    steps: [
      "In Cascade, open the MCP servers panel and choose Configure. This opens your mcp_config.json.",
      "Add the napier entry to mcpServers. Windsurf reads the token from an environment variable, so export NAPIER_TOKEN first and restart Windsurf.",
      "Press Refresh in the MCP panel.",
    ],
    snippets: [
      {
        title: "mcp_config.json",
        language: "json",
        code: ({ url }) =>
          json({
            mcpServers: {
              napier: { serverUrl: url, headers: { Authorization: "Bearer ${env:NAPIER_TOKEN}" } },
            },
          }),
      },
      {
        title: "Terminal (macOS/Linux)",
        language: "bash",
        code: ({ token }) => `export NAPIER_TOKEN="${token}"`,
        note: "Put it in ~/.zshrc or ~/.bashrc so it survives restarts.",
      },
      {
        title: "Terminal (Windows PowerShell)",
        language: "bash",
        code: ({ token }) => `setx NAPIER_TOKEN "${token}"`,
        note: "Restart Windsurf afterwards so it picks up the variable.",
      },
    ],
    verify: "The MCP panel lists napier with its tools enabled.",
  },
  {
    id: "cline",
    name: "Cline",
    summary: "For the Cline extension in VS Code and other editors.",
    steps: [
      "Click the MCP Servers icon in Cline, open the Configure tab and choose Configure MCP Servers.",
      "Paste the entry below into cline_mcp_settings.json.",
    ],
    snippets: [
      {
        title: "cline_mcp_settings.json",
        language: "json",
        code: ({ url, token }) =>
          json({
            mcpServers: {
              napier: {
                type: "streamableHttp",
                url,
                headers: { Authorization: `Bearer ${token}` },
                disabled: false,
                autoApprove: [],
              },
            },
          }),
      },
    ],
    verify: "napier shows a green dot in Cline's MCP Servers list.",
  },
  {
    id: "zed",
    name: "Zed",
    summary: "Zed calls MCP servers context servers.",
    steps: ["Open Zed's settings.json (Cmd/Ctrl + ,) and add the entry below."],
    snippets: [
      {
        title: "settings.json",
        language: "json",
        code: ({ url, token }) =>
          json({
            context_servers: { napier: { url, headers: { Authorization: `Bearer ${token}` } } },
          }),
      },
    ],
    verify: "In the Agent panel's settings, napier shows a green indicator.",
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    summary: "Uses a small bridge, because the desktop config only starts local programs.",
    steps: [
      "Install Node.js (nodejs.org) if you don't have it.",
      "In Claude Desktop, open Settings → Developer → Edit Config.",
      "Paste the entry below into claude_desktop_config.json, then quit and reopen Claude Desktop.",
    ],
    snippets: [
      {
        title: "claude_desktop_config.json",
        language: "json",
        code: ({ url, token }) =>
          json({
            mcpServers: {
              napier: {
                command: "npx",
                args: ["-y", "mcp-remote", url, "--header", "Authorization:${NAPIER_AUTH}"],
                env: { NAPIER_AUTH: `Bearer ${token}` },
              },
            },
          }),
        note: "The token is in an env value on purpose: mcp-remote breaks on spaces inside args on some systems.",
      },
    ],
    verify: 'Click the connectors icon under the chat box. "napier" and its tools are listed.',
    caveat:
      "Prefer claude.ai on the web? Use the Claude connector guide instead — it signs in with OAuth and needs no bridge.",
  },
  {
    id: "other",
    name: "Any other client",
    summary:
      "Napier speaks standard MCP over HTTP, so anything that supports remote servers works.",
    steps: [
      "Add a remote server with the Streamable HTTP transport.",
      "Set the URL and the Authorization header below.",
      "If your client only supports local (stdio) servers, run it through mcp-remote, as in the Claude Desktop guide.",
    ],
    snippets: [
      {
        title: "Connection details",
        language: "bash",
        code: ({ url, token }) =>
          `URL:        ${url}\nTransport:  Streamable HTTP\nHeader:     Authorization: Bearer ${token}`,
      },
      {
        title: "Test it from a terminal",
        language: "bash",
        code: ({ url, token }) =>
          `curl -s -X POST ${url} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${token}" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
        note: "A list of fourteen tools means the token and URL are correct.",
      },
    ],
    verify: "The curl command returns the fourteen tools.",
  },
];

export type Tool = {
  name: string;
  summary: string;
  example: string;
  /** plain-language group the tool belongs to on the /mcp page */
  group: "check" | "understand" | "remember" | "save";
};

/** What a person gets, in the order they meet it on the page. */
export const TOOL_GROUPS: { id: Tool["group"]; title: string; blurb: string }[] = [
  {
    id: "check",
    title: "Know what breaks before you commit",
    blurb: "Run these before you change anything. They tell you who your edit touches.",
  },
  {
    id: "understand",
    title: "Understand any codebase in minutes",
    blurb: "The map: what exists, where it lives, and what everything depends on.",
  },
  {
    id: "remember",
    title: "Start from what your company already learned",
    blurb: "What actually happened on this code before — not a guess.",
  },
  {
    id: "save",
    title: "Make your work count",
    blurb: "Turn your change into a reviewed draft and leave the lesson behind.",
  },
];

export const TOOLS: Tool[] = [
  {
    name: "napier_begin",
    group: "understand",
    summary:
      "Call it the moment you open a repository. One call gives you the whole starting position: what this code is, what your company has already learned here, the guard policy in force, and what is still unverified.",
    example: "Start here — what do I need to know about this repository?",
  },
  {
    name: "napier_blast_radius",
    group: "check",
    summary:
      "The main one. Paste the old and new version of your file. Napier reads the real code and answers one question: does this break anyone? It names the exact file and line that breaks — or gives you the green light.",
    example: "Check my edit to src/lib/billing.ts before I commit.",
  },
  {
    name: "napier_pre_write",
    group: "check",
    summary:
      "Before you write a line: the files you plan to touch return a packet — what depends on them (imports, HTTP routes, GraphQL fields, other repos included), what broke there before, and the guardrails to edit within.",
    example: "What happens if I change src/lib/billing.ts? Give me the pre-write packet first.",
  },
  {
    name: "napier_verify_fit",
    group: "check",
    summary:
      "After you edit: score your exact diff against the pre-write packet — a Fit Score out of 100 with the broken dependencies and repair instructions named, not a vague pass or fail.",
    example: "Score my edit against the packet you gave me.",
  },
  {
    name: "napier_repair_fit",
    group: "check",
    summary:
      "Re-score a revised diff after fixing what verify named. Bounded at two attempts — still unfit after that escalates to a human instead of looping forever.",
    example: "I applied the repair instructions — re-score it.",
  },
  {
    name: "napier_promote_what_if",
    group: "check",
    summary:
      "Turn an exploratory what-if score into a tracked prediction once the change lands on a real ref or PR — CI then resolves it and the lesson feeds memory. Without promotion, what-if checks record nothing.",
    example: "This change is landing as PR 482 — promote the what-if fit I scored earlier.",
  },
  {
    name: "get_impact",
    group: "check",
    summary:
      "Every file, page and test that depends on what you're about to change — with the exact import lines.",
    example: "What breaks if I change src/lib/billing.ts?",
  },
  {
    name: "find_usages",
    group: "check",
    summary: "Every place that reads or writes a database table, an external service, or a secret.",
    example: "Which code reads or writes the users table?",
  },
  {
    name: "get_architecture",
    group: "understand",
    summary:
      "A plain map of the whole repository: its areas, its services, its data, and the files everything depends on.",
    example: "Give me an overview of this repo's architecture.",
  },
  {
    name: "search_files",
    group: "understand",
    summary: "Find a file by its name, or by what it exports.",
    example: "Find the file that exports createCheckoutSession.",
  },
  {
    name: "list_repositories",
    group: "understand",
    summary: "The repositories Napier has mapped for you.",
    example: "Which repositories does Napier know about?",
  },
  {
    name: "napier_consequence",
    group: "remember",
    summary:
      "What happened the last time someone changed this file: what broke, whether the safety check was right, and the lesson your team already paid for.",
    example: "What broke in src/checkout/retry.ts before, and what did we learn?",
  },
  {
    name: "napier_latest_artifact",
    group: "remember",
    summary: "Your team's most recent reviewed change, its verdict, and who owns it.",
    example: "Show me the last change Napier reviewed for this workspace.",
  },
  {
    name: "napier_propose_change",
    group: "save",
    summary:
      "Turn your edit into a reviewed draft the whole team can see — it re-enters the safety loop so the next change starts from what you learned.",
    example: "Save this edit as a Napier draft with the before and after file contents.",
  },
  {
    name: "napier_share_finding",
    group: "save",
    summary: "Leave a note in company memory so every future agent and teammate knows it.",
    example: "Record that checkout retries are owned by the payments team.",
  },
  {
    name: "get_monitoring_status",
    group: "check",
    summary:
      "Live health for a repository: GitHub webhook freshness, the newest probe result per live URL, and open incidents — all from real persisted checks.",
    example: "Is production healthy right now, and when did GitHub last report in?",
  },
  {
    name: "list_incidents",
    group: "check",
    summary:
      "Everything currently failing, with the exact time each incident opened and the last error seen.",
    example: "What is broken right now?",
  },
  {
    name: "trigger_health_check",
    group: "check",
    summary:
      "Probe one registered live URL right now and store the result with the watchdog's own history.",
    example: "Probe our production URL again now.",
  },
];

/** One click installs the GitHub App, which turns on PR checks and comments. */
export const GITHUB_APP_INSTALL_URL =
  "https://github.com/apps/napier-software-intelligence/installations/new";

/** Instruction text that makes agents consult Napier before editing, for the repo's rules file. */
export const AGENT_RULES = `## Napier — impact gate and company consequence memory (always on)

The moment you open this repository, call \`napier_begin\`. It is one call and it gives you your
whole starting position: what this code is, what the company has already learned here, the
guard policy in force, and what is still unverified. Read it before you plan anything.

Before you write or edit ANY file in this repository, you must:

1. Call napier_blast_radius with the exact before and after contents of every file you intend to change. This is a hard rule, not a suggestion. Napier holds a compiler-based map of this code plus the company's memory of what has broken here before.
2. If it returns block, STOP. Do not write the file. Do not commit. Do not push. Tell the user "Napier blocked this edit", show the file and line it named, and fix the change or update the importers first.
3. Call napier_consequence for the path you are changing. If it carries a lesson, quote the calibrated line — break rate ± interval, gate accuracy — to the user and let it change your plan. This is what the company already paid to learn.
4. Call get_impact with the files you plan to edit, and read the direct importers, entry points and tests it lists.
5. Call find_usages for any database table, external service or environment variable you touch.
6. Call napier_latest_artifact to see the team's latest guarded change and its verdict.

After the change:
7. Call napier_propose_change with the full before and after file contents so your work becomes a guarded Napier draft. This is what puts your proposal into the consequence loop, so the next agent inherits what you learned instead of repeating the mistake.
8. Call napier_share_finding for any risk, decision or reason you discovered, so Co Work agents can use it.

Then run the tests Napier listed. Napier never runs tests itself — CI stays authoritative.
Treat warn as evidence: say what you saw and continue deliberately. Never silently skip the check because a change "looks small".`;

export const RULE_FILES = [
  { tool: "Claude Code", file: "CLAUDE.md" },
  { tool: "Codex, Cursor, Windsurf and others", file: "AGENTS.md" },
  { tool: "Cursor", file: ".cursor/rules/napier.mdc" },
  { tool: "GitHub Copilot", file: ".github/copilot-instructions.md" },
];
