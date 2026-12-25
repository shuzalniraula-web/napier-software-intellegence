//! External coding-agent runner (Claude Code / Codex / Cursor / OpenCode).
//!
//! These CLIs cannot run inside the Napier web app or a Cloudflare Worker
//! — they need a filesystem, git and subprocesses. They CAN run here, on
//! the native server, against a disposable clone: Napier supplies the
//! issue context (blast/drift evidence from the stored graph), the agent
//! edits, and the same sandbox gates that verify human patches verify the
//! agent's diff. A patch becomes `Ready` only through the orchestrator's
//! four gates — the agent gets no shortcut.
//!
//! Credentials: prefer the *user's own* connected credential, forwarded by
//! the main worker for that single run (`userCredential`): a Claude
//! subscription OAuth token (`claude setup-token` → CLAUDE_CODE_OAUTH_TOKEN)
//! or Anthropic API key; a Codex access token, Codex `auth.json`, or OpenAI
//! API key; a Cursor API key. Operator keys from this server's env are the
//! fallback only. Exactly one credential plan is applied per run and every
//! other credential env var is removed from the agent process — in
//! particular `ANTHROPIC_API_KEY` must never shadow a user's Claude
//! subscription token (`claude -p` prefers the API key when present).
//! Secrets are never echoed: outputs are redacted, and no credential field
//! exists on any response or job record.
//!
//! Fail-closed everywhere: no shared secret → 503 at the router; no
//! credential for the chosen agent → 503 naming what to connect/set; agent
//! binary missing → 503 naming the binary. Runs happen in background jobs
//! (`POST /agent/run` → 202 + run id, poll `GET /agent/status/{id}`)
//! because agent sessions legitimately take minutes.

use crate::{
    autodetect_commands, proof_with_classify, run_git, unique_temp_dir, validate_clone_url,
    GateResultOut, GatesConfig,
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
    Cursor,
    Gemini,
    Qwen,
    OpenCode,
}

impl AgentKind {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_lowercase().as_str() {
            "claude" | "claude-code" => Some(AgentKind::Claude),
            "codex" => Some(AgentKind::Codex),
            "cursor" | "cursor-agent" => Some(AgentKind::Cursor),
            "gemini" | "gemini-cli" => Some(AgentKind::Gemini),
            "qwen" | "qwen-code" => Some(AgentKind::Qwen),
            "opencode" => Some(AgentKind::OpenCode),
            _ => None,
        }
    }

    pub fn program(&self) -> &'static str {
        match self {
            AgentKind::Claude => "claude",
            AgentKind::Codex => "codex",
            // Cursor's CLI is `agent` (legacy alias `cursor-agent`); prefer
            // the unambiguous name on a shared PATH.
            AgentKind::Cursor => "cursor-agent",
            AgentKind::Gemini => "gemini",
            AgentKind::Qwen => "qwen",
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
            AgentKind::Cursor => (
                // Print mode; --force allows edits/commands that would
                // otherwise need approval (safe: disposable clone, gates decide).
                vec!["-p".to_string(), "--force".to_string(), prompt.to_string()],
                vec!["--version".to_string()],
            ),
            AgentKind::Gemini => (
                // Verified against @google/gemini-cli help (0.73.x): -p is
                // headless mode; yolo auto-approves in the disposable clone;
                // --skip-trust avoids the workspace-trust prompt headlessly.
                vec![
                    "-p".to_string(),
                    prompt.to_string(),
                    "--approval-mode".to_string(),
                    "yolo".to_string(),
                    "--skip-trust".to_string(),
                ],
                vec!["--version".to_string()],
            ),
            AgentKind::Qwen => (
                // Verified against @qwen-code/qwen-code help (0.29.x) with a
                // fake key: --auth-type openai is required non-interactively
                // and reads OPENAI_API_KEY against the DashScope endpoint.
                vec![
                    "-p".to_string(),
                    prompt.to_string(),
                    "--approval-mode".to_string(),
                    "yolo".to_string(),
                    "--auth-type".to_string(),
                    "openai".to_string(),
                ],
                vec!["--version".to_string()],
            ),
            AgentKind::OpenCode => (
                // --auto: auto-approve permissions in the disposable clone
                // (exists in opencode-ai 1.x; --standalone is v2-only and is
                // deliberately not used — per-run HOME isolation below gives
                // the same fresh-server guarantee on both majors).
                vec!["run".to_string(), "--auto".to_string(), prompt.to_string()],
                vec!["--version".to_string()],
            ),
        }
    }

    /// Whether this agent accepts a per-user connected credential.
    pub fn accepts_user_credential(&self) -> bool {
        matches!(
            self,
            AgentKind::Claude
                | AgentKind::Codex
                | AgentKind::Cursor
                | AgentKind::Gemini
                | AgentKind::Qwen
                | AgentKind::OpenCode
        )
    }

    /// Operator env var still required when there is no user credential.
    /// `None` means the run may proceed (a credential source exists).
    pub fn required_env(
        &self,
        cfg: &GatesConfig,
        has_user_credential: bool,
    ) -> Option<&'static str> {
        match self {
            AgentKind::Claude if !has_user_credential && cfg.anthropic_api_key.is_none() => {
                Some("ANTHROPIC_API_KEY")
            }
            AgentKind::Codex if !has_user_credential && cfg.openai_api_key.is_none() => {
                Some("OPENAI_API_KEY")
            }
            AgentKind::Cursor if !has_user_credential && cfg.cursor_api_key.is_none() => {
                Some("CURSOR_API_KEY")
            }
            AgentKind::Gemini if !has_user_credential && cfg.gemini_api_key.is_none() => {
                Some("GEMINI_API_KEY")
            }
            AgentKind::Qwen if !has_user_credential && cfg.openai_api_key.is_none() => {
                Some("OPENAI_API_KEY")
            }
            AgentKind::OpenCode
                if !has_user_credential
                    && cfg.anthropic_api_key.is_none()
                    && cfg.openai_api_key.is_none() =>
            {
                Some("ANTHROPIC_API_KEY or OPENAI_API_KEY")
            }
            _ => None,
        }
    }
}

/// Every credential-bearing env var an agent process must never inherit
/// ambiently. Each run removes all of these, then sets exactly its plan.
const CREDENTIAL_ENV_VARS: &[&str] = &[
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "CODEX_ACCESS_TOKEN",
    "CODEX_HOME",
    "CURSOR_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "DASHSCOPE_API_KEY",
    "DEEPSEEK_API_KEY",
    "OPENROUTER_API_KEY",
    "GROQ_API_KEY",
    "XAI_API_KEY",
    "MISTRAL_API_KEY",
    "MOONSHOT_API_KEY",
    "NVIDIA_API_KEY",
    "ZHIPU_API_KEY",
    "OPENCODE_API_KEY",
];

