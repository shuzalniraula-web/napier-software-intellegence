//! Native Napier issue-engine server.
//!
//! The same classify pipeline as the wasm worker, plus what a Worker
//! cannot do: tree-sitter source scanning (feature `tree-sitter`) and
//! real sandbox gate execution in a disposable git worktree (feature
//! `sandbox`). Deployed on Fly.io; the browser reaches gates only through
//! the main Napier worker, which holds the shared secret.
//!
//! Security posture: `/gates/run` fails closed — without
//! `SANDBOX_SHARED_SECRET` configured on this server it returns 503, and
//! without a matching `x-napier-sandbox-key` header it returns 401. Clone
//! URLs are restricted to `https://github.com/…` without embedded
//! credentials; the optional `GITHUB_TOKEN` is injected server-side only.

pub mod agent;
pub mod claude_bridge;
pub mod codex_bridge;
pub mod cursor_bridge;

use axum::extract::{DefaultBodyLimit, Path as AxumPath, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use napier_core::{ClassifyRequest, VerificationProof};
use napier_orchestrator::sandbox::{self, GateCommand};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tower_http::cors::CorsLayer;

#[derive(Debug, Clone)]
pub struct GatesConfig {
    pub shared_secret: Option<String>,
    pub github_token: Option<String>,
    /// Operator keys: fallback only, used when the user has not connected
    /// their own credential for that agent. A user's own connected
    /// credential (forwarded per-run by the main worker) always wins.
    pub anthropic_api_key: Option<String>,
    pub openai_api_key: Option<String>,
    pub cursor_api_key: Option<String>,
    pub gemini_api_key: Option<String>,
}

impl GatesConfig {
    pub fn from_env() -> Self {
        let secret = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        Self {
            shared_secret: secret("SANDBOX_SHARED_SECRET"),
            github_token: secret("GITHUB_TOKEN"),
            anthropic_api_key: secret("ANTHROPIC_API_KEY"),
            openai_api_key: secret("OPENAI_API_KEY"),
            cursor_api_key: secret("CURSOR_API_KEY"),
            gemini_api_key: secret("GEMINI_API_KEY"),
        }
    }
}

/// Shared router state: config plus the in-memory agent job store.
#[derive(Clone)]
pub struct ServerState {
    pub cfg: GatesConfig,
    pub jobs: agent::AgentJobs,
    pub claude_sessions: claude_bridge::ClaudeSessions,
    pub codex_sessions: codex_bridge::CodexSessions,
    pub cursor_sessions: cursor_bridge::CursorSessions,
}

/// Fail-closed authorization for the gates endpoint.
pub fn check_sandbox_key(
    configured: Option<&str>,
    provided: Option<&str>,
) -> Result<(), (StatusCode, &'static str)> {
    let Some(expected) = configured.filter(|v| !v.is_empty()) else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "sandbox disabled: SANDBOX_SHARED_SECRET is not configured on this server",
        ));
    };
    match provided {
        Some(key) if key == expected => Ok(()),
        _ => Err((StatusCode::UNAUTHORIZED, "invalid or missing sandbox key")),
    }
}

/// PTY command for an agent CLI binary. On Windows, npm-installed CLIs
/// (claude, cursor-agent, ...) are `.cmd` shims CreateProcess/ConPTY
/// cannot launch directly, so they run through `cmd /C` — the same
/// resolution the sandbox gate spawner uses. Identity on Linux.
pub(crate) fn pty_command(program: &str) -> portable_pty::CommandBuilder {
    if sandbox::program_needs_cmd_shim(program, &sandbox::path_dirs_from_env()) {
        let mut cmd = portable_pty::CommandBuilder::new("cmd");
        cmd.arg("/C");
        cmd.arg(program);
        cmd
    } else {
        portable_pty::CommandBuilder::new(program)
    }
}

