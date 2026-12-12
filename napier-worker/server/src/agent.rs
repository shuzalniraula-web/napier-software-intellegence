//! External coding-agent runner (Claude Code / Codex / OpenCode).
//!
//! These CLIs cannot run inside the Napier web app or a Cloudflare Worker
//! — they need a filesystem, git and subprocesses. They CAN run here, on
//! the native server, against a disposable clone: Napier supplies the
//! issue context (blast/drift evidence from the stored graph), the agent
//! edits, and the same sandbox gates that verify human patches verify the
//! agent's diff. A patch becomes `Ready` only through the orchestrator's
//! four gates — the agent gets no shortcut.
//!
//! Fail-closed everywhere: no shared secret → 503 at the router; no API
//! key for the chosen agent → 503 naming the exact env var to set; agent
//! binary missing → 503 naming the binary. Runs happen in background jobs
//! (`POST /agent/run` → 202 + run id, poll `GET /agent/status/{id}`)
//! because agent sessions legitimately take minutes.

use crate::{
    autodetect_commands, proof_with_classify, run_git, unique_temp_dir, url_with_token,
    validate_clone_url, GateResultOut, GatesConfig,
};
use axum::http::StatusCode;
use napier_core::{ClassifyRequest, VerificationProof};
use napier_orchestrator::sandbox::{self, GateCommand};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentKind {
    Claude,
    Codex,
    OpenCode,
}