fn clear_credential_env(command: &mut tokio::process::Command) {
    for name in CREDENTIAL_ENV_VARS {
        command.env_remove(name);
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

/// The signed-in user's own connected credential for this run, forwarded by
/// the main Napier worker (which decrypted it server-side). `kind` is
/// `subscription` | `api_key`. Deliberately not `Serialize`d anywhere and
/// excluded from job records/responses: the value must never be echoed.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserCredential {
    pub kind: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunRequest {
    pub repository: String,
    pub clone_url: String,
    /// `claude` | `codex` | `cursor` | `opencode`
    pub agent: String,
    // skip_serializing: the parent struct derives Serialize, and a secret
    // must never gain a serialization path into jobs/responses/logs.
    #[serde(default, skip_serializing)]
    pub user_credential: Option<UserCredential>,
    /// Per-request clone credential minted by the main worker for the
    /// repo's workspace. Never serialized into jobs/responses/logs.
    #[serde(default, skip_serializing)]
    pub clone_token: Option<String>,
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
    /// Whose credential paid for this run: `user-subscription`,
    /// `user-api-key`, or `operator`. Never contains any secret material.
    pub credential_source: String,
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

/// The single credential plan applied to one run. Exactly one source of
/// truth per process: no ambient operator key may shadow a user's plan.
#[derive(Debug, Clone, PartialEq, Eq)]
enum CredentialPlan {
    /// User's Claude subscription OAuth token → CLAUDE_CODE_OAUTH_TOKEN.
    ClaudeOAuthToken(String),
    /// User's Anthropic API key → ANTHROPIC_API_KEY.
    ClaudeApiKey(String),
    /// User's Codex auth.json document → written to a temp CODEX_HOME.
    CodexAuthJson(String),
    /// User's Codex access token → staged via `codex login --with-access-token`.
    CodexAccessToken(String),
    /// User's OpenAI API key → staged via `codex login --with-api-key`.
    CodexApiKey(String),
    /// User's Cursor API key → CURSOR_API_KEY.
    CursorApiKey(String),
    /// User's Gemini API key → GEMINI_API_KEY.
    GeminiApiKey(String),
    /// User's Qwen/DashScope API key → OPENAI_API_KEY (--auth-type openai).
    QwenApiKey(String),
    /// User's OpenCode provider API key → that provider's env var in an
    /// isolated temp HOME (provider env names per models.dev).
    OpenCodeApiKey { provider: String, key: String },
    /// OpenCode's $0 models (big-pickle, muse-ember-1.1-free, hy4-flash-free,
    /// iceman-free, …): no key at all, rate-limited by OpenCode. Verified
    /// against the installed CLI with zero env keys configured.
    OpenCodeFree { model: String },
    /// User-chosen Anthropic-compatible endpoint (e.g. a free-tier
    /// gateway): ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN. The token is
    /// the user's own for their own endpoint — Napier provides no access.
    ClaudeCustomEndpoint { base_url: String, token: String },
    /// Codex on a local Ollama model (--oss): no key at all, runs on the
    /// sandbox host. Needs a large-context local model (Codex's request
    /// is ~85k tokens); reachability is preflighted before the run.
    CodexLocalOss { model: String },
    /// Operator keys from this server's env (existing behaviour).
    Operator,
}

impl CredentialPlan {
    fn source(&self) -> &'static str {
        match self {
            CredentialPlan::ClaudeOAuthToken(_)
            | CredentialPlan::CodexAuthJson(_)
            | CredentialPlan::CodexAccessToken(_) => "user-subscription",
            CredentialPlan::ClaudeApiKey(_)
            | CredentialPlan::CodexApiKey(_)
            | CredentialPlan::CursorApiKey(_)
            | CredentialPlan::GeminiApiKey(_)
            | CredentialPlan::QwenApiKey(_)
            | CredentialPlan::OpenCodeApiKey { .. } => "user-api-key",
            CredentialPlan::OpenCodeFree { .. } => "free",
            CredentialPlan::ClaudeCustomEndpoint { .. } => "custom-endpoint",
            CredentialPlan::CodexLocalOss { .. } => "free-local",
            CredentialPlan::Operator => "operator",
        }
    }

    /// Secret values that must never appear in any output we return.
    fn secret_values(&self, cfg: &GatesConfig) -> Vec<String> {
        fn push_secret(secrets: &mut Vec<String>, s: &str) {
            if s.len() >= 8 {
                secrets.push(s.to_string());
            }
        }
        let mut secrets: Vec<String> = Vec::new();
        match self {
            CredentialPlan::ClaudeOAuthToken(s)
            | CredentialPlan::ClaudeApiKey(s)
            | CredentialPlan::CodexAccessToken(s)
            | CredentialPlan::CodexApiKey(s)
            | CredentialPlan::CursorApiKey(s)
            | CredentialPlan::GeminiApiKey(s)
            | CredentialPlan::QwenApiKey(s) => push_secret(&mut secrets, s),
            CredentialPlan::OpenCodeApiKey { key, .. } => {
                push_secret(&mut secrets, key);
            }
            CredentialPlan::ClaudeCustomEndpoint { token, .. } => {
                push_secret(&mut secrets, token);
            }
            CredentialPlan::CodexAuthJson(s) => {
                push_secret(&mut secrets, s);
                // Also redact the individual tokens inside the document.
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(s) {
                    if let Some(t) = value["tokens"]["access_token"].as_str() {
                        push_secret(&mut secrets, t);
                    }
                    if let Some(t) = value["openai_api_key"].as_str() {
                        push_secret(&mut secrets, t);
                    }
                }
            }
            CredentialPlan::OpenCodeFree { .. }
            | CredentialPlan::CodexLocalOss { .. }
            | CredentialPlan::Operator => {}
        }
        for key in [
            &cfg.anthropic_api_key,
            &cfg.openai_api_key,
            &cfg.cursor_api_key,
            &cfg.gemini_api_key,
        ]
        .into_iter()
        .flatten()
        {
            push_secret(&mut secrets, key);
        }
        secrets
    }
}

/// Replace every secret occurrence in text agents/logs might echo back.
fn redact(text: &str, secrets: &[String]) -> String {
    let mut out = text.to_string();
    for secret in secrets {
        if !secret.is_empty() {
            out = out.replace(secret.as_str(), "[redacted]");
        }
    }
    out
}

fn bad_credential(message: impl Into<String>) -> (StatusCode, String) {
    (StatusCode::BAD_REQUEST, message.into())
}

fn single_token(value: &str, what: &str) -> Result<String, (StatusCode, String)> {
    let value = value.trim();
    if value.is_empty() {
        return Err(bad_credential(format!("{what} credential is empty")));
    }
    if value.len() > 8192 || value.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(bad_credential(format!(
            "{what} must be a single token/key with no whitespace"
        )));
    }
    Ok(value.to_string())
}

/// Codex auth.json must parse and carry a ChatGPT access token or an API key.
fn validate_codex_auth_json(value: &str) -> Result<String, (StatusCode, String)> {
    if value.len() > 64 * 1024 {
        return Err(bad_credential("Codex auth.json is too large"));
    }
    let parsed: serde_json::Value = serde_json::from_str(value)
        .map_err(|_| bad_credential("Codex subscription credential is neither an access token nor a valid auth.json document"))?;
    let has_token = parsed["tokens"]["access_token"]
        .as_str()
        .is_some_and(|s| !s.is_empty());
    let has_key = parsed["openai_api_key"]
        .as_str()
        .is_some_and(|s| !s.is_empty());
    if !has_token && !has_key {
        return Err(bad_credential(
            "Codex auth.json contains no access token — run `codex login` locally and copy the full ~/.codex/auth.json",
        ));
    }
    Ok(value.to_string())
}

/// OpenCode provider → the env var its provider package reads. Names are
/// the authoritative `env` fields from the models.dev catalog (the same
/// catalog OpenCode itself loads), for the providers Napier offers in UI.
fn opencode_provider_env(provider: &str) -> Option<&'static str> {
    Some(match provider {
        "anthropic" => "ANTHROPIC_API_KEY",
        "openai" => "OPENAI_API_KEY",
        "google" => "GOOGLE_GENERATIVE_AI_API_KEY",
        "deepseek" => "DEEPSEEK_API_KEY",
        "openrouter" => "OPENROUTER_API_KEY",
        "groq" => "GROQ_API_KEY",
        "xai" => "XAI_API_KEY",
        "mistral" => "MISTRAL_API_KEY",
        "moonshotai" => "MOONSHOT_API_KEY",
        "nvidia" => "NVIDIA_API_KEY",
        "alibaba" => "DASHSCOPE_API_KEY",
        "zai" => "ZHIPU_API_KEY",
        "opencode" => "OPENCODE_API_KEY",
        _ => return None,
    })
}