/// Where a bridge's hook scripts live. Resolution order: explicit
/// NAPIER_CLAUDE_HOOKS_DIR / NAPIER_CURSOR_HOOKS_DIR, the production
/// image path (/usr/local/lib/...), then the repo layout relative to
/// this binary (native Windows/macOS runs from a checkout). Returned
/// with forward slashes so hook commands work in JSON on all platforms.
pub(crate) fn hooks_dir_for(kind: &str) -> String {
    let env_name = format!("NAPIER_{}_HOOKS_DIR", kind.to_uppercase());
    if let Ok(value) = std::env::var(&env_name) {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return trimmed.replace('\\', "/");
        }
    }
    let default = format!("/usr/local/lib/napier-{kind}-hooks");
    if Path::new(&default).exists() {
        return default;
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors() {
            let candidate = ancestor.join("server").join(format!("{kind}-hooks"));
            if candidate.exists() {
                return candidate.to_string_lossy().replace('\\', "/");
            }
        }
    }
    for candidate in [
        format!("napier-worker/server/{kind}-hooks"),
        format!("server/{kind}-hooks"),
    ] {
        if Path::new(&candidate).exists() {
            return candidate;
        }
    }
    default
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GateCommandInput {
    pub label: String,
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatesRunRequest {
    pub repository: String,
    /// Public https://github.com/owner/repo URL (no embedded credentials).
    pub clone_url: String,
    /// Per-request clone credential minted by the main worker for the
    /// repo's workspace (OAuth or App installation token). Never
    /// serialized into responses or logs.
    #[serde(default, skip_serializing)]
    pub clone_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue_id: Option<String>,
    pub patch_diff: String,
    #[serde(default)]
    pub gate_commands: Vec<GateCommandInput>,
    #[serde(default)]
    pub setup_commands: Vec<GateCommandInput>,
    /// Post-patch graph classification: when supplied, the blast-clear and
    /// zero-new-drift gates are computed from this actual engine run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub classify_after: Option<ClassifyRequest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GateResultOut {
    pub label: String,
    pub passed: bool,
    pub output_tail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatesRunResponse {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue_id: Option<String>,
    pub applied_patch: bool,
    pub proof: VerificationProof,
    pub gates: Vec<GateResultOut>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blast_clear: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drift_clear: Option<bool>,
}

/// Fold a post-patch classification into the proof: blast-clear and
/// zero-new-drift can only turn true when the re-classification is empty.
pub fn proof_with_classify(
    mut proof: VerificationProof,
    blast_empty: Option<bool>,
    drift_empty: Option<bool>,
) -> VerificationProof {
    if let Some(empty) = blast_empty {
        proof.downstream_blast_clear &= empty;
    }
    if let Some(empty) = drift_empty {
        proof.zero_new_drift &= empty;
    }
    proof
}

/// Detect default gate/setup commands from the cloned repo's manifests.
/// Returns (setup, gates). Unknown layouts produce no commands — the
/// caller can always supply its own.
pub fn autodetect_commands(repo: &Path) -> (Vec<GateCommand>, Vec<GateCommand>) {
    let mut setup = Vec::new();
    let mut gates = Vec::new();
    let cmd = |label: &str, program: &str, args: &[&str]| GateCommand {
        label: label.to_string(),
        program: program.to_string(),
        args: args.iter().map(|a| a.to_string()).collect(),
    };

    let package_json = repo.join("package.json");
    if package_json.exists() {
        if repo.join("package-lock.json").exists() {
            setup.push(cmd(
                "setup:npm-ci",
                "npm",
                &["ci", "--no-audit", "--no-fund"],
            ));
        } else {
            setup.push(cmd(
                "setup:npm-install",
                "npm",
                &["install", "--no-audit", "--no-fund"],
            ));
        }
        let scripts = std::fs::read_to_string(&package_json)
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|value| value.get("scripts").and_then(|s| s.as_object()).cloned());
        if let Some(scripts) = scripts {
            if scripts.contains_key("typecheck") {
                gates.push(cmd("typecheck", "npm", &["run", "typecheck"]));
            } else if scripts.contains_key("build") {
                gates.push(cmd("typecheck", "npm", &["run", "build"]));
            }
            if scripts.contains_key("test") {
                gates.push(cmd("tests", "npm", &["test"]));
            }
        }
    } else if repo.join("Cargo.toml").exists() {
        gates.push(cmd("typecheck", "cargo", &["check", "--quiet"]));
        gates.push(cmd("tests", "cargo", &["test", "--quiet"]));
    } else if repo.join("go.mod").exists() {
        gates.push(cmd("typecheck", "go", &["vet", "./..."]));
        gates.push(cmd("tests", "go", &["test", "./..."]));
    }
    (setup, gates)
}

pub(crate) fn validate_clone_url(url: &str) -> Result<(), (StatusCode, String)> {
    let ok = url.starts_with("https://github.com/")
        && !url.contains('@')
        && url.chars().all(|c| !c.is_whitespace());
    if ok {
        Ok(())
    } else {
        Err((
            StatusCode::BAD_REQUEST,
            "cloneUrl must be a plain https://github.com/owner/repo URL without credentials"
                .to_string(),
        ))
    }
}

pub(crate) fn url_with_token(url: &str, token: Option<&str>) -> String {
    match token {
        Some(token) if !token.is_empty() => {
            let trimmed = url.trim_end_matches('/');
            let with_git = if trimmed.ends_with(".git") {
                trimmed.to_string()
            } else {
                format!("{trimmed}.git")
            };
            with_git.replacen(
                "https://github.com/",
                &format!("https://x-access-token:{token}@github.com/"),
                1,
            )
        }
        _ => url.to_string(),
    }
}

/// Why a clone could not be prepared. Carries a product-facing code so the
/// UI can show "Repository not found or access removed — reconnect repo"
/// instead of a raw git error.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CloneFailureKind {
    NotFound,
    AccessDenied,
    Other,
}

#[derive(Debug, Clone)]
pub(crate) struct CloneFailure {
    pub kind: CloneFailureKind,
    pub message: String,
}

#[derive(Debug, Clone)]
pub(crate) struct CloneSuccess {
    pub output: String,
    /// True when a verified token was used for the clone.
    pub authenticated: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RepoStatus {
    Exists,
    NotFound,
    Unauthorized,
    Other(u16),
    NetworkError,
}

fn repo_full_name_from_clone_url(clone_url: &str) -> Option<String> {
    let trimmed = clone_url.trim().trim_end_matches('/');
    let rest = trimmed
        .strip_prefix("https://github.com/")
        .or_else(|| trimmed.strip_prefix("http://github.com/"))?;
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let parts: Vec<&str> = rest.split('/').filter(|p| !p.is_empty()).collect();
    if parts.len() != 2 || parts.iter().any(|p| p.is_empty() || p.len() > 100) {
        return None;
    }
    Some(format!("{}/{}", parts[0], parts[1]))
}

/// Check `owner/repo` with the GitHub API using the supplied short-lived
/// token (or anonymously). A 404 is authoritative: GitHub hides repos the
/// caller cannot see, so we show a clear "reconnect" state instead of a
/// confusing git error.
async fn github_repo_status(repo: &str, token: Option<&str>) -> RepoStatus {
    let client = match reqwest::Client::builder().no_proxy().build() {
        Ok(client) => client,
        Err(_) => return RepoStatus::NetworkError,
    };
    let mut request = client
        .get(format!("https://api.github.com/repos/{repo}"))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "napier-software-intelligence")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .timeout(std::time::Duration::from_secs(12));
    if let Some(token) = token.filter(|t| !t.trim().is_empty()) {
        request = request.bearer_auth(token.trim());
    }
    match request.send().await {
        Ok(response) => match response.status().as_u16() {
            200 => RepoStatus::Exists,
            404 => RepoStatus::NotFound,
            401 | 403 => RepoStatus::Unauthorized,
            other => RepoStatus::Other(other),
        },
        Err(_) => RepoStatus::NetworkError,
    }
}

