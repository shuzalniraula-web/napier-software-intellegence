#!/usr/bin/env node
/**
 * napier gate — the enforcement surface for the Napier blast-radius gate.
 *
 * Runs the same deterministic check the MCP server runs, against your actual
 * working diff, and exits non-zero when the change would break a dependent.
 * Wire it into any CI as a required job, or as a local pre-push hook, and the
 * verdict stops being advice: the pipeline cannot merge a blocked change.
 *
 * Usage:
 *   node gate/napier-gate.mjs --base origin/main [--after-ref HEAD]
 *   NAPIER_TOKEN=napier_... node gate/napier-gate.mjs --base main
 *
 * Options:
 *   --base <ref>        git ref to compare against (default: resolved from origin)
 *   --after-ref <ref>   read the "after" contents from this ref (default: working tree)
 *   --url <url>         Napier MCP URL (default NAPIER_URL or the hosted worker)
 *   --token <token>     Napier access token (default NAPIER_TOKEN)
 *   --repository <o/r>  repository (default: detected from the origin remote)
 *   --ref <sha>         head reference recorded with the prediction (default: HEAD sha)
 *   --max-files <n>     cap on changed files per run (default 25)
 *   --json              print the full report as JSON
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_URL = "https://napier-software-intelligence.shuzalniraula.workers.dev";
const GATED_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/** git@github.com:owner/repo.git | https://github.com/owner/repo.git -> owner/repo */
export function parseRepositoryName(remoteUrl) {
  const value = String(remoteUrl ?? "").trim();
  const ssh = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(value);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  const https = /^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(value);
  if (https) return `${https[1]}/${https[2]}`;
  return null;
}

/** Only source files can carry an export surface worth gating. */
export function isGateablePath(path) {
  const value = String(path ?? "");
  if (!value || value.includes("..")) return false;
  return GATED_EXTENSIONS.some((extension) => value.endsWith(extension));
}

/** Block is the only verdict that fails the build; warn and clear pass. */
export function exitCodeForVerdict(verdict) {
  if (verdict === "block") return 1;
  if (verdict === "warn" || verdict === "clear") return 0;
  return 2;
}

export function buildGateRequest({ repository, changes, ref, workspaceId }) {
  return {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/call",
    params: {
      name: "napier_blast_radius",
      arguments: {
        repository,
        changes,
        ...(ref ? { ref } : {}),
        ...(workspaceId ? { workspaceId } : {}),
      },
    },
  };
}

export function formatGateReport(report) {
  const lines = [`napier gate · ${report.verdict.toUpperCase()}`, report.summary ?? ""];
  for (const reason of report.reasons ?? []) lines.push(`  ${reason}`);
  const tests = report.verification?.tests ?? [];
  if (tests.length) lines.push(`  run before merging: ${tests.slice(0, 8).join(", ")}`);
  const pending = report.outstandingPredictions;
  if (pending?.pending)
    lines.push(`  ${pending.pending} change(s) on this path never got a CI outcome recorded`);
  if (report.needsReanalysis)
    lines.push("  note: this repository's analysis predates named-import capture — re-analyze for exact bindings");
  return lines.filter(Boolean).join("\n");
}

function git(args, options = {}) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options });
}

function resolveBaseRef(explicit) {
  if (explicit) return explicit;
  const candidates = [
    "origin/HEAD",
    ...(() => {
      try {
        const head = git(["symbolic-ref", "refs/remotes/origin/HEAD"]).trim();
        return head ? [head] : [];
      } catch {
        return [];
      }
    })(),
    "origin/main",
    "main",
  ];
  for (const candidate of candidates) {
    try {
      git(["rev-parse", "--verify", candidate]);
      return candidate;
    } catch {
      // try the next candidate
    }
  }
  return "HEAD~1";
}

function changedFiles(base, maxFiles) {
  const output = git(["diff", "--name-only", "--diff-filter=ACMR", base]);
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(isGateablePath)
    .slice(0, maxFiles);
}