/// Validates a forwarded user credential against the agent and builds the
/// plan. Authoritative: the TypeScript side already validated before
/// storing, but this server never trusts a forwarded secret shape.
fn plan_user_credential(
    kind: AgentKind,
    credential: &UserCredential,
) -> Result<CredentialPlan, (StatusCode, String)> {
    let value = credential.value.trim();
    match (kind, credential.kind.trim().to_lowercase().as_str()) {
        (AgentKind::Claude, "subscription") => {
            Ok(CredentialPlan::ClaudeOAuthToken(single_token(value, "Claude subscription")?))
        }
        (AgentKind::Claude, "api_key") => {
            Ok(CredentialPlan::ClaudeApiKey(single_token(value, "Claude API key")?))
        }
        (AgentKind::Claude, "custom_endpoint") => {
            // Stored shape: {"baseUrl":"https://…","token":"…"}. The user's
            // own token for their own endpoint/gateway (free tiers exist).
            let parsed: serde_json::Value = serde_json::from_str(value).map_err(|_| {
                bad_credential(
                    "Custom endpoint credential must be JSON like {\"baseUrl\":\"https://…\",\"token\":\"…\"}",
                )
            })?;
            let base_url = parsed["baseUrl"]
                .as_str()
                .unwrap_or_default()
                .trim()
                .trim_end_matches('/')
                .to_string();
            let token = single_token(
                parsed["token"].as_str().unwrap_or_default().trim(),
                "Endpoint token",
            )?;
            let is_https = base_url.starts_with("https://");
            let is_loopback =
                base_url.starts_with("http://127.0.0.1") || base_url.starts_with("http://localhost");
            if !(is_https || is_loopback)
                || base_url.contains('@')
                || base_url.len() > 300
                || base_url.chars().any(|c| c.is_whitespace())
            {
                return Err(bad_credential(
                    "Custom endpoint baseUrl must be an https:// URL (http://127.0.0.1 or http://localhost allowed for local gateways) with no embedded credentials",
                ));
            }
            Ok(CredentialPlan::ClaudeCustomEndpoint { base_url, token })
        }
        (AgentKind::Codex, "subscription") => {
            if value.starts_with('{') {
                Ok(CredentialPlan::CodexAuthJson(validate_codex_auth_json(value)?))
            } else {
                Ok(CredentialPlan::CodexAccessToken(single_token(value, "Codex access token")?))
            }
        }
        (AgentKind::Codex, "api_key") => {
            Ok(CredentialPlan::CodexApiKey(single_token(value, "OpenAI API key")?))
        }
        (AgentKind::Codex, "free_local") => {
            // Local Ollama model on this host: no key, no payment. The
            // value is the model name (empty = default). Codex's request
            // is ~85k tokens, so the model needs a large context window
            // (see the Ollama preflight guidance).
            let model = if value.is_empty() {
                "llama3.1:8b-128k".to_string()
            } else {
                value.to_string()
            };
            let valid = model.len() <= 80
                && model
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_ascii_alphanumeric())
                && model
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'));
            if !valid {
                return Err(bad_credential(
                    "Free local model must be an Ollama model name like llama3.1:8b",
                ));
            }
            Ok(CredentialPlan::CodexLocalOss { model })
        }
        (AgentKind::Cursor, "api_key") => {
            Ok(CredentialPlan::CursorApiKey(single_token(value, "Cursor API key")?))
        }
        (AgentKind::Cursor, "subscription") => Err(bad_credential(
            "Cursor connects with an API key (Dashboard → API Keys); there is no Cursor subscription-token credential for headless runs",
        )),
        (AgentKind::Gemini, "api_key") => {
            Ok(CredentialPlan::GeminiApiKey(single_token(value, "Gemini API key")?))
        }
        (AgentKind::Gemini, "subscription") => Err(bad_credential(
            "Gemini CLI connects with an AI Studio API key for headless runs; Google-account OAuth login is interactive and cannot be pasted here",
        )),
        (AgentKind::Qwen, "api_key") => {
            Ok(CredentialPlan::QwenApiKey(single_token(value, "Qwen API key")?))
        }
        (AgentKind::Qwen, "subscription") => Err(bad_credential(
            "Qwen Code connects with a DashScope API key for headless runs; Qwen OAuth/subscription login is interactive and cannot be pasted here",
        )),
        (AgentKind::OpenCode, "api_key") => {
            // Stored shape: {"provider":"anthropic"|"openai","key":"..."}.
            // The provider decides which single env var the process receives.
            let parsed: serde_json::Value = serde_json::from_str(value).map_err(|_| {
                bad_credential(
                    "OpenCode credential must be a provider API key (choose Anthropic or OpenAI in Buildspace)",
                )
            })?;
            let provider = parsed["provider"]
                .as_str()
                .unwrap_or_default()
                .trim()
                .to_lowercase();
            if provider == "opencode-free" {
                // $0 OpenCode models need no key at all (verified against
                // the installed CLI with zero env keys configured). The
                // user picks which free model; ids are validated strictly
                // and the CLI itself errors honestly on unknown models.
                let model_raw = parsed["model"].as_str().unwrap_or_default().trim();
                let model = if model_raw.is_empty() {
                    "opencode/big-pickle".to_string()
                } else {
                    model_raw.to_string()
                };
                let valid = model.len() <= 80
                    && model.starts_with("opencode/")
                    && !model.contains("..")
                    && model
                        .strip_prefix("opencode/")
                        .is_some_and(|rest| {
                            rest.chars().next().is_some_and(|c| c.is_ascii_lowercase())
                                && rest.chars().all(|c| {
                                    c.is_ascii_lowercase()
                                        || c.is_ascii_digit()
                                        || matches!(c, '.' | '_' | '-')
                                })
                        });
                if !valid {
                    return Err(bad_credential(
                        "Free model must be an opencode/<model-id> from the free catalog",
                    ));
                }
                return Ok(CredentialPlan::OpenCodeFree { model });
            }
            if opencode_provider_env(&provider).is_none() {
                return Err(bad_credential(
                    "OpenCode provider is not one Napier offers (anthropic, openai, google, deepseek, openrouter, groq, xai, mistral, moonshotai, alibaba, zai, nvidia, opencode)",
                ));
            }
            let key = parsed["key"].as_str().unwrap_or_default();
            Ok(CredentialPlan::OpenCodeApiKey {
                provider,
                key: single_token(key, "OpenCode API key")?,
            })
        }
        (AgentKind::OpenCode, "subscription") => Err(bad_credential(
            "OpenCode connects with an Anthropic or OpenAI API key; subscription tokens cannot be used through OpenCode (Anthropic disallows Claude subscription use via third-party tools)",
        )),
        (_, other) => Err(bad_credential(format!(
            "credential kind must be subscription, api_key, free_local or custom_endpoint, got: {other}"
        ))),
    }
}