/// Map a clone failure onto an HTTP response with a stable `code` the UI
/// can branch on (`repository_not_found` / `repository_access_denied`).
pub(crate) fn clone_failure_http(failure: &CloneFailure) -> (StatusCode, Json<serde_json::Value>) {
    let (status, code) = match failure.kind {
        CloneFailureKind::NotFound => (StatusCode::NOT_FOUND, "repository_not_found"),
        CloneFailureKind::AccessDenied => (StatusCode::FORBIDDEN, "repository_access_denied"),
        CloneFailureKind::Other => (StatusCode::UNPROCESSABLE_ENTITY, "clone_failed"),
    };
    (
        status,
        Json(serde_json::json!({
            "error": failure.message,
            "code": code,
            "reconnect": true,
        })),
    )
}

/// `git clone` records the credential-bearing URL in `.git/config`. Always
/// reset origin to the plain https URL so no token is persisted on disk.
async fn strip_token_from_config(repo: &Path, plain_url: &str) {
    let _ = run_git(&["remote", "set-url", "origin", plain_url], Some(repo), 30).await;
    let config = repo.join(".git").join("config");
    if let Ok(text) = tokio::fs::read_to_string(&config).await {
        if text.contains("x-access-token") {
            let scrubbed: String = text
                .lines()
                .filter(|line| !line.contains("x-access-token"))
                .collect::<Vec<_>>()
                .join("\n");
            let _ = tokio::fs::write(&config, format!("{scrubbed}\n")).await;
        }
    }
}

/// Verify `owner/repo` via the GitHub API BEFORE cloning, then clone with
/// a short-lived token embedded in the URL and strip it from `.git/config`.
/// Public repos fall back to an anonymous clone. A 404 becomes
/// CloneFailure::NotFound instead of a raw "Repository not found" from git.
pub(crate) async fn prepare_clone(
    clone_url: &str,
    tokens: &[&str],
    target: &Path,
    depth: u32,
) -> Result<CloneSuccess, CloneFailure> {
    let repo_name = repo_full_name_from_clone_url(clone_url);
    let base = clone_url.trim_end_matches('/');
    let plain = if base.ends_with(".git") {
        base.to_string()
    } else {
        format!("{base}.git")
    };
    let tokens: Vec<&str> = tokens
        .iter()
        .copied()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .collect();

    // Verify access with each candidate token, then anonymously (public
    // repos need no credential at all).
    let mut chosen_token: Option<&str> = None;
    let mut any_network_error = false;
    let mut saw_not_found = false;
    let mut saw_unauthorized = false;
    if let Some(name) = repo_name.as_deref() {
        for token in tokens.iter().copied() {
            match github_repo_status(name, Some(token)).await {
                RepoStatus::Exists => {
                    chosen_token = Some(token);
                    break;
                }
                RepoStatus::NotFound => saw_not_found = true,
                RepoStatus::Unauthorized | RepoStatus::Other(_) => saw_unauthorized = true,
                RepoStatus::NetworkError => any_network_error = true,
            }
        }
        if chosen_token.is_none() {
            match github_repo_status(name, None).await {
                RepoStatus::Exists => {}
                RepoStatus::NotFound => saw_not_found = true,
                RepoStatus::Unauthorized | RepoStatus::Other(_) => saw_unauthorized = true,
                RepoStatus::NetworkError => any_network_error = true,
            }
        }
        if chosen_token.is_none() && !any_network_error {
            if saw_not_found && !saw_unauthorized {
                return Err(CloneFailure {
                    kind: CloneFailureKind::NotFound,
                    message: format!(
                        "Repository not found or access removed — reconnect repo: {name}"
                    ),
                });
            }
            if saw_unauthorized && !saw_not_found {
                return Err(CloneFailure {
                    kind: CloneFailureKind::AccessDenied,
                    message: format!(
                        "Access to {name} was denied. Reconnect the GitHub App or your GitHub account, then retry."
                    ),
                });
            }
        }
    }

    // Build clone candidates. If the API was unreachable, still try every
    // strategy so a flaky proxy cannot break an otherwise valid clone.
    let mut candidates: Vec<(String, Vec<String>)> = Vec::new();
    if let Some(token) = chosen_token {
        candidates.push((url_with_token(&plain, Some(token)), vec![token.to_string()]));
    } else if repo_name.is_none() || any_network_error {
        for token in tokens.iter().copied() {
            candidates.push((url_with_token(&plain, Some(token)), vec![token.to_string()]));
        }
        candidates.push((plain.clone(), Vec::new()));
    } else {
        candidates.push((plain.clone(), Vec::new()));
    }

    let mut last = String::from("no clone strategy succeeded");
    for (url, secrets) in candidates {
        let _ = tokio::fs::remove_dir_all(target).await;
        if let Some(parent) = target.parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }
        let depth_arg = depth.to_string();
        match run_git(
            &[
                "clone", "--depth", &depth_arg, &url, &target.to_string_lossy(),
            ],
            None,
            300,
        )
        .await
        {
            Ok(out) => {
                if !secrets.is_empty() {
                    strip_token_from_config(target, &plain).await;
                }
                return Ok(CloneSuccess {
                    output: redact_secrets(&out, &secrets),
                    authenticated: !secrets.is_empty(),
                });
            }
            Err(e) => {
                last = redact_secrets(&e, &secrets);
                if e.contains("not found") || e.contains("Repository not found") {
                    return Err(CloneFailure {
                        kind: CloneFailureKind::NotFound,
                        message: format!(
                            "Repository not found or access removed — reconnect repo{}",
                            repo_name
                                .as_deref()
                                .map(|name| format!(": {name}"))
                                .unwrap_or_default()
                        ),
                    });
                }
            }
        }
    }
    Err(CloneFailure {
        kind: if saw_not_found && !saw_unauthorized {
            CloneFailureKind::NotFound
        } else {
            CloneFailureKind::Other
        },
        message: format!("clone failed: {last}"),
    })
}