impl AgentKind {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_lowercase().as_str() {
            "claude" | "claude-code" => Some(AgentKind::Claude),
            "codex" => Some(AgentKind::Codex),
            "opencode" => Some(AgentKind::OpenCode),
            _ => None,
        }
    }

    pub fn program(&self) -> &'static str {
        match self {
            AgentKind::Claude => "claude",
            AgentKind::Codex => "codex",
            AgentKind::OpenCode => "opencode",
        }
    }

    /// Headless invocation. The clone is disposable, so permission prompts
    /// are skipped where the CLI supports it; the gates still decide.
    pub fn command(&self, prompt: &str) -> (Vec<String>, Vec<String>) {
        match self {
            AgentKind::Claude => (
                vec![
                    "-p".to_string(),
                    prompt.to_string(),
                    "--dangerously-skip-permissions".to_string(),
                ],
                vec!["--version".to_string()],
            ),
            AgentKind::Codex => (
                vec!["exec".to_string(), prompt.to_string()],
                vec!["--version".to_string()],
            ),
            AgentKind::OpenCode => (
                vec!["run".to_string(), prompt.to_string()],
                vec!["--version".to_string()],
            ),
        }
    }

    /// Env var that must be configured on this server for the agent to run.
    pub fn required_env(&self, cfg: &GatesConfig) -> Option<&'static str> {
        match self {
            AgentKind::Claude if cfg.anthropic_api_key.is_none() => Some("ANTHROPIC_API_KEY"),
            AgentKind::Codex if cfg.openai_api_key.is_none() => Some("OPENAI_API_KEY"),
            AgentKind::OpenCode
                if cfg.anthropic_api_key.is_none() && cfg.openai_api_key.is_none() =>
            {
                Some("ANTHROPIC_API_KEY or OPENAI_API_KEY")
            }
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentContext {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub evidence: String,
    #[serde(default)]
    pub files: Vec<String>,
    #[serde(default)]
    pub blast_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunRequest {
    pub repository: String,
    pub clone_url: String,
    /// `claude` | `codex` | `opencode`
    pub agent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue_id: Option<String>,
    pub prompt: String,
    #[serde(default)]
    pub context: AgentContext,
    #[serde(default)]
    pub gate_commands: Vec<crate::GateCommandInput>,
    #[serde(default)]
    pub setup_commands: Vec<crate::GateCommandInput>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub classify_after: Option<ClassifyRequest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunResponse {
    pub agent: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue_id: Option<String>,
    pub applied_patch: bool,
    pub patch_diff: String,
    pub output_tail: String,
    pub proof: VerificationProof,
    pub gates: Vec<GateResultOut>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blast_clear: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drift_clear: Option<bool>,
}

/// The prompt the agent receives: the user's ask wrapped in Napier's
/// measured context, so the agent works from evidence, not vibes.
pub fn build_agent_prompt(req: &AgentRunRequest) -> String {
    let ctx = &req.context;
    let mut prompt = format!(
        "You are working in a disposable clone of {}.\n\
         Make the smallest change that resolves the issue below. Do not change unrelated files.\n\n\
         Task: {}\n",
        req.repository,
        req.prompt.trim()
    );
    if !ctx.title.trim().is_empty() {
        prompt.push_str(&format!("\nIssue: {}\n", ctx.title.trim()));
    }
    if !ctx.evidence.trim().is_empty() {
        prompt.push_str(&format!("Detector evidence: {}\n", ctx.evidence.trim()));
    }
    if !ctx.files.is_empty() {
        prompt.push_str(&format!(
            "Affected files (from Napier's stored analysis): {}\n",
            ctx.files.join(", ")
        ));
    }
    if !ctx.blast_summary.trim().is_empty() {
        prompt.push_str(&format!(
            "Napier blast context: {}\n",
            ctx.blast_summary.trim()
        ));
    }
    prompt
}

fn tail(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let skip = text.chars().count() - max_chars;
    text.chars().skip(skip).collect()
}

async fn git_stdout(args: &[&str], cwd: &Path) -> Result<String, String> {
    let output = tokio::time::timeout(
        Duration::from_secs(120),
        tokio::process::Command::new("git")
            .current_dir(cwd)
            .args(args)
            .output(),
    )
    .await
    .map_err(|_| format!("git {} timed out", args.first().unwrap_or(&"")))?
    .map_err(|e| format!("could not start git: {e}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        Err(tail(
            &format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            ),
            2000,
        ))
    }
}

fn zero_proof() -> VerificationProof {
    VerificationProof {
        typecheck_or_build_passed: false,
        tests_passed: false,
        downstream_blast_clear: false,
        zero_new_drift: false,
    }
}

/// Preflight: the agent binary must exist and answer `--version`.
/// Split out so the missing-binary path is testable deterministically
/// on any host (CI runners may or may not preinstall agent CLIs).
pub(crate) async fn check_agent_binary(
    program: &str,
    version_args: &[String],
) -> Result<(), (StatusCode, String)> {
    let version_out = tokio::time::timeout(
        Duration::from_secs(20),
        tokio::process::Command::new(program)
            .args(version_args)
            .output(),
    )
    .await;
    match version_out {
        Ok(Ok(out)) if out.status.success() => Ok(()),
        Ok(Ok(out)) => Err((
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "{program} binary is present but unhealthy (--version failed): {}",
                tail(&String::from_utf8_lossy(&out.stderr), 500)
            ),
        )),
        Ok(Err(e)) => Err((
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "{program} binary not found on this server ({e}) — install it in the Docker image (npm install -g @anthropic-ai/claude-code / @openai/codex / opencode-ai)"
            ),
        )),
        Err(_) => Err((
            StatusCode::GATEWAY_TIMEOUT,
            format!("{program} --version timed out"),
        )),
    }
}

/// Run one agent session end to end on a disposable clone.
pub async fn run_agent(
    req: AgentRunRequest,
    cfg: &GatesConfig,
) -> Result<AgentRunResponse, (StatusCode, String)> {
    let kind = AgentKind::parse(&req.agent).ok_or((
        StatusCode::BAD_REQUEST,
        "agent must be one of: claude, codex, opencode".to_string(),
    ))?;
    validate_clone_url(&req.clone_url)?;
    if req.prompt.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            "prompt must not be empty".to_string(),
        ));
    }
    if let Some(env_name) = kind.required_env(cfg) {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "{env_name} is not configured on this server — set it with: fly secrets set {env_name}=<key>"
            ),
        ));
    }
    let (_, version_args) = kind.command("probe");
    check_agent_binary(kind.program(), &version_args).await?;

    let root = unique_temp_dir("napier-agent");
    let repo = root.join("repo");
    let worktrees = root.join("worktrees");
    let result = run_agent_inner(&req, kind, cfg, &root, &repo, &worktrees).await;
    let _ = tokio::fs::remove_dir_all(&root).await;
    result
}