/// Stage a Codex credential into a throwaway CODEX_HOME via the documented
/// stdin login (`codex login --with-access-token` / `--with-api-key`), so
/// the secret travels on stdin — never argv — and a bad token fails here,
/// fast, instead of after a long agent session.
async fn stage_codex_login(
    flag: &str,
    secret: &str,
    codex_home: &Path,
    secrets: &[String],
) -> Result<(), (StatusCode, String)> {
    tokio::fs::create_dir_all(codex_home).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("codex home: {e}"),
        )
    })?;
    let mut command = sandbox::tokio_command("codex");
    command
        .args(["login", flag])
        .env("CODEX_HOME", codex_home)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    clear_credential_env(&mut command);
    // clear_credential_env removed CODEX_HOME too; restore it explicitly.
    command.env("CODEX_HOME", codex_home);
    let mut child = command.spawn().map_err(|e| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!("could not start codex login: {e}"),
        )
    })?;
    if let Some(mut stdin) = child.stdin.take() {
        use tokio::io::AsyncWriteExt;
        let _ = stdin.write_all(secret.as_bytes()).await;
        let _ = stdin.write_all(b"\n").await;
        let _ = stdin.flush().await;
    }
    let output = tokio::time::timeout(Duration::from_secs(120), child.wait_with_output())
        .await
        .map_err(|_| {
            (
                StatusCode::GATEWAY_TIMEOUT,
                "codex login timed out".to_string(),
            )
        })?
        .map_err(|e| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                format!("codex login failed to run: {e}"),
            )
        })?;
    if !output.status.success() {
        let detail = redact(
            &format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            ),
            secrets,
        );
        return Err((
            StatusCode::UNAUTHORIZED,
            format!(
                "Codex rejected the connected credential (codex login {flag} failed): {}",
                tail(&detail, 500)
            ),
        ));
    }
    Ok(())
}

async fn write_codex_auth_json(
    content: &str,
    codex_home: &Path,
) -> Result<(), (StatusCode, String)> {
    tokio::fs::create_dir_all(codex_home).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("codex home: {e}"),
        )
    })?;
    let path = codex_home.join("auth.json");
    tokio::fs::write(&path, content).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("write auth.json: {e}"),
        )
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tokio::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).await;
    }
    Ok(())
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
        sandbox::tokio_command(program).args(version_args).output(),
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
                "{program} binary not found on this server ({e}) — install it on this host (npm install -g @anthropic-ai/claude-code / @openai/codex / @google/gemini-cli / @qwen-code/qwen-code / opencode-ai; Cursor: Docker mode, or curl https://cursor.com/install | bash on Linux)"
            ),
        )),
        Err(_) => Err((
            StatusCode::GATEWAY_TIMEOUT,
            format!("{program} --version timed out"),
        )),
    }
}

/// Preflight for the free-local Codex plan: Ollama must be reachable on
/// this host and carry the requested model. Guidance is exact — a
/// missing local model is a setup step, never a vague failure.
async fn ensure_local_ollama(model: &str) -> Result<(), (StatusCode, String)> {
    let host = std::env::var("OLLAMA_HOST")
        .ok()
        .map(|v| {
            v.trim()
                .trim_start_matches("https://")
                .trim_start_matches("http://")
                .trim_end_matches('/')
                .to_string()
        })
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "127.0.0.1:11434".to_string());
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("ollama client: {e}"),
            )
        })?;
    let resp = client.get(format!("http://{host}/api/tags")).send().await.map_err(|_| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "Local Ollama is not reachable at {host} — install/run it on the sandbox host (winget install Ollama.Ollama), pull a large-context model (ollama pull {model}), then retry"
            ),
        )
    })?;
    if !resp.status().is_success() {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            format!("Ollama at {host} answered HTTP {}", resp.status()),
        ));
    }
    let value: serde_json::Value = resp.json().await.unwrap_or_default();
    let present = value["models"].as_array().is_some_and(|models| {
        models
            .iter()
            .any(|m| m["name"].as_str() == Some(model) || m["model"].as_str() == Some(model))
    });
    if !present {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "Ollama model '{model}' is not pulled on this host — run: ollama pull {model}. Codex sends ~85k-token requests, so the model needs a large context (create a variant with PARAMETER num_ctx 131072 in its Modelfile)"
            ),
        ));
    }
    Ok(())
}

/// Request for a one-shot free-model completion (no user credential, no
/// operator key): used by the web worker as the keyless fallback for chat /
/// Virtual Code Lab generation via OpenCode's $0 models.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeGenRequest {
    #[serde(default)]
    pub system: String,
    pub prompt: String,
}

/// Extracts the model's answer text from `opencode run` formatted output:
/// strips ANSI, drops the "> build · <model>" header line opencode prints.
pub fn clean_free_answer(raw: &str) -> String {
    let text = crate::claude_bridge::strip_ansi(raw);
    let mut lines: Vec<&str> = text.lines().collect();
    while lines
        .first()
        .is_some_and(|l| l.trim().is_empty() || l.trim_start().starts_with("> build"))
    {
        lines.remove(0);
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    lines.join("\n").trim().to_string()
}

/// Choose which free model a run should actually pin: the requested one
/// when the installed CLI still offers it, otherwise the always-present
/// `opencode/big-pickle`, otherwise the first live `opencode/*` model.
/// Free catalogs churn (models retire/rename between CLI releases);
/// a stale pick must degrade to a working model, never dead-end a run
/// with a "model not found" CLI error.
fn pick_live_free_model(requested: &str, live: &[String]) -> String {
    if live.iter().any(|m| m == requested) {
        return requested.to_string();
    }
    if live.iter().any(|m| m == "opencode/big-pickle") {
        return "opencode/big-pickle".to_string();
    }
    live.first().cloned().unwrap_or_else(|| requested.to_string())
}

/// Ask the installed CLI which `opencode/*` models it currently offers
/// (`opencode models opencode`, isolated fresh HOME like every other
/// OpenCode run here). Best-effort: any failure returns None and the
/// caller keeps the requested model (the CLI remains the final judge).
async fn live_opencode_models() -> Option<Vec<String>> {
    let root = crate::unique_temp_dir("napier-oc-models");
    let home = root.join("home");
    for sub in ["data", "config", "cache"] {
        tokio::fs::create_dir_all(home.join(sub)).await.ok()?;
    }
    tokio::fs::create_dir_all(&root).await.ok()?;
    let mut command = sandbox::tokio_command("opencode");
    command
        .args(["models", "opencode"])
        .env("HOME", &home)
        .env("XDG_DATA_HOME", home.join("data"))
        .env("XDG_CONFIG_HOME", home.join("config"))
        .env("XDG_CACHE_HOME", home.join("cache"));
    clear_credential_env(&mut command);
    let output = tokio::time::timeout(Duration::from_secs(60), command.output())
        .await
        .ok()?
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout).to_string();
    let _ = tokio::fs::remove_dir_all(&root).await;
    let models: Vec<String> = text
        .lines()
        .map(|l| crate::claude_bridge::strip_ansi(l.trim()))
        .filter_map(|l| {
            let l = l.trim().to_string();
            l.starts_with("opencode/").then_some(l)
        })
        .collect();
    (!models.is_empty()).then_some(models)
}