/// Backward-compatible clone function. Tries anonymous first (public repos
/// need no token), then each supplied token for private repos. Errors are
/// redacted and returned as strings for simplicity in non-API contexts.
/// This wraps `prepare_clone` and flattens the error to a string.
pub(crate) async fn clone_repository(
    clone_url: &str,
    tokens: &[&str],
    repo: &Path,
    depth: u32,
) -> Result<String, String> {
    match prepare_clone(clone_url, tokens, repo, depth).await {
        Ok(CloneSuccess { output, .. }) => Ok(output),
        Err(CloneFailure { kind, message }) => {
            Err(match kind {
                CloneFailureKind::NotFound => format!("Repository not found or access removed — reconnect repo: {}", message),
                CloneFailureKind::AccessDenied => message,
                CloneFailureKind::Other => message,
            })
        }
    }
}

fn redact_secrets(text: &str, secrets: &[String]) -> String {
    let mut out = text.to_string();
    for secret in secrets {
        if secret.len() >= 4 {
            out = out.replace(secret, "***");
        }
    }
    out.chars().take(2000).collect()
}

/// Candidate clone tokens for one run: the per-request token minted
/// by the worker first, then the server-wide operator token. Kept as
/// a list so a token that lacks access to a repo cannot break a
/// clone that would otherwise succeed.
pub(crate) fn clone_token_candidates<'a>(
    request: Option<&'a str>,
    cfg: &'a GatesConfig,
) -> Vec<&'a str> {
    let mut out = Vec::new();
    if let Some(t) = request {
        let t = t.trim();
        if !t.is_empty() {
            out.push(t);
        }
    }
    if let Some(t) = cfg.github_token.as_deref() {
        let t = t.trim();
        if !t.is_empty() && !out.iter().any(|prior| *prior == t) {
            out.push(t);
        }
    }
    out
}

pub(crate) fn unique_temp_dir(prefix: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()))
}

pub(crate) async fn run_git(
    args: &[&str],
    cwd: Option<&Path>,
    timeout_secs: u64,
) -> Result<String, String> {
    let mut command = tokio::process::Command::new("git");
    if let Some(dir) = cwd {
        command.current_dir(dir);
    }
    command.args(args);
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs),
        command.output(),
    )
    .await
    .map_err(|_| {
        format!(
            "git {} timed out after {timeout_secs}s",
            args.first().unwrap_or(&"")
        )
    })?
    .map_err(|e| format!("could not start git: {e}"))?;
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    if output.status.success() {
        Ok(combined)
    } else {
        Err(combined)
    }
}

fn to_gate_commands(inputs: &[GateCommandInput]) -> Vec<GateCommand> {
    inputs
        .iter()
        .map(|input| GateCommand {
            label: input.label.clone(),
            program: input.program.clone(),
            args: input.args.clone(),
        })
        .collect()
}

/// Execute the full gates flow on a disposable clone. Pure orchestration
/// over the tested sandbox primitive.
pub async fn run_gates(
    req: GatesRunRequest,
    cfg: &GatesConfig,
) -> Result<GatesRunResponse, (StatusCode, String)> {
    validate_clone_url(&req.clone_url)?;
    if req.patch_diff.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            "patchDiff must not be empty — there is nothing to verify".to_string(),
        ));
    }
    if req.patch_diff.len() > 262_144 {
        return Err((
            StatusCode::BAD_REQUEST,
            "patchDiff exceeds the 256 KiB limit".to_string(),
        ));
    }
    if req.gate_commands.len() > 8 || req.setup_commands.len() > 4 {
        return Err((
            StatusCode::BAD_REQUEST,
            "too many gate/setup commands (max 8 gates, 4 setup)".to_string(),
        ));
    }

    let root = unique_temp_dir("napier-gates");
    let repo = root.join("repo");
    let worktrees = root.join("worktrees");
    let result = run_gates_inner(&req, cfg, &root, &repo, &worktrees).await;
    let _ = tokio::fs::remove_dir_all(&root).await;
    result
}

async fn run_gates_inner(
    req: &GatesRunRequest,
    cfg: &GatesConfig,
    root: &Path,
    repo: &Path,
    worktrees: &Path,
) -> Result<GatesRunResponse, (StatusCode, String)> {
    tokio::fs::create_dir_all(root)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("temp dir: {e}")))?;
    let tokens = clone_token_candidates(req.clone_token.as_deref(), cfg);
    clone_repository(&req.clone_url, &tokens, repo, 1)
        .await
        .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e))?;

    let patch_path = root.join("candidate.patch");
    tokio::fs::write(&patch_path, &req.patch_diff)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("write patch: {e}"),
            )
        })?;
    run_git(
        &[
            "apply",
            "--whitespace=nowarn",
            &patch_path.to_string_lossy(),
        ],
        Some(repo),
        60,
    )
    .await
    .map_err(|e| {
        (
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("patch does not apply: {e}"),
        )
    })?;

    // Commit so the sandbox worktree (checked out from HEAD) contains it.
    run_git(&["add", "-A"], Some(repo), 60)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("git add: {e}")))?;
    run_git(
        &[
            "-c",
            "user.email=napier@localhost",
            "-c",
            "user.name=napier",
            "commit",
            "--allow-empty",
            "-m",
            "napier candidate patch",
        ],
        Some(repo),
        60,
    )
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("git commit: {e}"),
        )
    })?;

    let (auto_setup, auto_gates) = autodetect_commands(repo);
    let mut setup = to_gate_commands(&req.setup_commands);
    if setup.is_empty() {
        setup = auto_setup;
    }
    let mut gates = to_gate_commands(&req.gate_commands);
    if gates.is_empty() {
        gates = auto_gates;
    }

    let mut all_commands: Vec<GateCommand> = Vec::new();
    for mut command in setup {
        if !command.label.starts_with("setup:") {
            command.label = format!("setup:{}", command.label);
        }
        all_commands.push(command);
    }
    all_commands.extend(gates);

    let results = sandbox::run_gates_in_worktree(repo, worktrees, &all_commands)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("sandbox: {e}")))?;
    let mut proof = sandbox::proof_from_results(&results);

    let (blast_clear, drift_clear) = match &req.classify_after {
        Some(after) => {
            let value =
                napier_issues_worker::classify_value(after.clone(), &napier_core::now_rfc3339());
            let blast_empty = value["blastRisk"].as_array().map(|arr| arr.is_empty());
            let drift_empty = value["silentDrift"].as_array().map(|arr| arr.is_empty());
            proof = proof_with_classify(proof, blast_empty, drift_empty);
            (blast_empty, drift_empty)
        }
        None => (None, None),
    };

    Ok(GatesRunResponse {
        issue_id: req.issue_id.clone(),
        applied_patch: true,
        proof,
        gates: results
            .into_iter()
            .map(|r| GateResultOut {
                label: r.label,
                passed: r.passed,
                output_tail: r.output_tail,
            })
            .collect(),
        blast_clear,
        drift_clear,
    })
}

