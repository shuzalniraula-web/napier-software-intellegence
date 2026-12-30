/**
 * Napier for VS Code / Cursor — a deliberately THIN client.
 *
 * Every graph extraction, blast-radius, memory and scoring decision happens
 * server-side behind /api/self/change-intelligence. This extension only:
 *   1. finds the active file (and its repo from git config/settings),
 *   2. sends the exact before/after contents it already has on screen/disk,
 *   3. renders the packet/fit the server returns.
 * No dependency graph is built here and no score is computed here.
 */
import * as vscode from "vscode";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// ---- API response shapes (display only; the server owns these semantics) ----

type Packet = {
  packetId: string;
  repository: string;
  targets: string[];
  blast: {
    structuralLevel: string;
    dependentCount: number;
    dependents: Array<{ path: string; repository?: string; via?: string }>;
    dependencies: Array<{ path: string; repository?: string; via?: string }>;
  };
  memory: {
    headline: string;
    hits: Array<{ path: string | null; kind: string; title: string; headline: string }>;
  };
  invariants: string[];
  guardrails: { allowedPaths: string[]; maxAttempts: number };
};

type Fit = {
  fitId: string;
  overall: number;
  partial: boolean;
  status: string;
  attempt: number;
  maxAttempts: number;
  verdict: string | null;
  scores: {
    dependencyFit: number | null;
    memoryAlignment: number;
    invariantCompliance: number;
    blastRadiusContainment: number;
  };
  breaks: Array<{ path: string; importing: string; exports: string[] }>;
  unexpectedPaths: string[];
  repairInstructions: string[];
};

type Change = { path: string; before?: string; after?: string };

class NapierClient {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  private baseUrl(): string {
    const configured = vscode.workspace
      .getConfiguration("napier")
      .get<string>("apiBaseUrl", "")
      .trim();
    return (configured || "https://napier-software-intelligence.shuzalniraula.workers.dev").replace(/\/$/, "");
  }

  private async token(): Promise<string> {
    return (
      (await this.secrets.get("napier.mcpToken")) ||
      process.env["NAPIER_TOKEN"] ||
      process.env["NYKST_TOKEN"] ||
      ""
    );
  }