/// Runs OpenCode's free tier (`opencode/big-pickle`) headlessly with NO
/// credential in the environment. The CLI's free models answer keyless
/// (verified locally against the installed CLI); the direct Zen API
/// refuses anonymous server-IP calls, which is why this goes through the
/// CLI like a real OpenCode user. Free quota is OpenCode's, shared by
/// this machine's egress — exhaustion surfaces as an honest 429.
pub async fn run_free_generation(req: FreeGenRequest) -> Result<String, (StatusCode, String)> {
    let system = req.system.trim();
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            "prompt must not be empty".to_string(),
        ));
    }
    if prompt.len() + system.len() > 64 * 1024 {
        return Err((
            StatusCode::BAD_REQUEST,
            "free generation request is too large".to_string(),
        ));
    }
    check_agent_binary("opencode", &["--version".to_string()]).await?;

    let root = crate::unique_temp_dir("napier-freegen");
    let work = root.join("work");
    let home = root.join("home");
    let result = async {
        for sub in ["data", "config", "cache"] {
            tokio::fs::create_dir_all(home.join(sub))
                .await
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("freegen home: {e}")))?;
        }
        tokio::fs::create_dir_all(&work)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("freegen workdir: {e}")))?;

        let combined = if system.is_empty() {
            prompt.to_string()
        } else {
            format!("{system}\n\n{prompt}")
        };
        let mut command = sandbox::tokio_command("opencode");
        command
            .current_dir(&work)
            .args(["run", "--auto", "--model", "opencode/big-pickle"])
            .arg(&combined)
            .env("HOME", &home)
            .env("XDG_DATA_HOME", home.join("data"))
            .env("XDG_CONFIG_HOME", home.join("config"))
            .env("XDG_CACHE_HOME", home.join("cache"));
        // No credential env survives: free models are the point.
        clear_credential_env(&mut command);

        let output = tokio::time::timeout(Duration::from_secs(240), command.output())
            .await
            .map_err(|_| (StatusCode::GATEWAY_TIMEOUT, "free generation timed out".to_string()))?
            .map_err(|e| {
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    format!("could not start opencode: {e}"),
                )
            })?;

        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        let combined_out = format!("{stdout}\n{stderr}");
        if combined_out.contains("FreeUsageLimitError")
            || combined_out.contains("Free usage limit")
        {
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                "OpenCode free limit reached for this server — connect a provider key in API Settings, or retry later".to_string(),
            ));
        }
        if !output.status.success() {
            return Err((
                StatusCode::BAD_GATEWAY,
                format!(
                    "free generation failed: {}",
                    tail(&crate::claude_bridge::strip_ansi(&combined_out), 500)
                ),
            ));
        }
        let answer = clean_free_answer(&stdout);
        if answer.is_empty() {
            return Err((
                StatusCode::BAD_GATEWAY,
                "free generation returned no text".to_string(),
            ));
        }
        Ok(answer)
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&root).await;
    result
}

/// Run one agent session end to end on a disposable clone.
pub async fn run_agent(
    req: AgentRunRequest,
    cfg: &GatesConfig,
) -> Result<AgentRunResponse, (StatusCode, String)> {
    let kind = AgentKind::parse(&req.agent).ok_or((
        StatusCode::BAD_REQUEST,
        "agent must be one of: claude, codex, cursor, gemini, qwen, opencode".to_string(),
    ))?;
    validate_clone_url(&req.clone_url)?;
    if req.prompt.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            "prompt must not be empty".to_string(),
        ));
    }
    // Resolve the credential plan up front: the user's own connected
    // credential when forwarded, otherwise the operator key. A malformed
    // user credential is a 400 here, never a silent operator fallback.
    let mut plan = match &req.user_credential {
        Some(credential) => plan_user_credential(kind, credential)?,
        None => CredentialPlan::Operator,
    };
    // Free OpenCode models retire/rename between CLI releases: verify the
    // requested pick against the installed CLI and fall back to a live
    // model instead of failing the run with "model not found".
    if let CredentialPlan::OpenCodeFree { model } = &mut plan {
        if let Some(live) = live_opencode_models().await {
            let resolved = pick_live_free_model(model, &live);
            if resolved != *model {
                eprintln!(
                    "[napier-agent] free model {model} is not offered by the installed CLI; falling back to {resolved}"
                );
                *model = resolved;
            }
        }
    }
    let has_user_credential = !matches!(plan, CredentialPlan::Operator);
    if let Some(env_name) = kind.required_env(cfg, has_user_credential) {
        let guidance = if kind.accepts_user_credential() {
            format!(
                "No credential for {agent_name}: connect your own in Buildspace (your Claude/Codex/Cursor plan), or set {env_name} in the sandbox server environment (local .env / Docker env)",
                agent_name = req.agent
            )
        } else {
            format!(
                "{env_name} is not configured on this server — set it in the sandbox server environment (local .env / Docker env)"
            )
        };
        return Err((StatusCode::SERVICE_UNAVAILABLE, guidance));
    }
    let (_, version_args) = kind.command("probe");
    check_agent_binary(kind.program(), &version_args).await?;
    if let CredentialPlan::CodexLocalOss { model } = &plan {
        ensure_local_ollama(model).await?;
    }

    let root = unique_temp_dir("napier-agent");
    let repo = root.join("repo");
    let worktrees = root.join("worktrees");
    let result = run_agent_inner(&req, kind, cfg, &plan, &root, &repo, &worktrees).await;
    let _ = tokio::fs::remove_dir_all(&root).await;
    result
}