fn require_sandbox(
    cfg: &GatesConfig,
    headers: &HeaderMap,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let provided = headers
        .get("x-napier-sandbox-key")
        .and_then(|v| v.to_str().ok());
    check_sandbox_key(cfg.shared_secret.as_deref(), provided).map_err(|(code, msg)| {
        (
            code,
            Json(serde_json::json!({ "error": msg, "sandboxEnabled": false })),
        )
    })
}

/// Agent id -> CLI binary the sandbox must have on PATH (or, for Cursor,
/// pointed at by CURSOR_AGENT_BIN) to run that agent natively.
const AGENT_BINS: [(&str, &str); 6] = [
    ("claude", "claude"),
    ("codex", "codex"),
    ("cursor", "cursor-agent"),
    ("gemini", "gemini"),
    ("qwen", "qwen"),
    ("opencode", "opencode"),
];

fn cli_found_in(name: &str, dirs: &[std::path::PathBuf]) -> bool {
    // Windows PATH hits are usually `name.exe` / `name.cmd` / `name.ps1`
    // shims (npm + the Cursor installer); elsewhere the bare name.
    let exts: &[&str] = if cfg!(windows) {
        &["", ".exe", ".cmd", ".ps1", ".bat"]
    } else {
        &[""]
    };
    dirs.iter().any(|dir| {
        exts.iter()
            .any(|ext| dir.join(format!("{name}{ext}")).is_file())
    })
}

fn cli_on_path(name: &str) -> bool {
    let Some(path) = std::env::var_os("PATH") else {
        return false;
    };
    let dirs: Vec<std::path::PathBuf> = std::env::split_paths(&path).collect();
    cli_found_in(name, &dirs)
}

/// Per-agent CLI presence on this host, reported by /health so the
/// Buildspace banner can say "ready" vs "cli_missing + install hint"
/// instead of failing only when an agent tab is opened.
fn agent_clis() -> serde_json::Value {
    let mut map = serde_json::Map::new();
    for (agent, bin) in AGENT_BINS {
        let found = if agent == "cursor" {
            std::env::var_os("CURSOR_AGENT_BIN")
                .map(|p| std::path::PathBuf::from(p).is_file())
                .unwrap_or(false)
                || cli_on_path(bin)
        } else {
            cli_on_path(bin)
        };
        map.insert(agent.to_string(), serde_json::Value::Bool(found));
    }
    serde_json::Value::Object(map)
}

async fn health_handler(State(state): State<ServerState>) -> Json<serde_json::Value> {
    let cfg = &state.cfg;
    Json(serde_json::json!({
        "ok": true,
        "service": "napier-issues-native",
        "engines": ["napier-core", "napier-blast", "napier-drift", "napier-orchestrator"],
        "treeSitterSourceScan": cfg!(feature = "tree-sitter"),
        "sandboxExecution": cfg!(feature = "sandbox") && cfg.shared_secret.is_some(),
        "sandboxConfigured": cfg.shared_secret.is_some(),
        "agents": ["claude", "codex", "cursor", "gemini", "qwen", "opencode"],
        "clis": agent_clis(),
        "agentKeysConfigured": {
            "anthropic": cfg.anthropic_api_key.is_some(),
            "openai": cfg.openai_api_key.is_some(),
            "cursor": cfg.cursor_api_key.is_some(),
            "gemini": cfg.gemini_api_key.is_some(),
        },
        "claudeNativeSessions": state
            .claude_sessions
            .lock()
            .map(|sessions| sessions.len())
            .unwrap_or(0),
        "cursorNativeSessions": state
            .cursor_sessions
            .lock()
            .map(|sessions| sessions.len())
            .unwrap_or(0),
    }))
}