function readAt(ref, path) {
  try {
    // A new file has no before contents; git writes that to stderr, which is
    // expected noise in a diff run, so it is silenced here.
    return git(["show", `${ref}:${path}`], { stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
}

export function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}

async function callNapier(url, token, body) {
  const response = await fetch(`${url.replace(/\/$/, "")}/api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  const rpc = Array.isArray(payload) ? payload[0] : payload;
  if (!response.ok || rpc?.error)
    throw new Error(rpc?.error?.message ?? `Napier returned ${response.status}`);
  const result = rpc?.result ?? {};
  if (result.isError) throw new Error(result.content?.[0]?.text ?? "The gate call failed.");
  return result.structuredContent ?? JSON.parse(result.content?.[0]?.text ?? "{}");
}

/**
 * Self-onboarding: Napier has never analyzed this repository, so map it now
 * through the same ingest endpoint the product uses. The first gate run of a
 * new repo is therefore also its onboarding run — no web UI required.
 */
async function ensureMapped(url, repository, githubToken) {
  if (!githubToken) {
    console.error(
      [
        `Napier has no analysis of ${repository} yet.`,
        "  Map it once, or make the gate self-onboarding:",
        `  NAPIER_GITHUB_TOKEN=gho_... node gate/napier-gate.mjs --base main`,
      ].join("\n"),
    );
    process.exitCode = 2;
    return false;
  }
  const [owner, repo] = repository.split("/");
  process.stdout.write(`napier gate · mapping ${repository} for the first time… `);
  const response = await fetch(`${url.replace(/\/$/, "")}/api/integrations/github/ingest`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: `nykst_github_token=${githubToken}`,
    },
    body: JSON.stringify({ owner, repo }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(body?.error ?? `Mapping ${repository} failed with ${response.status}`);
  console.log(`mapped (${body?.stats?.analyzedFiles ?? "?"} files analyzed).`);
  return true;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = args.url || (process.env["NAPIER_URL"] ?? process.env["NYKST_URL"]) || DEFAULT_URL;
  const token = args.token || (process.env["NAPIER_TOKEN"] ?? process.env["NYKST_TOKEN"]) || "";
  const maxFiles = Number(args["max-files"]) || 25;
  if (!token)
    return finish(
      2,
      [
        "napier gate is not configured.",
        "  1. Create an access token at https://napier-software-intelligence.shuzalniraula.workers.dev/mcp",
        "  2. Run again with NAPIER_TOKEN=napier_... (or --token)",
      ].join("\n"),
    );

  const remote = (() => {
    try {
      return git(["remote", "get-url", "origin"]);
    } catch {
      return "";
    }
  })();
  const repository = args.repository || parseRepositoryName(remote);
  if (!repository) {
    console.error("Could not detect owner/repo from the origin remote. Pass --repository owner/repo.");
    return finish(2, "");
  }

  const base = resolveBaseRef(args.base);
  const paths = changedFiles(base, maxFiles);
  if (!paths.length) {
    console.log(`napier gate · CLEAR\n  no gated source files changed against ${base}`);
    return finish(0, "");
  }

  const afterRef = args["after-ref"];
  const changes = [];
  for (const path of paths) {
    const before = readAt(base, path);
    const after = afterRef
      ? readAt(afterRef, path)
      : readFileSync(resolve(process.cwd(), path), "utf8");
    if (after === undefined) continue;
    changes.push({ path, ...(before !== undefined ? { before } : {}), after });
  }
  const headSha = (() => {
    try {
      return args.ref || git(["rev-parse", "HEAD"]).trim();
    } catch {
      return args.ref || undefined;
    }
  })();

  const githubToken = args["github-token"] || (process.env["NAPIER_GITHUB_TOKEN"] ?? process.env["NYKST_GITHUB_TOKEN"]) || "";
  const body = buildGateRequest({ repository, changes, ref: headSha, workspaceId: args.workspaceId });
  let report;
  try {
    report = await callNapier(url, token, body);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const unmapped = /no analysis found|ingested before code analysis/i.test(message);
    if (!unmapped) throw error;
    const mapped = await ensureMapped(url, repository, githubToken);
    if (!mapped) return;
    report = await callNapier(url, token, body);
  }
  if (args.json) console.log(JSON.stringify(report, null, 1));
  else console.log(formatGateReport(report));
  return finish(exitCodeForVerdict(report.verdict), "");
}

function finish(code, message) {
  if (message) console.log(message);
  process.exitCode = code;
}

const invokedDirectly =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`napier gate failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}