async fn run_agent_inner(
    req: &AgentRunRequest,
    kind: AgentKind,
    cfg: &GatesConfig,
    root: &Path,
    repo: &Path,
    worktrees: &Path,
) -> Result<AgentRunResponse, (StatusCode, String)> {
    tokio::fs::create_dir_all(root)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("temp dir: {e}")))?;
    let clone_url = url_with_token(&req.clone_url, cfg.github_token.as_deref());
    run_git(
        &["clone", "--depth", "1", &clone_url, &repo.to_string_lossy()],
        None,
        300,
    )
    .await
    .map_err(|e| {
        (
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("clone failed: {e}"),
        )
    })?;

    let prompt = build_agent_prompt(req);
    let (agent_args, _) = kind.command(&prompt);
    let mut command = tokio::process::Command::new(kind.program());
    command.current_dir(repo).args(&agent_args);
    if let Some(key) = &cfg.anthropic_api_key {
        command.env("ANTHROPIC_API_KEY", key);
    }
    if let Some(key) = &cfg.openai_api_key {
        command.env("OPENAI_API_KEY", key);
    }
    let agent_output = tokio::time::timeout(Duration::from_secs(900), command.output())
        .await
        .map_err(|_| {
            (
                StatusCode::GATEWAY_TIMEOUT,
                "agent session timed out after 900s".to_string(),
            )
        })?
        .map_err(|e| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                format!("could not start {}: {e}", kind.program()),
            )
        })?;
    let output_tail = tail(
        &format!(
            "{}{}",
            String::from_utf8_lossy(&agent_output.stdout),
            String::from_utf8_lossy(&agent_output.stderr)
        ),
        6000,
    );

    run_git(&["add", "-A"], Some(repo), 60)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("git add: {e}")))?;
    let diff = git_stdout(&["diff", "--cached"], repo)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("git diff: {e}")))?;

    if diff.trim().is_empty() {
        // The agent changed nothing (or its session failed): an honest
        // empty result with a zero proof — never a fabricated Ready.
        return Ok(AgentRunResponse {
            agent: req.agent.clone(),
            issue_id: req.issue_id.clone(),
            applied_patch: false,
            patch_diff: String::new(),
            output_tail,
            proof: zero_proof(),
            gates: Vec::new(),
            blast_clear: None,
            drift_clear: None,
        });
    }

    run_git(
        &[
            "-c",
            "user.email=napier@localhost",
            "-c",
            "user.name=napier",
            "commit",
            "-m",
            "napier agent candidate",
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
    let mut setup: Vec<GateCommand> = req
        .setup_commands
        .iter()
        .map(|c| GateCommand {
            label: c.label.clone(),
            program: c.program.clone(),
            args: c.args.clone(),
        })
        .collect();
    if setup.is_empty() {
        setup = auto_setup;
    }
    let mut gates: Vec<GateCommand> = req
        .gate_commands
        .iter()
        .map(|c| GateCommand {
            label: c.label.clone(),
            program: c.program.clone(),
            args: c.args.clone(),
        })
        .collect();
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

    Ok(AgentRunResponse {
        agent: req.agent.clone(),
        issue_id: req.issue_id.clone(),
        applied_patch: true,
        patch_diff: diff,
        output_tail,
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

/* ---------------- background jobs ---------------- */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentJob {
    pub run_id: String,
    pub status: String,
    pub agent: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<AgentRunResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub type AgentJobs = Arc<std::sync::Mutex<HashMap<String, AgentJob>>>;

static RUN_COUNTER: AtomicU64 = AtomicU64::new(0);

pub fn new_run_id() -> String {
    let n = RUN_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("run-{}-{nanos}-{n}", std::process::id())
}

/// Start a run in the background; returns its id for polling.
pub fn start_agent_job(req: AgentRunRequest, cfg: GatesConfig, jobs: AgentJobs) -> String {
    let run_id = new_run_id();
    let job = AgentJob {
        run_id: run_id.clone(),
        status: "running".to_string(),
        agent: req.agent.clone(),
        issue_id: req.issue_id.clone(),
        result: None,
        error: None,
    };
    jobs.lock().expect("jobs lock").insert(run_id.clone(), job);
    let store = jobs.clone();
    let id_for_task = run_id.clone();
    tokio::spawn(async move {
        let outcome = run_agent(req, &cfg).await;
        let mut guard = store.lock().expect("jobs lock");
        if let Some(entry) = guard.get_mut(&id_for_task) {
            match outcome {
                Ok(result) => {
                    entry.status = "done".to_string();
                    entry.result = Some(result);
                }
                Err((code, message)) => {
                    entry.status = "failed".to_string();
                    entry.error = Some(format!("HTTP {code}: {message}"));
                }
            }
        }
    });
    run_id
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> GatesConfig {
        GatesConfig {
            shared_secret: Some("s3cret".to_string()),
            github_token: None,
            anthropic_api_key: Some("sk-test".to_string()),
            openai_api_key: None,
        }
    }

    fn sample_req() -> AgentRunRequest {
        AgentRunRequest {
            repository: "example/repo".to_string(),
            clone_url: "https://github.com/example/repo".to_string(),
            agent: "claude".to_string(),
            issue_id: Some("42".to_string()),
            prompt: "Fix the crash".to_string(),
            context: AgentContext {
                title: "Crash in foo".to_string(),
                evidence: "detector: unbounded retry".to_string(),
                files: vec!["src/lib/a.ts".to_string()],
                blast_summary: "2 files exposed within 2 hops".to_string(),
            },
            gate_commands: Vec::new(),
            setup_commands: Vec::new(),
            classify_after: None,
        }
    }

    #[test]
    fn agent_commands_are_headless_per_cli() {
        let (args, version) = AgentKind::Claude.command("do it");
        assert_eq!(args[0], "-p");
        assert!(args.iter().any(|a| a.contains("skip-permissions")));
        assert_eq!(version, vec!["--version".to_string()]);
        let (args, _) = AgentKind::Codex.command("do it");
        assert_eq!(args[0], "exec");
        let (args, _) = AgentKind::OpenCode.command("do it");
        assert_eq!(args[0], "run");
    }

    #[test]
    fn prompt_carries_napier_context() {
        let prompt = build_agent_prompt(&sample_req());
        assert!(prompt.contains("Fix the crash"));
        assert!(prompt.contains("Crash in foo"));
        assert!(prompt.contains("src/lib/a.ts"));
        assert!(prompt.contains("2 files exposed"));
        assert!(prompt.contains("smallest change"));
    }

    #[test]
    fn missing_api_key_names_the_exact_env_var() {
        let mut no_key = cfg();
        no_key.anthropic_api_key = None;
        assert_eq!(
            AgentKind::Claude.required_env(&no_key),
            Some("ANTHROPIC_API_KEY")
        );
        assert_eq!(
            AgentKind::Codex.required_env(&cfg()),
            Some("OPENAI_API_KEY")
        );
        assert_eq!(AgentKind::Claude.required_env(&cfg()), None);
    }

    #[tokio::test]
    async fn missing_agent_binary_fails_closed_with_503() {
        // Deterministic on any host: a deliberately nonexistent program
        // must report 503, never fabricate a result. (The previous form
        // of this test assumed `claude` was absent from the test machine,
        // which is not true on every CI runner image.)
        let err = check_agent_binary(
            "napier-definitely-missing-binary-xyz",
            &["--version".to_string()],
        )
        .await
        .expect_err("must fail closed");
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(err.1.contains("not found"), "got: {}", err.1);
    }

    #[tokio::test]
    async fn missing_api_key_fails_closed_before_any_run() {
        let mut no_key = cfg();
        no_key.anthropic_api_key = None;
        let err = run_agent(sample_req(), &no_key)
            .await
            .expect_err("must fail closed");
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(err.1.contains("ANTHROPIC_API_KEY"), "got: {}", err.1);
    }

    #[tokio::test]
    async fn unknown_agent_and_empty_prompt_are_rejected() {
        let mut req = sample_req();
        req.agent = "chatgpt-please".to_string();
        assert_eq!(
            run_agent(req, &cfg()).await.unwrap_err().0,
            StatusCode::BAD_REQUEST
        );
        let mut req = sample_req();
        req.prompt = "   ".to_string();
        assert_eq!(
            run_agent(req, &cfg()).await.unwrap_err().0,
            StatusCode::BAD_REQUEST
        );
    }

    #[test]
    fn jobs_start_running_and_ids_are_unique() {
        assert_ne!(new_run_id(), new_run_id());
    }
}