/// Root route: Fly's doctor/health probes expect a 200 at `/` — an
/// API-only server must still answer there instead of axum's empty 404.
/// Browsers (Accept: text/html) get a small landing page that explains
/// this is the engine address and links to the actual Napier website;
/// API clients and health probes get JSON.
async fn root_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    let cfg = &state.cfg;
    let wants_html = headers
        .get("accept")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("text/html"));
    if wants_html {
        let html = r#"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Napier Issue Engine — running</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#06070a; color:#e6edf3; font-family:ui-sans-system,system-ui,sans-serif; }
  main { text-align:center; padding:2rem 1.5rem; max-width:34rem; }
  .dot { width:10px; height:10px; border-radius:9999px; background:#22d3ee; box-shadow:0 0 24px rgba(34,211,238,.8); margin:0 auto 1rem; }
  h1 { font-size:1.35rem; margin:0 0 .5rem; letter-spacing:-.02em; }
  p { color:#8b98a5; font-size:.9rem; line-height:1.6; margin:0 0 1.25rem; }
  a.btn { display:inline-block; background:#22d3ee; color:#04121a; font-weight:700; text-decoration:none; padding:.65rem 1.2rem; border-radius:.65rem; }
  code { color:#67e8f9; }
</style></head><body><main>
  <div class="dot"></div>
  <h1>Napier Issue Engine is running</h1>
  <p>This address is the backend machine behind Napier (issue classification, sandbox gates, coding-agent runner) — it is not the website itself. The website lives at the link below.</p>
  <p><a class="btn" href="https://napier-software-intelligence.shuzalniraula.workers.dev">Open Napier</a></p>
  <p>Engine health: <code>/health</code> · API routes: <code>POST /classify</code>, <code>POST /gates/run</code>, <code>POST /agent/run</code></p>
</main></body></html>"#;
        return axum::response::Html(html).into_response();
    }
    Json(serde_json::json!({
        "ok": true,
        "service": "napier-issues-native",
        "description": "Napier issue-intelligence native server (classify, sandbox gates, coding-agent runner)",
        "website": "https://napier-software-intelligence.shuzalniraula.workers.dev",
        "routes": ["GET /", "GET /health", "POST /classify", "POST /depth", "POST /closed", "POST /go/depth", "POST /go/closed", "POST /gates/run", "POST /agent/run", "GET /agent/status/:runId", "POST /claude/session", "POST /codex/session", "GET /codex/session/:id/status", "GET /codex/ws/:id", "POST /cursor/session", "GET /cursor/session/:id/status", "POST /cursor/session/:id/rollback", "GET /cursor/ws/:id"],
        "treeSitterSourceScan": cfg!(feature = "tree-sitter"),
        "sandboxConfigured": cfg.shared_secret.is_some(),
        "agents": ["claude", "codex", "cursor", "gemini", "qwen", "opencode"],
        "clis": agent_clis(),
    }))
    .into_response()
}

/// Forward a request through the Go orchestrator. Go owns routing; Rust
/// still computes every verdict. Never an LLM on this path.
async fn go_forward(
    state: &ServerState,
    headers: &HeaderMap,
    req: axum::extract::Request,
    path: &str,
) -> Result<(StatusCode, Json<serde_json::Value>), (StatusCode, Json<serde_json::Value>)> {
    require_sandbox(&state.cfg, headers)?;
    let body = axum::body::to_bytes(req.into_body(), 8 * 1024 * 1024)
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": format!("invalid body: {e}") })),
            )
        })?;
    let go_port = std::env::var("GO_BACKEND_PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .unwrap_or(8081);
    let go_url = std::env::var("GO_BACKEND_URL")
        .unwrap_or_else(|_| format!("http://127.0.0.1:{go_port}"))
        .trim_end_matches('/')
        .to_string();
    let client = reqwest::Client::builder().no_proxy().build().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": format!("HTTP client: {e}") })),
        )
    })?;
    let response = client
        .post(format!("{go_url}{path}"))
        .header("content-type", "application/json")
        .body(body)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({
                    "error": format!("Go orchestrator unreachable: {e}"),
                    "backend": "unreachable"
                })),
            )
        })?;
    let status = response.status();
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(none)")
        .to_string();
    let bytes = response.bytes().await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": "Could not read Go orchestrator response",
                "detail": e.to_string(),
            })),
        )
    })?;
    let body_tail: String = {
        let text = String::from_utf8_lossy(&bytes);
        if text.chars().count() <= 4000 {
            text.to_string()
        } else {
            text.chars().skip(text.chars().count() - 4000).collect()
        }
    };
    let payload: serde_json::Value = match serde_json::from_slice(&bytes) {
        Ok(value) => value,
        Err(e) => serde_json::json!({
            "error": "Go orchestrator returned a non-JSON response",
            "upstreamStatus": status.as_u16(),
            "contentType": content_type,
            "bodyTail": body_tail,
            "parseError": e.to_string(),
        }),
    };
    Ok((status, Json(payload)))
}

async fn go_depth_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    req: axum::extract::Request,
) -> Result<(StatusCode, Json<serde_json::Value>), (StatusCode, Json<serde_json::Value>)> {
    go_forward(&state, &headers, req, "/api/depth").await
}

async fn go_closed_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    req: axum::extract::Request,
) -> Result<(StatusCode, Json<serde_json::Value>), (StatusCode, Json<serde_json::Value>)> {
    go_forward(&state, &headers, req, "/api/closed").await
}

async fn closed_handler(
    Json(req): Json<napier_core::closed::ClosedRequest>,
) -> Json<serde_json::Value> {
    Json(napier_issues_worker::closed_value(
        req,
        &napier_core::now_rfc3339(),
    ))
}

async fn depth_handler(
    Json(req): Json<napier_core::depth::DepthRequest>,
) -> Json<serde_json::Value> {
    Json(napier_issues_worker::depth_value(
        req,
        &napier_core::now_rfc3339(),
    ))
}

async fn classify_handler(Json(req): Json<ClassifyRequest>) -> Json<serde_json::Value> {
    Json(napier_issues_worker::classify_value(
        req,
        &napier_core::now_rfc3339(),
    ))
}

/// Cross-team collisions + pre-flight (team workspace verdict layer).
/// Sandbox-key protected like gates/agent: only the main worker calls it,
/// with evidence it already loaded (PR files, contracts, lessons).
async fn collisions_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Json(req): Json<napier_core::collisions::CollisionsRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    require_sandbox(&state.cfg, &headers)?;
    Ok(Json(napier_issues_worker::collisions_value(req)))
}