async fn run_agent_inner(
    req: &AgentRunRequest,
    kind: AgentKind,
    cfg: &GatesConfig,
    plan: &CredentialPlan,
    root: &Path,
    repo: &Path,
    worktrees: &Path,
) -> Result<AgentRunResponse, (StatusCode, String)> {
    let secrets = plan.secret_values(cfg);
    tokio::fs::create_dir_all(root)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("temp dir: {e}")))?;
    let tokens = crate::clone_token_candidates(req.clone_token.as_deref(), cfg);
    crate::clone_repository(&req.clone_url, &tokens, &repo, 1)
        .await
        .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e))?;

    // Stage Codex credentials into a throwaway CODEX_HOME inside this run's
    // temp root (deleted with the run). A rejected credential fails here.
    let codex_home = root.join("codex-home");
    match plan {
        CredentialPlan::CodexAuthJson(content) => {
            write_codex_auth_json(content, &codex_home).await?;
        }
        CredentialPlan::CodexAccessToken(token) => {
            stage_codex_login("--with-access-token", token, &codex_home, &secrets).await?;
        }
        CredentialPlan::CodexApiKey(key) => {
            stage_codex_login("--with-api-key", key, &codex_home, &secrets).await?;
        }
        CredentialPlan::CodexLocalOss { .. } => {
            // No login to stage: --oss talks to the host's Ollama directly.
            tokio::fs::create_dir_all(&codex_home).await.map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("codex home: {e}"),
                )
            })?;
        }
        _ => {}
    }

    let prompt = build_agent_prompt(req);
    let (mut agent_args, _) = kind.command(&prompt);
    if let CredentialPlan::OpenCodeFree { model } = plan {
        // $0 tier: pin the user's chosen free model explicitly (verified
        // against opencode-ai 1.19.6 with zero keys configured).
        agent_args = vec![
            "run".to_string(),
            "--auto".to_string(),
            "--model".to_string(),
            model.clone(),
            prompt.clone(),
        ];
    }
    if let CredentialPlan::CodexLocalOss { model } = plan {
        // Free local tier: Codex OSS mode against the host's Ollama. No
        // key exists anywhere in this path (verified flags on codex
        // 0.178: exec --oss --local-provider ollama -m <model>).
        agent_args = vec![
            "exec".to_string(),
            "--oss".to_string(),
            "--local-provider".to_string(),
            "ollama".to_string(),
            "-m".to_string(),
            model.clone(),
            prompt.clone(),
        ];
    }
    let mut command = sandbox::tokio_command(kind.program());
    command.current_dir(repo).args(&agent_args);
    // No ambient credential survives into the agent process; the plan below
    // is the only credential source. (Claude `-p` prefers ANTHROPIC_API_KEY
    // over a subscription token, so this ordering is load-bearing.)
    clear_credential_env(&mut command);
    // OpenCode isolates per run: fresh HOME + XDG dirs mean a fresh
    // server/config/state, so one user's provider key can never leak into
    // (or be shadowed by) a shared background service from another run.
    // (Verified against opencode-ai 1.19.6 with a fake key: it auto-selects
    // the env provider's model and fails on the bad key — no free fallback.)
    let opencode_home = root.join("opencode-home");
    if kind == AgentKind::OpenCode {
        for sub in ["data", "config", "cache"] {
            tokio::fs::create_dir_all(opencode_home.join(sub))
                .await
                .map_err(|e| {
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("opencode home: {e}"),
                    )
                })?;
        }
        command.env("HOME", &opencode_home);
        command.env("XDG_DATA_HOME", opencode_home.join("data"));
        command.env("XDG_CONFIG_HOME", opencode_home.join("config"));
        command.env("XDG_CACHE_HOME", opencode_home.join("cache"));
        // OPENCODE_DISABLE_FREE_MODELS is set per-arm below for KEYED runs
        // only (a bad user key must fail, not silently fall back to free
        // models while reporting the user's credential). Free runs skip it.
    }
    match plan {
        CredentialPlan::ClaudeOAuthToken(token) => {
            command.env("CLAUDE_CODE_OAUTH_TOKEN", token);
        }
        CredentialPlan::ClaudeApiKey(key) => {
            command.env("ANTHROPIC_API_KEY", key);
        }
        CredentialPlan::ClaudeCustomEndpoint { base_url, token } => {
            command.env("ANTHROPIC_BASE_URL", base_url);
            command.env("ANTHROPIC_AUTH_TOKEN", token);
        }
        CredentialPlan::CodexLocalOss { .. } => {
            command.env("CODEX_HOME", &codex_home);
        }
        CredentialPlan::CodexAuthJson(_)
        | CredentialPlan::CodexAccessToken(_)
        | CredentialPlan::CodexApiKey(_) => {
            command.env("CODEX_HOME", &codex_home);
        }
        CredentialPlan::CursorApiKey(key) => {
            command.env("CURSOR_API_KEY", key);
        }
        CredentialPlan::GeminiApiKey(key) => {
            command.env("GEMINI_API_KEY", key);
        }
        CredentialPlan::QwenApiKey(key) => {
            // --auth-type openai reads OPENAI_API_KEY (the DashScope key).
            command.env("OPENAI_API_KEY", key);
            command.env("QWEN_CODE_SUPPRESS_YOLO_WARNING", "1");
        }
        CredentialPlan::OpenCodeFree { .. } => {
            // No key anywhere: the $0 models need none (rate-limited by
            // OpenCode). HOME/XDG isolation above keeps this run's free
            // session separate from every keyed run.
        }
        CredentialPlan::OpenCodeApiKey { provider, key } => {
            command.env("OPENCODE_DISABLE_FREE_MODELS", "1");
            let env_var = opencode_provider_env(provider).unwrap_or("ANTHROPIC_API_KEY");
            command.env(env_var, key);
            if provider == "google" {
                // models.dev lists GEMINI_API_KEY as an alternate google env.
                command.env("GEMINI_API_KEY", key);
            }
        }
        CredentialPlan::Operator => {
            if let Some(key) = &cfg.anthropic_api_key {
                command.env("ANTHROPIC_API_KEY", key);
            }
            if let Some(key) = &cfg.openai_api_key {
                command.env("OPENAI_API_KEY", key);
                // Codex exec reads its API key from CODEX_API_KEY.
                command.env("CODEX_API_KEY", key);
            }
            if let Some(key) = &cfg.cursor_api_key {
                command.env("CURSOR_API_KEY", key);
            }
            if let Some(key) = &cfg.gemini_api_key {
                command.env("GEMINI_API_KEY", key);
            }
            if kind == AgentKind::Qwen {
                command.env("QWEN_CODE_SUPPRESS_YOLO_WARNING", "1");
            }
            if kind == AgentKind::OpenCode {
                command.env("OPENCODE_DISABLE_FREE_MODELS", "1");
            }
        }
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
        &redact(
            &format!(
                "{}{}",
                String::from_utf8_lossy(&agent_output.stdout),
                String::from_utf8_lossy(&agent_output.stderr)
            ),
            &secrets,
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
            credential_source: plan.source().to_string(),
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
        credential_source: plan.source().to_string(),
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
                output_tail: redact(&r.output_tail, &secrets),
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
            anthropic_api_key: Some("sk-test-operator".to_string()),
            openai_api_key: None,
            cursor_api_key: None,
            gemini_api_key: None,
        }
    }

    fn cred(kind: &str, value: &str) -> UserCredential {
        UserCredential {
            kind: kind.to_string(),
            value: value.to_string(),
        }
    }

    fn sample_req() -> AgentRunRequest {
        AgentRunRequest {
            repository: "example/repo".to_string(),
            clone_url: "https://github.com/example/repo".to_string(),
            agent: "claude".to_string(),
            user_credential: None,
            clone_token: None,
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
        let (args, _) = AgentKind::Cursor.command("do it");
        assert_eq!(args, vec!["-p", "--force", "do it"]);
        assert_eq!(AgentKind::Cursor.program(), "cursor-agent");
        assert_eq!(AgentKind::parse("cursor-agent"), Some(AgentKind::Cursor));
        let (args, _) = AgentKind::OpenCode.command("do it");
        assert_eq!(args, vec!["run", "--auto", "do it"]);
        // Gemini / Qwen headless shapes verified against their --help output.
        let (args, _) = AgentKind::Gemini.command("do it");
        assert_eq!(
            args,
            vec!["-p", "do it", "--approval-mode", "yolo", "--skip-trust"]
        );
        assert_eq!(AgentKind::Gemini.program(), "gemini");
        let (args, _) = AgentKind::Qwen.command("do it");
        assert_eq!(
            args,
            vec![
                "-p",
                "do it",
                "--approval-mode",
                "yolo",
                "--auth-type",
                "openai"
            ]
        );
        assert_eq!(AgentKind::Qwen.program(), "qwen");
        assert_eq!(AgentKind::parse("gemini-cli"), Some(AgentKind::Gemini));
        assert_eq!(AgentKind::parse("qwen-code"), Some(AgentKind::Qwen));
    }

    #[test]
    fn claude_custom_endpoint_plan_validates_url_and_token() {
        let good = r#"{"baseUrl":"https://gateway.example.com/api","token":"free-token-123"}"#;
        let plan = plan_user_credential(AgentKind::Claude, &cred("custom_endpoint", good))
            .expect("valid custom endpoint");
        assert!(matches!(plan, CredentialPlan::ClaudeCustomEndpoint { .. }));
        assert_eq!(plan.source(), "custom-endpoint");
        // http only for loopback gateways; credentials-in-URL rejected.
        for bad in [
            r#"{"baseUrl":"http://gateway.example.com","token":"tok-123456"}"#,
            r#"{"baseUrl":"https://user:pw@gateway.example.com","token":"tok-123456"}"#,
            r#"{"baseUrl":"https://gateway.example.com","token":"has spaces"}"#,
            r#"{"baseUrl":"https://gateway.example.com"}"#,
            "not-json",
        ] {
            assert!(
                plan_user_credential(AgentKind::Claude, &cred("custom_endpoint", bad)).is_err(),
                "must reject: {bad}"
            );
        }
        let local = r#"{"baseUrl":"http://127.0.0.1:8080/v1","token":"local-token-1"}"#;
        assert!(
            plan_user_credential(AgentKind::Claude, &cred("custom_endpoint", local)).is_ok(),
            "loopback http gateway allowed"
        );
        // Wrong agent for the kind is a clean 400, never coercion.
        assert!(plan_user_credential(AgentKind::Codex, &cred("custom_endpoint", good)).is_err());
    }

    #[test]
    fn codex_free_local_plan_defaults_and_validates_model() {
        let plan = plan_user_credential(AgentKind::Codex, &cred("free_local", ""))
            .expect("empty defaults to the local model");
        assert!(matches!(plan, CredentialPlan::CodexLocalOss { .. }));
        assert_eq!(plan.source(), "free-local");
        let named = plan_user_credential(AgentKind::Codex, &cred("free_local", "qwen3:8b-32k"))
            .expect("named local model");
        assert!(matches!(
            named,
            CredentialPlan::CodexLocalOss { model } if model == "qwen3:8b-32k"
        ));
        for bad in ["../evil", "model with spaces", "-leading-dash"] {
            assert!(
                plan_user_credential(AgentKind::Codex, &cred("free_local", bad)).is_err(),
                "must reject model: {bad}"
            );
        }
        assert!(
            plan_user_credential(AgentKind::Claude, &cred("free_local", "llama3.1:8b")).is_err(),
            "free_local is Codex-only"
        );
    }

    #[test]
    fn free_answer_extraction_drops_header_and_ansi() {
        let raw = "\u{1b}[36m> build · big-pickle\u{1b}[0m\n\nconst x = 1;\n";
        assert_eq!(clean_free_answer(raw), "const x = 1;");
        assert_eq!(clean_free_answer("\n\nhello\n\n"), "hello");
        assert_eq!(clean_free_answer("  \n"), "");
    }

    #[test]
    fn stale_free_model_falls_back_to_a_live_one() {
        let live = vec![
            "opencode/big-pickle".to_string(),
            "opencode/hy4-flash-free".to_string(),
        ];
        // Still offered -> kept.
        assert_eq!(
            pick_live_free_model("opencode/hy4-flash-free", &live),
            "opencode/hy4-flash-free"
        );
        // Retired pick -> big-pickle.
        assert_eq!(
            pick_live_free_model("opencode/glm-5-free", &live),
            "opencode/big-pickle"
        );
        // No big-pickle live -> first live model; empty list -> requested.
        assert_eq!(
            pick_live_free_model("opencode/glm-5-free", &live[1..]),
            "opencode/hy4-flash-free"
        );
        assert_eq!(
            pick_live_free_model("opencode/glm-5-free", &[]),
            "opencode/glm-5-free"
        );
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
            AgentKind::Claude.required_env(&no_key, false),
            Some("ANTHROPIC_API_KEY")
        );
        // A connected user credential satisfies the requirement on its own…
        assert_eq!(AgentKind::Claude.required_env(&no_key, true), None);
        assert_eq!(
            AgentKind::Codex.required_env(&cfg(), false),
            Some("OPENAI_API_KEY")
        );
        assert_eq!(AgentKind::Codex.required_env(&cfg(), true), None);
        assert_eq!(
            AgentKind::Cursor.required_env(&cfg(), false),
            Some("CURSOR_API_KEY")
        );
        assert_eq!(AgentKind::Claude.required_env(&cfg(), false), None);
        // OpenCode: a connected user key satisfies it without operator keys…
        let mut no_operator = cfg();
        no_operator.anthropic_api_key = None;
        assert_eq!(
            AgentKind::OpenCode.required_env(&no_operator, false),
            Some("ANTHROPIC_API_KEY or OPENAI_API_KEY")
        );
        assert_eq!(AgentKind::OpenCode.required_env(&no_operator, true), None);
    }

    #[test]
    fn user_credential_plans_map_to_the_right_env() {
        // Claude subscription → OAuth token plan (the API key must not shadow it).
        let plan = plan_user_credential(
            AgentKind::Claude,
            &cred("subscription", "sk-ant-oat01-token-value"),
        )
        .unwrap();
        assert!(matches!(plan, CredentialPlan::ClaudeOAuthToken(_)));
        assert_eq!(plan.source(), "user-subscription");
        // Claude API key.
        let plan =
            plan_user_credential(AgentKind::Claude, &cred("api_key", "sk-ant-api-value")).unwrap();
        assert!(matches!(plan, CredentialPlan::ClaudeApiKey(_)));
        assert_eq!(plan.source(), "user-api-key");
        // Codex: access token vs auth.json vs API key are distinct plans.
        let plan = plan_user_credential(
            AgentKind::Codex,
            &cred("subscription", "access-token-value"),
        )
        .unwrap();
        assert!(matches!(plan, CredentialPlan::CodexAccessToken(_)));
        let auth_json = r#"{"auth_mode":"chatgpt","tokens":{"access_token":"tok-1234567890"}}"#;
        let plan =
            plan_user_credential(AgentKind::Codex, &cred("subscription", auth_json)).unwrap();
        assert!(matches!(plan, CredentialPlan::CodexAuthJson(_)));
        let plan =
            plan_user_credential(AgentKind::Codex, &cred("api_key", "sk-openai-value")).unwrap();
        assert!(matches!(plan, CredentialPlan::CodexApiKey(_)));
        // Cursor: API key only.
        let plan =
            plan_user_credential(AgentKind::Cursor, &cred("api_key", "cursor-key-value")).unwrap();
        assert!(matches!(plan, CredentialPlan::CursorApiKey(_)));
        assert!(
            plan_user_credential(AgentKind::Cursor, &cred("subscription", "cursor-key-value"))
                .is_err()
        );
        // Malformed credentials and wrong kinds are rejected, never coerced.
        assert!(
            plan_user_credential(AgentKind::Claude, &cred("subscription", "has spaces in it"))
                .is_err()
        );
        assert!(plan_user_credential(
            AgentKind::Claude,
            &cred("refresh_token", "some-token-value")
        )
        .is_err());
        assert!(
            plan_user_credential(AgentKind::Codex, &cred("subscription", r#"{"nope":1}"#)).is_err()
        );
        // OpenCode: provider API key JSON → OpenCodeApiKey plan.
        let plan = plan_user_credential(
            AgentKind::OpenCode,
            &cred(
                "api_key",
                r#"{"provider":"anthropic","key":"sk-ant-api-value"}"#,
            ),
        )
        .unwrap();
        match &plan {
            CredentialPlan::OpenCodeApiKey { provider, key } => {
                assert_eq!(provider, "anthropic");
                assert_eq!(key, "sk-ant-api-value");
            }
            other => panic!("expected OpenCodeApiKey, got {other:?}"),
        }
        assert_eq!(plan.source(), "user-api-key");
        let plan = plan_user_credential(
            AgentKind::OpenCode,
            &cred(
                "api_key",
                r#"{"provider":"openai","key":"sk-openai-value"}"#,
            ),
        )
        .unwrap();
        assert!(matches!(plan, CredentialPlan::OpenCodeApiKey { .. }));
        // …but a bare key, an unknown provider, and subscription tokens are
        // rejected — OpenCode subscription use is disallowed by Anthropic.
        assert!(
            plan_user_credential(AgentKind::OpenCode, &cred("api_key", "sk-some-value-here"))
                .is_err()
        );
        // Every offered provider maps to its models.dev env var (google is
        // valid now); a provider outside the offered set is rejected.
        for provider in [
            "google",
            "deepseek",
            "openrouter",
            "groq",
            "xai",
            "mistral",
            "moonshotai",
            "alibaba",
            "zai",
            "opencode",
        ] {
            let cred_json = format!(r#"{{"provider":"{provider}","key":"sk-{provider}-value"}}"#);
            assert!(
                plan_user_credential(AgentKind::OpenCode, &cred("api_key", &cred_json)).is_ok(),
                "provider {provider} should be offered"
            );
            assert!(opencode_provider_env(provider).is_some());
        }
        assert!(plan_user_credential(
            AgentKind::OpenCode,
            &cred(
                "api_key",
                r#"{"provider":"nowhere-ai","key":"sk-nowhere-value"}"#
            )
        )
        .is_err());
        // Gemini / Qwen: API key plans; subscription kinds rejected honestly.
        let plan = plan_user_credential(AgentKind::Gemini, &cred("api_key", "gemini-key-value-1"))
            .unwrap();
        assert!(matches!(plan, CredentialPlan::GeminiApiKey(_)));
        assert!(plan_user_credential(
            AgentKind::Gemini,
            &cred("subscription", "gemini-key-value-1")
        )
        .is_err());
        let plan =
            plan_user_credential(AgentKind::Qwen, &cred("api_key", "dashscope-key-value")).unwrap();
        assert!(matches!(plan, CredentialPlan::QwenApiKey(_)));
        assert!(plan_user_credential(
            AgentKind::Qwen,
            &cred("subscription", "dashscope-key-value")
        )
        .is_err());
        assert!(plan_user_credential(
            AgentKind::OpenCode,
            &cred(
                "subscription",
                r#"{"provider":"anthropic","key":"sk-ant-api-value"}"#
            )
        )
        .is_err());
        // OpenCode Free: no key at all, source reports "free" (never a
        // user's credential, never the operator's).
        let plan = plan_user_credential(
            AgentKind::OpenCode,
            &cred("api_key", r#"{"provider":"opencode-free","key":""}"#),
        )
        .unwrap();
        assert!(matches!(plan, CredentialPlan::OpenCodeFree { .. }));
        assert_eq!(plan.source(), "free");
        // A chosen free model rides along; traversal/other-provider ids fail.
        let plan = plan_user_credential(
            AgentKind::OpenCode,
            &cred(
                "api_key",
                r#"{"provider":"opencode-free","key":"","model":"opencode/muse-ember-1.1-free"}"#,
            ),
        )
        .unwrap();
        match &plan {
            CredentialPlan::OpenCodeFree { model } => {
                assert_eq!(model, "opencode/muse-ember-1.1-free");
            }
            other => panic!("expected OpenCodeFree, got {other:?}"),
        }
        assert!(plan_user_credential(
            AgentKind::OpenCode,
            &cred(
                "api_key",
                r#"{"provider":"opencode-free","key":"","model":"opencode/../etc"}"#
            )
        )
        .is_err());
        assert!(plan_user_credential(
            AgentKind::OpenCode,
            &cred(
                "api_key",
                r#"{"provider":"opencode-free","key":"","model":"anthropic/claude-sonnet"}"#
            )
        )
        .is_err());
    }

    #[test]
    fn secrets_are_redacted_from_agent_output() {
        let plan = CredentialPlan::CodexAuthJson(
            r#"{"tokens":{"access_token":"super-secret-token-value"}}"#.to_string(),
        );
        let secrets = plan.secret_values(&cfg());
        let out = redact(
            "leaked super-secret-token-value and sk-test-operator ok",
            &secrets,
        );
        assert!(!out.contains("super-secret-token-value"), "got: {out}");
        assert!(
            !out.contains("sk-test-operator"),
            "operator key must redact too: {out}"
        );
        assert!(out.contains("[redacted]"));
    }

    #[tokio::test]
    async fn cursor_without_any_credential_fails_closed_naming_cursor_key() {
        let mut req = sample_req();
        req.agent = "cursor".to_string();
        let err = run_agent(req, &cfg()).await.expect_err("must fail closed");
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(err.1.contains("CURSOR_API_KEY"), "got: {}", err.1);
        assert!(
            err.1.contains("Buildspace"),
            "must point at connecting: {}",
            err.1
        );
    }

    #[tokio::test]
    async fn malformed_user_credential_is_400_not_operator_fallback() {
        let mut req = sample_req();
        req.user_credential = Some(cred("subscription", "has spaces"));
        let err = run_agent(req, &cfg()).await.expect_err("must fail closed");
        assert_eq!(err.0, StatusCode::BAD_REQUEST);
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