  private async request<T>(method: string, pathAndQuery: string, body?: unknown): Promise<T> {
    const token = await this.token();
    const res = await fetch(`${this.baseUrl()}${pathAndQuery}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok) throw new Error(data?.error ?? `Napier request failed (HTTP ${res.status}).`);
    if (!data) throw new Error("Napier returned an empty response.");
    return data;
  }

  preWrite(repository: string, paths: string[]): Promise<{ packet: Packet }> {
    const params = new URLSearchParams();
    params.set("repository", repository);
    for (const p of paths) params.append("path", p);
    return this.request("GET", `/api/self/change-intelligence?${params.toString()}`);
  }

  verify(repository: string, packet: Packet, changes: Change[]): Promise<{ fit: Fit }> {
    // No ref/prNumber is sent here: a what-if check records nothing in the
    // consequence ledger. Promotion is a separate, explicit command.
    return this.request("POST", "/api/self/change-intelligence", {
      action: "verify",
      repository,
      packet,
      changes,
    });
  }

  promote(repository: string, fitId: string, landing: { ref?: string; prNumber?: number }): Promise<{ promoted: boolean }> {
    return this.request("POST", "/api/self/change-intelligence", {
      action: "promote",
      repository,
      fitId,
      ...landing,
    });
  }
}

// ---- workspace helpers (metadata only; no graph logic) ----

async function gitOutput(folder: vscode.WorkspaceFolder, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd: folder.uri.fsPath, encoding: "utf8" });
  return stdout;
}

async function detectRepository(folder: vscode.WorkspaceFolder): Promise<string> {
  const configured = vscode.workspace
    .getConfiguration("napier")
    .get<string>("repository", "")
    .trim();
  if (configured) return configured;
  try {
    const remote = (await gitOutput(folder, ["remote", "get-url", "origin"])).trim();
    const m = /github\.com[:/]([^/]+)\/([^/\s]+?)(?:\.git)?$/.exec(remote);
    if (m) return `${m[1]}/${m[2]}`;
  } catch {
    // fall through to the settings prompt below
  }
  throw new Error(
    "Could not infer the repository from the git remote. Set \"napier.repository\" to owner/name in settings.",
  );
}

function activeRelativePath(): { folder: vscode.WorkspaceFolder; rel: string } | null {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return null;
  const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
  if (!folder) return null;
  return { folder, rel: vscode.workspace.asRelativePath(editor.document.uri, false).split("\\").join("/") };
}

// ---- rendering (display only) ----

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function fileList(title: string, items: Array<{ path: string; repository?: string; via?: string }>): string {
  if (!items.length) return "";
  const rows = items
    .slice(0, 12)
    .map(
      (i) =>
        `<li><code>${esc(i.path)}</code>${i.repository ? ` <span class="muted">· ${esc(i.repository)}</span>` : ""}${i.via ? ` <span class="muted">· ${esc(i.via)}</span>` : ""}</li>`,
    )
    .join("");
  return `<h3>${esc(title)}</h3><ul>${rows}</ul>`;
}

function packetHtml(packet: Packet): string {
  const hits = packet.memory.hits
    .slice(0, 5)
    .map((h) => `<li><b>${esc(h.kind)}</b> — ${esc(h.title)}<br><span class="muted">${esc(h.headline)}</span></li>`)
    .join("");
  const invariants = packet.invariants
    .slice(0, 5)
    .map((i) => `<li>${esc(i)}</li>`)
    .join("");
  return `
    <h2>Pre-Write Brief</h2>
    <p class="muted">${esc(packet.packetId)} · blast <b>${esc(packet.blast.structuralLevel)}</b> · ${packet.blast.dependentCount} dependent(s)</p>
    <h3>Targets</h3><ul>${packet.targets.map((t) => `<li><code>${esc(t)}</code></li>`).join("")}</ul>
    ${fileList("Depends on this (dependents)", packet.blast.dependents)}
    ${fileList("This depends on", packet.blast.dependencies)}
    <h3>Failure memory</h3>
    <p>${esc(packet.memory.headline)}</p>
    ${hits ? `<ul>${hits}</ul>` : ""}
    ${invariants ? `<h3>Invariants to preserve</h3><ul>${invariants}</ul>` : ""}
    <p class="muted">Guardrail: ${packet.guardrails.allowedPaths.length} allowed path(s) · repair budget ${packet.guardrails.maxAttempts} attempt(s)</p>`;
}

function fitHtml(fit: Fit, note: string): string {
  const breaks = fit.breaks
    .slice(0, 8)
    .map(
      (b) =>
        `<li>Breaks <code>${esc(b.path)}</code>${b.exports.length ? ` (uses ${esc(b.exports.join(", "))})` : ""}</li>`,
    )
    .join("");
  const instructions = fit.repairInstructions
    .slice(0, 8)
    .map((r) => `<li>${esc(r)}</li>`)
    .join("");
  return `
    <h2>Fit Score <span class="score">${fit.overall}</span><span class="muted">/100 · ${esc(fit.status)} · attempt ${fit.attempt}/${fit.maxAttempts}</span></h2>
    <p class="muted">${esc(note)}</p>
    <ul class="scores">
      <li>Dependency fit: <b>${fit.scores.dependencyFit ?? "unmeasured"}</b></li>
      <li>Memory alignment: <b>${fit.scores.memoryAlignment}</b></li>
      <li>Invariants: <b>${fit.scores.invariantCompliance}</b></li>
      <li>Blast containment: <b>${fit.scores.blastRadiusContainment}</b></li>
    </ul>
    ${fit.partial ? `<p class="warn">Partial score: no before/after contents were scored, so dependency fit is unmeasured — this is not a pass.</p>` : ""}
    ${breaks ? `<h3>Broken dependencies</h3><ul>${breaks}</ul>` : ""}
    ${instructions ? `<h3>Repair instructions</h3><ol>${instructions}</ol>` : ""}
    <p class="muted">${esc(fit.fitId)}</p>`;
}

let panel: vscode.WebviewPanel | undefined;
function showPanel(title: string, bodyHtml: string): void {
  if (!panel) {
    panel = vscode.window.createWebviewPanel("napierLoop", title, vscode.ViewColumn.Beside, {
      enableScripts: false,
    });
    panel.onDidDispose(() => {
      panel = undefined;
    });
  }
  panel.title = title;
  panel.webview.html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
  body { font-family: var(--vscode-font-family); padding: 16px 20px; line-height: 1.55; }
  h2 { font-size: 1.15em; } h3 { font-size: 1em; margin-top: 1.2em; }
  code { font-family: var(--vscode-editor-font-family); font-size: 0.92em; }
  .muted { color: var(--vscode-descriptionForeground); font-size: 0.9em; }
  .warn { color: var(--vscode-editorWarning-foreground); }
  .score { font-size: 1.6em; font-weight: 700; }
  .scores { list-style: none; padding-left: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 2px 16px; }
</style></head><body>${bodyHtml}</body></html>`;
}

// ---- commands ----

export function activate(context: vscode.ExtensionContext): void {
  const client = new NapierClient(context.secrets);
  let lastPacket: Packet | undefined;
  let lastFit: Fit | undefined;

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 90);
  status.text = "$(shield) Napier: Pre-Write";
  status.command = "napier.preWriteBrief";
  status.tooltip = "Show the Napier pre-write brief for the active file";
  status.show();
  context.subscriptions.push(status);

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (cause) {
      void vscode.window.showErrorMessage(
        `Napier: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("napier.setToken", async () => {
      const token = await vscode.window.showInputBox({
        prompt: "Paste your Napier access token (create one at /mcp)",
        password: true,
        ignoreFocusOut: true,
      });
      if (token) {
        await context.secrets.store("napier.mcpToken", token.trim());
        void vscode.window.showInformationMessage("Napier token saved.");
      }
    }),

    vscode.commands.registerCommand("napier.preWriteBrief", () =>
      run(async () => {
        const active = activeRelativePath();
        if (!active) throw new Error("Open a file first.");
        const repository = await detectRepository(active.folder);
        const { packet } = await client.preWrite(repository, [active.rel]);
        lastPacket = packet;
        showPanel("Napier Pre-Write Brief", packetHtml(packet));
      }),
    ),

    // What-if: scores the editor buffer against the on-disk/HEAD contents.
    // No ref is sent, so nothing is recorded in the consequence ledger.
    vscode.commands.registerCommand("napier.whatIfCheck", () =>
      run(async () => {
        const editor = vscode.window.activeTextEditor;
        const active = activeRelativePath();
        if (!editor || !active) throw new Error("Open a file first.");
        const repository = await detectRepository(active.folder);
        const { packet } = await client.preWrite(repository, [active.rel]);
        lastPacket = packet;
        let before: string | undefined;
        try {
          before = await gitOutput(active.folder, ["show", `HEAD:${active.rel}`]);
        } catch {
          before = undefined; // new/untracked file
        }
        const after = editor.document.getText();
        if (before !== undefined && before === after)
          throw new Error("No changes to score yet — edit the file (unsaved is fine), then run What-If again.");
        const { fit } = await client.verify(repository, packet, [
          { path: active.rel, ...(before !== undefined ? { before } : {}), after },
        ]);
        lastFit = fit;
        showPanel(
          "Napier What-If Check",
          fitHtml(fit, "What-if check: nothing was recorded. Promote this fit with “Napier: Promote What-If Fit” once the change lands on a real ref/PR."),
        );
      }),
    ),

    // Fit for the whole current diff (git diff against HEAD).
    vscode.commands.registerCommand("napier.fitScore", () =>
      run(async () => {
        const active = activeRelativePath();
        const folder = active?.folder ?? vscode.workspace.workspaceFolders?.[0];
        if (!folder) throw new Error("Open a workspace folder first.");
        const repository = await detectRepository(folder);
        const changed = (await gitOutput(folder, ["diff", "--name-only", "HEAD"]))
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 20);
        if (!changed.length) throw new Error("No changes against HEAD to score.");
        const { packet } = await client.preWrite(repository, changed);
        lastPacket = packet;
        const changes: Change[] = [];
        for (const rel of changed) {
          let before: string | undefined;
          try {
            before = await gitOutput(folder, ["show", `HEAD:${rel}`]);
          } catch {
            before = undefined;
          }
          let after: string | undefined;
          try {
            const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, rel));
            after = Buffer.from(bytes).toString("utf8");
          } catch {
            after = undefined; // deleted file
          }
          changes.push({ path: rel, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) });
        }
        const { fit } = await client.verify(repository, packet, changes);
        lastFit = fit;
        showPanel(
          "Napier Fit Score",
          fitHtml(fit, "Fit for the current diff against HEAD. Nothing was recorded yet — promote after landing if you want CI to resolve it."),
        );
      }),
    ),

    vscode.commands.registerCommand("napier.promoteWhatIf", () =>
      run(async () => {
        if (!lastFit || !lastPacket) throw new Error("Score a diff first (What-If Check or Fit Score), then promote it.");
        const landing = await vscode.window.showInputBox({
          prompt: "Landing ref (commit sha) or PR number",
          ignoreFocusOut: true,
          validateInput: (v) => (v.trim() ? undefined : "Enter a commit sha or PR number."),
        });
        if (!landing) return;
        const trimmed = landing.trim();
        const result = await client.promote(lastPacket.repository, lastFit.fitId, {
          ...( /^\d+$/.test(trimmed) ? { prNumber: Number(trimmed) } : { ref: trimmed }),
        });
        void vscode.window.showInformationMessage(
          result.promoted
            ? `Napier: what-if promoted — CI on ${trimmed} will resolve this prediction.`
            : "Napier: promotion returned without recording.",
        );
      }),
    ),
  );
}

export function deactivate(): void {
  panel?.dispose();
}