/// Consequence memory: validate + normalize one record into stored form.
/// Sandbox-key protected like collisions — only the main worker calls it;
/// persistence itself stays with the main worker's Supabase writes.
async fn consequences_record_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Json(req): Json<napier_core::consequences::RecordRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    require_sandbox(&state.cfg, &headers)?;
    match napier_core::consequences::record_consequence(&req) {
        Ok(response) => Ok(Json(serde_json::to_value(response).unwrap_or_else(
            |e| serde_json::json!({ "error": format!("serialization failed: {e}") }),
        ))),
        Err(e) => Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e })),
        )),
    }
}

/// Consequence memory: retrieve stored records related to a target node,
/// dependency, contract, pod, or domain.
async fn consequences_query_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Json(req): Json<napier_core::consequences::QueryRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    require_sandbox(&state.cfg, &headers)?;
    Ok(Json(napier_issues_worker::consequences_query_value(req)))
}

async fn gates_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    req: axum::extract::Request,
) -> Result<Json<GatesRunResponse>, (StatusCode, Json<serde_json::Value>)> {
    // Authenticate BEFORE parsing the body: unauthenticated requests must
    // not reach the JSON extractor, let alone execution.
    require_sandbox(&state.cfg, &headers)?;
    use axum::extract::FromRequest;
    let Json(payload) = Json::<GatesRunRequest>::from_request(req, &state)
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": format!("invalid gates request: {e}") })),
            )
        })?;
    run_gates(payload, &state.cfg)
        .await
        .map(Json)
        .map_err(|(code, msg)| (code, Json(serde_json::json!({ "error": msg }))))
}

async fn agent_start_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    req: axum::extract::Request,
) -> Result<(StatusCode, Json<serde_json::Value>), (StatusCode, Json<serde_json::Value>)> {
    require_sandbox(&state.cfg, &headers)?;
    use axum::extract::FromRequest;
    let Json(payload) = Json::<agent::AgentRunRequest>::from_request(req, &state)
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": format!("invalid agent request: {e}") })),
            )
        })?;
    if agent::AgentKind::parse(&payload.agent).is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(
                serde_json::json!({ "error": "agent must be one of: claude, codex, cursor, gemini, qwen, opencode" }),
            ),
        ));
    }
    let run_id = agent::start_agent_job(payload, state.cfg.clone(), state.jobs.clone());
    Ok((
        StatusCode::ACCEPTED,
        Json(serde_json::json!({ "runId": run_id, "status": "running" })),
    ))
}

async fn free_gen_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    Json(req): Json<agent::FreeGenRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    require_sandbox(&state.cfg, &headers)?;
    let answer = agent::run_free_generation(req)
        .await
        .map_err(|(code, msg)| (code, Json(serde_json::json!({ "error": msg }))))?;
    Ok(Json(serde_json::json!({
        "answer": answer,
        "provider": "opencode/big-pickle",
        "free": true,
    })))
}

async fn agent_status_handler(
    State(state): State<ServerState>,
    headers: HeaderMap,
    AxumPath(run_id): AxumPath<String>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    require_sandbox(&state.cfg, &headers)?;
    let job = state.jobs.lock().expect("jobs lock").get(&run_id).cloned();
    match job {
        Some(job) => Ok(Json(serde_json::to_value(&job).unwrap_or_else(
            |e| serde_json::json!({ "error": format!("serialization failed: {e}") }),
        ))),
        None => Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "unknown runId" })),
        )),
    }
}

pub fn router(cfg: GatesConfig) -> Router {
    Router::new()
        .route("/", get(root_handler))
        .route("/health", get(health_handler))
        .route("/classify", post(classify_handler))
        .route("/depth", post(depth_handler))
        .route("/collisions", post(collisions_handler))
        .route("/consequences/record", post(consequences_record_handler))
        .route("/consequences/query", post(consequences_query_handler))
        .route("/closed", post(closed_handler))
        .route("/go/depth", post(go_depth_handler))
        .route("/go/closed", post(go_closed_handler))
        .route("/gates/run", post(gates_handler))
        .route("/agent/run", post(agent_start_handler))
        .route("/free-gen", post(free_gen_handler))
        .route("/agent/status/{run_id}", get(agent_status_handler))
        .route(
            "/claude/session",
            post(claude_bridge::session_start_handler),
        )
        .route(
            "/claude/session/{session_id}/status",
            get(claude_bridge::session_status_handler),
        )
        .route(
            "/claude/session/{session_id}/rollback",
            post(claude_bridge::rollback_handler),
        )
        .route(
            "/claude/session/{session_id}/diff",
            get(claude_bridge::diff_handler),
        )
        .route("/claude/ws/{session_id}", get(claude_bridge::ws_handler))
        .route(
            "/cursor/session",
            post(cursor_bridge::session_start_handler),
        )
        .route(
            "/cursor/session/{session_id}/status",
            get(cursor_bridge::session_status_handler),
        )
        .route(
            "/cursor/session/{session_id}/rollback",
            post(cursor_bridge::rollback_handler),
        )
        .route(
            "/cursor/session/{session_id}/diff",
            get(cursor_bridge::diff_handler),
        )
        .route("/cursor/ws/{session_id}", get(cursor_bridge::ws_handler))
        .route("/codex/session", post(codex_bridge::session_start_handler))
        .route(
            "/codex/session/{session_id}/status",
            get(codex_bridge::session_status_handler),
        )
        .route(
            "/codex/session/{session_id}/diff",
            get(codex_bridge::diff_handler),
        )
        .route("/codex/ws/{session_id}", get(codex_bridge::ws_handler))
        .with_state(ServerState {
            cfg,
            jobs: Arc::new(Mutex::new(HashMap::new())),
            claude_sessions: Arc::new(Mutex::new(HashMap::new())),
            codex_sessions: Arc::new(Mutex::new(HashMap::new())),
            cursor_sessions: Arc::new(Mutex::new(HashMap::new())),
        })
        .layer(CorsLayer::permissive())
        .layer(DefaultBodyLimit::max(8 * 1024 * 1024))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    #[test]
    fn cli_found_in_checks_bare_and_windows_shim_names() {
        let dir = std::env::temp_dir().join(format!(
            "napier-cli-test-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let bare = if cfg!(windows) {
            dir.join("claude.cmd")
        } else {
            dir.join("claude")
        };
        std::fs::write(&bare, b"stub").expect("cli stub file");
        assert!(cli_found_in("claude", std::slice::from_ref(&dir)));
        assert!(!cli_found_in("codex", std::slice::from_ref(&dir)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sandbox_key_fails_closed() {
        // Not configured -> 503 even with some key.
        assert_eq!(
            check_sandbox_key(None, Some("anything")).unwrap_err().0,
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            check_sandbox_key(Some(""), Some("x")).unwrap_err().0,
            StatusCode::SERVICE_UNAVAILABLE
        );
        // Configured, wrong/missing -> 401.
        assert_eq!(
            check_sandbox_key(Some("s3cret"), Some("wrong"))
                .unwrap_err()
                .0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            check_sandbox_key(Some("s3cret"), None).unwrap_err().0,
            StatusCode::UNAUTHORIZED
        );
        assert!(check_sandbox_key(Some("s3cret"), Some("s3cret")).is_ok());
    }

    #[test]
    fn clone_urls_must_be_plain_github_https() {
        assert!(validate_clone_url("https://github.com/owner/repo").is_ok());
        assert!(validate_clone_url("https://github.com/owner/repo.git").is_ok());
        assert!(validate_clone_url("http://github.com/owner/repo").is_err());
        assert!(validate_clone_url("https://gitlab.com/owner/repo").is_err());
        assert!(validate_clone_url("https://user:pass@github.com/owner/repo").is_err());
        assert!(validate_clone_url("https://github.com/owner/repo; rm -rf").is_err());
    }

    #[test]
    fn clone_token_candidates_dedupe_and_secrets_are_redacted() {
        let mut cfg = GatesConfig::from_env();
        cfg.github_token = Some("server-token-123456".to_string());
        let candidates = clone_token_candidates(Some("  request-token-654321  "), &cfg);
        assert_eq!(
            candidates,
            vec!["request-token-654321", "server-token-123456"]
        );
        // Same token from both sources must not be tried twice.
        let same = clone_token_candidates(Some("server-token-123456"), &cfg);
        assert_eq!(same, vec!["server-token-123456"]);
        let empty_cfg = GatesConfig::from_env();
        let no_key = clone_token_candidates(None, &empty_cfg);
        assert!(no_key.is_empty());

        let noisy = "fatal: unable to access 'https://x-access-token:request-token-654321@github.com/o/r.git/'";
        let redacted = redact_secrets(noisy, &["request-token-654321".to_string()]);
        assert!(!redacted.contains("request-token-654321"));
        assert!(redacted.contains("***"));
    }

    #[test]
    fn classify_after_folds_into_proof() {
        let proof = VerificationProof {
            typecheck_or_build_passed: true,
            tests_passed: true,
            downstream_blast_clear: true,
            zero_new_drift: true,
        };
        let folded = proof_with_classify(proof, Some(false), Some(true));
        assert!(!folded.downstream_blast_clear);
        assert!(folded.zero_new_drift);
        let untouched = proof_with_classify(proof, None, None);
        assert!(untouched.all_passed());
    }

    #[test]
    fn autodetects_npm_gates_from_package_json() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = unique_temp_dir(&format!("napier-autodetect-{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("package.json"),
            r#"{"scripts":{"typecheck":"tsc --noEmit","test":"bun test"}}"#,
        )
        .unwrap();
        let (setup, gates) = autodetect_commands(&dir);
        assert_eq!(setup.len(), 1);
        assert_eq!(setup[0].program, "npm");
        let labels: Vec<&str> = gates.iter().map(|g| g.label.as_str()).collect();
        assert_eq!(labels, vec!["typecheck", "tests"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn health_and_classify_routes_respond() {
        let app = router(GatesConfig {
            shared_secret: None,
            github_token: None,
            anthropic_api_key: None,
            openai_api_key: None,
            cursor_api_key: None,
            gemini_api_key: None,
        });
        let root = app
            .clone()
            .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            root.status(),
            StatusCode::OK,
            "GET / must answer 200 (Fly doctor probes it)"
        );

        let root_html = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/")
                    .header("accept", "text/html")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(root_html.status(), StatusCode::OK);
        assert_eq!(
            root_html
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or(""),
            "text/html; charset=utf-8"
        );

        let health = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(health.status(), StatusCode::OK);

        let body = serde_json::json!({
            "repository": "example/repo",
            "files": [{"path": "src/a.ts"}],
            "edges": [],
            "changedSymbols": [],
            "orderedLayers": ["ui", "service"],
            "openIssues": [],
            "candidates": []
        });
        let classify = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/classify")
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(classify.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn gates_route_fails_closed_without_secret() {
        let app = router(GatesConfig {
            shared_secret: None,
            github_token: None,
            anthropic_api_key: None,
            openai_api_key: None,
            cursor_api_key: None,
            gemini_api_key: None,
        });
        let body = serde_json::json!({
            "repository": "example/repo",
            "cloneUrl": "https://github.com/example/repo",
            "patchDiff": "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new\n"
        });
        let res = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/gates/run")
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn agent_routes_fail_closed_without_secret() {
        let app = router(GatesConfig {
            shared_secret: None,
            github_token: None,
            anthropic_api_key: None,
            openai_api_key: None,
            cursor_api_key: None,
            gemini_api_key: None,
        });
        let body = serde_json::json!({
            "repository": "example/repo",
            "cloneUrl": "https://github.com/example/repo",
            "agent": "claude",
            "prompt": "fix it"
        });
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/agent/run")
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);

        let status = app
            .oneshot(
                Request::builder()
                    .uri("/agent/status/run-unknown")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(status.status(), StatusCode::SERVICE_UNAVAILABLE);
    }
}
