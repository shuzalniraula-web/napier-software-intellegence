//! Native Cursor control plane: per-user isolated workspaces with a
//! persistent Cursor login, the official `cursor-agent` CLI driven over a
//! PTY, and WebSocket streaming to the Napier web UI. Mirrors the Claude
//! bridge (`claude_bridge`) so both share the ticket scheme, event-file
//! tailer, index builder, and workspace conventions.
//!
//! Honest mechanics (from Cursor's official CLI docs):
//! - The CLI runs UNMODIFIED. Napier never asks for, stores, or proxies a
//!   Cursor API key on this path — the user signs in with their own Cursor
//!   subscription in the browser.
//! - Headless login: `cursor-agent login` with `NO_OPEN_BROWSER=1` prints a
//!   `https://cursor.com/loginDeepControl?…` URL and waits for approval.
//!   There is no code to paste back; approving in the browser completes it.
//! - Auth state is read back with `cursor-agent status --format json`.
//! - Login persists under the per-user HOME (`~/.config/cursor/auth.json`
//!   on Linux file-backed installs), so it survives reconnects for the
//!   machine's lifetime (point CLAUDE_WORKSPACES_DIR at a volume for
//!   persistence across deploys).
//! - Data dir is pinned per user via CURSOR_DATA_DIR — otherwise the CLI
//!   would share `/opt/cursor` across every user on the machine.

use crate::claude_bridge::{api_err, build_index, strip_ansi, verify_ticket, workspaces_base};
use crate::{run_git, validate_clone_url, GatesConfig};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use portable_pty::{CommandBuilder, PtySize};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::broadcast;

pub const CURSOR_HOOKS_DIR: &str = "/usr/local/lib/napier-cursor-hooks";
const MAX_SESSIONS: usize = 32;
const LOG_CHUNKS_CAP: usize = 200;

/// The Cursor CLI binary name, resolved once per spawn:
/// CURSOR_AGENT_BIN wins when set; otherwise the installer's default
/// location (~/.local/bin/cursor-agent) when it exists; otherwise a PATH
/// lookup of `cursor-agent`.
fn cursor_agent_program() -> String {
    if let Ok(value) = std::env::var("CURSOR_AGENT_BIN") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Some(home) = std::env::var_os("HOME") {
        let candidate = Path::new(&home).join(".local").join("bin").join("cursor-agent");
        if candidate.exists() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    "cursor-agent".to_string()
}

/// Pick the newest installed CLI version dir by its
/// YYYY.MM.DD[-HH-MM-SS]-commit name (the same ordering the official
/// PowerShell launcher uses).
fn pick_latest_version_dir(candidates: &[PathBuf]) -> Option<PathBuf> {
    fn version_key(name: &str) -> (i64, i64, i64, String) {
        let date = name.split('-').next().unwrap_or(name);
        let parts: Vec<i64> = date.split('.').filter_map(|p| p.parse().ok()).collect();
        (
            parts.first().copied().unwrap_or(0),
            parts.get(1).copied().unwrap_or(0),
            parts.get(2).copied().unwrap_or(0),
            name.to_string(),
        )
    }
    candidates
        .iter()
        .max_by_key(|p| {
            version_key(
                p.file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .as_deref()
                    .unwrap_or(""),
            )
        })
        .cloned()
}

/// Windows PTY fix: the official Windows launcher chain is
/// cursor-agent.cmd -> powershell.exe -File cursor-agent.ps1 -> node.exe.
/// Under ConPTY with a cleared environment, that PowerShell dies at
/// startup ("The type initializer for
/// 'System.Management.Automation.Utils' threw an exception", verified
/// live) before any login output. The launcher itself only execs
/// `node.exe <version>/index.js <args>`, so on Windows the PTY spawn
/// resolves that exact pair directly and skips PowerShell entirely.
/// Returns (node.exe, index.js) when a complete install is found.
fn cursor_direct_node() -> Option<(PathBuf, PathBuf)> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(value) = std::env::var("CURSOR_AGENT_BIN") {
        if let Some(parent) = Path::new(value.trim()).parent() {
            dirs.push(parent.to_path_buf());
        }
    }
    dirs.extend(path_dirs());
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join(".local").join("bin"));
    }
    for dir in dirs {
        // Running from inside a version dir (the ps1's first branch).
        if dir.join("node.exe").exists() && dir.join("index.js").exists() {
            return Some((dir.join("node.exe"), dir.join("index.js")));
        }
        let versions = dir.join("versions");
        if !versions.is_dir() {
            continue;
        }
        let candidates: Vec<PathBuf> = std::fs::read_dir(&versions)
            .ok()?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| {
                p.is_dir() && p.join("node.exe").exists() && p.join("index.js").exists()
            })
            .collect();
        if let Some(version_dir) = pick_latest_version_dir(&candidates) {
            return Some((version_dir.join("node.exe"), version_dir.join("index.js")));
        }
    }
    None
}

fn path_dirs() -> Vec<PathBuf> {
    std::env::var("PATH")
        .unwrap_or_default()
        .split(if cfg!(windows) { ';' } else { ':' })
        .filter(|dir| !dir.trim().is_empty())
        .map(PathBuf::from)
        .collect()
}

/// Pre-flight: resolve the binary BEFORE spawning, so a missing install is
/// one clear message (what was checked, where, and how to install) instead
/// of a PTY spawn crash.
fn cursor_agent_preflight() -> Result<String, (StatusCode, String)> {
    let program = cursor_agent_program();
    let is_path = program.contains('/') || program.contains('\\');
    if is_path {
        if Path::new(&program).exists() {
            return Ok(program);
        }
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "cursor-agent was not found at CURSOR_AGENT_BIN={program}. Install it with `curl -fsSL https://cursor.com/install | bash`, or point CURSOR_AGENT_BIN at the real executable."
            ),
        ));
    }
    let dirs = path_dirs();
    let found = dirs.iter().any(|dir| {
        dir.join(&program).exists()
            || dir.join(format!("{program}.cmd")).exists()
            || dir.join(format!("{program}.exe")).exists()
    });
    if found {
        return Ok(program);
    }
    Err((
        StatusCode::SERVICE_UNAVAILABLE,
        format!(
            "cursor-agent is not installed on this host and was not found in PATH ({}). Install it with `curl -fsSL https://cursor.com/install | bash`, or set CURSOR_AGENT_BIN to the executable.",
            std::env::var("PATH").unwrap_or_default()
        ),
    ))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CursorPhase {
    /// `cursor-agent login` is running, waiting for browser approval.
    LoginPending,
    /// Interactive TUI session is live.
    Tui,
}

/** Detects Cursor's headless login URL in PTY output. */
pub fn detect_cursor_login_url(text: &str) -> Option<String> {
    const PREFIX: &str = "https://cursor.com/loginDeepControl";
    let start = text.find(PREFIX)?;
    let tail = &text[start..];
    let mut end = tail
        .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')' | ']'))
        .unwrap_or(tail.len());
    // The TUI prints "...&supportsSelectedTeamLogin=truePress q to show a
    // QR code..." with no separator, which would glue "Press" onto the
    // URL's last param. Cut at that exact hint phrase.
    if let Some(hint) = tail.find("Press q") {
        end = end.min(hint);
    }
    let url = &tail[..end];
    if url.len() > PREFIX.len() {
        Some(url.to_string())
    } else {
        None
    }
}

/// Parses `cursor-agent status --format json` output.
pub fn parse_status_json(stdout: &str) -> bool {
    serde_json::from_str::<Value>(stdout)
        .ok()
        .and_then(|v| v.get("isAuthenticated")?.as_bool())
        .unwrap_or(false)
}

fn sanitize_user_key(raw: &str) -> Result<String, (StatusCode, String)> {
    let key = raw.trim();
    if key.is_empty()
        || key.len() > 128
        || !key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "userKey must be 1-128 chars of [A-Za-z0-9._-]".to_string(),
        ));
    }
    Ok(key.to_string())
}

pub fn cursor_session_id_for(user_key: &str) -> String {
    format!("cursor-{user_key}")
}

const CURSOR_HOOK_SCRIPTS: [(&str, &str); 4] = [
    ("beforeSubmitPrompt", "on-before-submit-prompt.cjs"),
    ("preToolUse", "on-pre-tool-use.cjs"),
    ("postToolUse", "on-post-tool-use.cjs"),
    ("stop", "on-stop.cjs"),
];

fn napier_hook_entries() -> Value {
    let mut hooks = serde_json::Map::new();
    for (event, script) in CURSOR_HOOK_SCRIPTS {
        let hooks_dir = crate::hooks_dir_for("cursor");
        let mut entry = json!({
            "command": format!("node \"{hooks_dir}/{script}\""),
        });
        if event == "preToolUse" {
            entry
                .as_object_mut()
                .expect("object")
                .insert("matcher".to_string(), json!("Read|Grep"));
        }
        hooks.insert(event.to_string(), json!([entry]));
    }
    Value::Object(hooks)
}

/// Merges Napier's hooks into a workspace `.cursor/hooks.json` (version 1),
/// preserving any user hooks and never duplicating our own commands.
pub fn cursor_hooks_settings(existing: Value) -> Value {
    let mut root = if existing.is_object() {
        existing
    } else {
        json!({})
    };
    let obj = root.as_object_mut().expect("object");
    obj.insert("version".to_string(), json!(1));
    let hooks = obj.entry("hooks".to_string()).or_insert_with(|| json!({}));
    if !hooks.is_object() {
        *hooks = json!({});
    }
    let hooks_obj = hooks.as_object_mut().expect("object");
    for (event, value) in napier_hook_entries()
        .as_object()
        .cloned()
        .unwrap_or_default()
    {
        let ours = value[0]["command"].as_str().unwrap_or_default().to_string();
        let list = hooks_obj.entry(event).or_insert_with(|| json!([]));
        if !list.is_array() {
            *list = json!([]);
        }
        let arr = list.as_array_mut().expect("array");
        if !arr
            .iter()
            .any(|entry| entry["command"].as_str() == Some(ours.as_str()))
        {
            arr.push(value[0].clone());
        }
    }
    root
}

pub fn initial_rules_content() -> String {
    "---\ndescription: Napier auto context (compressed per prompt)\nalwaysApply: true\n---\n\nNo Napier context yet — it is rewritten per prompt by the beforeSubmitPrompt hook.\n".to_string()
}

fn write_hooks_and_rules(repo: &Path) {
    let dir = repo.join(".cursor");
    let _ = std::fs::create_dir_all(dir.join("rules"));
    let settings_path = dir.join("hooks.json");
    let existing = std::fs::read_to_string(&settings_path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or_else(|| json!({}));
    let merged = cursor_hooks_settings(existing);
    if let Ok(text) = serde_json::to_string_pretty(&merged) {
        let _ = std::fs::write(&settings_path, text);
    }
    let rules_path = dir.join("rules").join("napier-context.mdc");
    if !rules_path.exists() {
        let _ = std::fs::write(&rules_path, initial_rules_content());
    }
}

async fn ensure_cursor_workspace(
    cfg: &GatesConfig,
    user_key: &str,
    clone_url: Option<&str>,
    clone_token: Option<&str>,
) -> Result<(PathBuf, PathBuf, PathBuf, PathBuf), (axum::http::StatusCode, axum::Json<serde_json::Value>)> {
    let user_dir = workspaces_base().join("cursor").join(user_key);
    let home = user_dir.join("home");
    let repo = user_dir.join("repo");
    let data_dir = user_dir.join("data");
    for dir in [&home, &repo, &data_dir] {
        tokio::fs::create_dir_all(dir).await.map_err(|e| {
            api_err(axum::http::StatusCode::INTERNAL_SERVER_ERROR, format!("workspace dir: {e}"))
        })?;
    }

    let has_git = repo.join(".git").exists();
    if !has_git {
        if let Some(url) = clone_url {
            validate_clone_url(url).map_err(|(c, m)| api_err(c, m))?;
            let tokens = crate::clone_token_candidates(clone_token, cfg);
            crate::prepare_clone(url, &tokens, &repo, 50)
                .await
                .map_err(|failure| crate::clone_failure_http(&failure))?;
        } else {
            run_git(&["init"], Some(&repo), 60)
                .await
                .map_err(|e| api_err(axum::http::StatusCode::INTERNAL_SERVER_ERROR, format!("git init: {e}")))?;
            let _ = tokio::fs::write(
                repo.join(".napier-workspace.txt"),
                "Napier Cursor workspace\n",
            )
            .await;
            let _ = run_git(
                &[
                    "-c",
                    "user.email=napier@localhost",
                    "-c",
                    "user.name=napier",
                    "add",
                    "-A",
                ],
                Some(&repo),
                60,
            )
            .await;
            let _ = run_git(
                &[
                    "-c",
                    "user.email=napier@localhost",
                    "-c",
                    "user.name=napier",
                    "commit",
                    "-m",
                    "napier workspace init",
                ],
                Some(&repo),
                60,
            )
            .await;
        }
    }

    write_hooks_and_rules(&repo);
    let index = build_index(&repo);
    let index_path = user_dir.join(".napier-index.json");
    if let Ok(text) = serde_json::to_string(&index) {
        let _ = std::fs::write(&index_path, text);
    }
    Ok((user_dir, home, repo, data_dir))
}

/* ---------------- session ---------------- */

pub struct CursorSession {
    pub id: String,
    pub user_key: String,
    home: PathBuf,
    repo: PathBuf,
    data_dir: PathBuf,
    index_path: PathBuf,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Arc<Mutex<Box<dyn portable_pty::Child + Send>>>,
    tx: broadcast::Sender<String>,
    log: Arc<Mutex<std::collections::VecDeque<String>>>,
    auth_url: Arc<Mutex<Option<String>>>,
    authenticated: Arc<AtomicBool>,
    phase: Arc<Mutex<CursorPhase>>,
    events_path: PathBuf,
}

impl CursorSession {
    fn running(&self) -> bool {
        let mut child = self.child.lock().expect("child lock");
        matches!(child.try_wait(), Ok(None))
    }

    fn broadcast(&self, event: Value) {
        let _ = self.tx.send(event.to_string());
    }

    fn write_input(&self, text: &str) -> Result<(), String> {
        let mut writer = self.writer.lock().map_err(|_| "pty writer lock")?;
        writer
            .write_all(text.as_bytes())
            .and_then(|_| writer.flush())
            .map_err(|e| format!("pty write: {e}"))
    }
}

pub type CursorSessions = Arc<Mutex<HashMap<String, Arc<CursorSession>>>>;

/// Per-user APPDATA/LOCALAPPDATA under the isolated home. The Windows
/// cursor-agent build stores its login under %LOCALAPPDATA% (not HOME /
/// USERPROFILE / CURSOR_DATA_DIR): forwarding the operator's real
/// APPDATA/LOCALAPPDATA made every Napier user's status check read the
/// OPERATOR's Cursor login (verified live: a fresh workspace reported
/// authenticated as the host account). Pinning both roots inside the
/// per-user home gives each user their own login prompt and storage.
fn per_user_appdata(home: &Path) -> (PathBuf, PathBuf) {
    (
        home.join("AppData").join("Roaming"),
        home.join("AppData").join("Local"),
    )
}

fn apply_cursor_env(
    cmd: &mut CommandBuilder,
    home: &Path,
    data_dir: &Path,
    index_path: &Path,
    events_path: &Path,
) {
    cmd.env_clear();
    cmd.env("HOME", home);
    cmd.env("TERM", "xterm-256color");
    cmd.env("CURSOR_DATA_DIR", data_dir);
    cmd.env("NAPIER_HOOK_EVENTS", events_path);
    cmd.env("NAPIER_INDEX", index_path);
    if let Ok(path) = std::env::var("PATH") {
        cmd.env("PATH", path);
    }
    for key in ["SystemRoot", "TEMP", "TMP"] {
        if let Ok(value) = std::env::var(key) {
            cmd.env(key, value);
        }
    }
    if cfg!(windows) {
        let (appdata, localappdata) = per_user_appdata(home);
        let _ = std::fs::create_dir_all(&appdata);
        let _ = std::fs::create_dir_all(localappdata.join("cursor-compile-cache"));
        cmd.env("APPDATA", &appdata);
        cmd.env("LOCALAPPDATA", &localappdata);
    } else {
        for key in ["APPDATA", "LOCALAPPDATA"] {
            if let Ok(value) = std::env::var(key) {
                cmd.env(key, value);
            }
        }
    }
    // Windows homedir resolution reads USERPROFILE, not HOME: point it at
    // the isolated per-user home so the login can never leak into (or be
    // hidden by) the operator profile. See claude_bridge for details.
    cmd.env("USERPROFILE", home);
}

/// Runs `cursor-agent status --format json` in the workspace HOME.
async fn cursor_authenticated(home: &Path, data_dir: &Path) -> bool {
    let Ok(program) = cursor_agent_preflight() else {
        return false;
    };
    // Windows: NEVER route this through the .cmd -> PowerShell launcher.
    // With env_clear() the PowerShell shim dies at startup ("The type
    // initializer for 'System.Management.Automation.Utils' threw an
    // exception", verified live in the server log) — the status check
    // then fails forever, a completed browser login is never detected,
    // and the workspace spins on "waiting for sign-in" after Cursor
    // already said "You're all set". Run the same direct node entry the
    // PTY spawn uses (cursor_direct_node) so no PowerShell is involved.
    let mut cmd = if cfg!(windows) {
        match cursor_direct_node() {
            Some((node_bin, index_js)) => {
                let mut c = tokio::process::Command::new(node_bin);
                c.arg(index_js).arg("status").arg("--format").arg("json");
                c
            }
            None => {
                let mut c = napier_orchestrator::sandbox::tokio_command(&program);
                c.args(["status", "--format", "json"]);
                c
            }
        }
    } else {
        let mut c = napier_orchestrator::sandbox::tokio_command(&program);
        c.args(["status", "--format", "json"]);
        c
    };
    cmd
        .env_clear()
        .env("HOME", home)
        .env("CURSOR_DATA_DIR", data_dir)
        .env("TERM", "dumb");
    if let Ok(path) = std::env::var("PATH") {
        cmd.env("PATH", path);
    }
    for key in ["SystemRoot", "TEMP", "TMP"] {
        if let Ok(value) = std::env::var(key) {
            cmd.env(key, value);
        }
    }
    if cfg!(windows) {
        // Windows cursor-agent reads its login from %LOCALAPPDATA% /
        // %APPDATA%: pin both into the per-user home (see per_user_appdata)
        // or this status check reports the OPERATOR's Cursor account for
        // every Napier user.
        let (appdata, localappdata) = per_user_appdata(home);
        let _ = std::fs::create_dir_all(&appdata);
        let _ = std::fs::create_dir_all(localappdata.join("cursor-compile-cache"));
        cmd.env("APPDATA", &appdata);
        cmd.env("LOCALAPPDATA", &localappdata);
    } else {
        for key in ["APPDATA", "LOCALAPPDATA"] {
            if let Ok(value) = std::env::var(key) {
                cmd.env(key, value);
            }
        }
    }
    // Same Windows isolation as apply_cursor_env: the status check must
    // read the per-user home, not the operator profile.
    cmd.env("USERPROFILE", home);
    if std::env::var_os("CURSOR_STATUS_DEBUG").is_some() {
        eprintln!(
            "[napier-cursor] status env home={} data_dir={} cwd={} path_has_cursor={}",
            home.display(),
            data_dir.display(),
            std::env::current_dir()
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
            std::env::var("PATH").unwrap_or_default().contains("cursor-agent")
        );
    }
    let output = tokio::time::timeout(Duration::from_secs(15), cmd.output()).await;
    match output {
        Ok(Ok(out)) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout).into_owned();
            let authed = parse_status_json(&text);
            if !authed {
                // Diagnostic: was it a clean "not authenticated" answer, or
                // unparseable output (shim noise before the JSON)?
                eprintln!(
                    "[napier-cursor] status check exit=ok authed=false stdout_len={} head={:?}",
                    text.len(),
                    &text.chars().take(48).collect::<String>()
                );
            }
            authed
        }
        Ok(Ok(out)) => {
            eprintln!(
                "[napier-cursor] status check exit={} stderr_tail={:?}",
                out.status,
                String::from_utf8_lossy(&out.stderr)
                    .chars()
                    .rev()
                    .take(300)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect::<String>()
            );
            false
        }
        Ok(Err(e)) => {
            eprintln!("[napier-cursor] status check spawn failed: {e}");
            false
        }
        Err(_) => {
            eprintln!("[napier-cursor] status check timed out after 15s");
            false
        }
    }
}

fn spawn_reader(session: Arc<CursorSession>, mut reader: Box<dyn Read + Send>) {
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut tail = String::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let text = strip_ansi(&String::from_utf8_lossy(&buf[..n]));
                    if text.is_empty() {
                        continue;
                    }
                    {
                        let mut log = session.log.lock().expect("log lock");
                        log.push_back(text.clone());
                        while log.len() > LOG_CHUNKS_CAP {
                            log.pop_front();
                        }
                    }
                    session.broadcast(json!({ "type": "output", "text": text }));
                    tail.push_str(&text);
                    if tail.len() > 8192 {
                        tail = tail.split_off(tail.len() - 8192);
                    }
                    if let Some(url) = detect_cursor_login_url(&tail) {
                        let mut stored = session.auth_url.lock().expect("auth url lock");
                        if stored.as_deref() != Some(url.as_str()) {
                            *stored = Some(url.clone());
                            drop(stored);
                            session.broadcast(json!({ "type": "auth_url", "url": url }));
                        }
                    }
                }
                Err(_) => break,
            }
        }
    });
}

fn spawn_pty_process(
    session: &Arc<CursorSession>,
    args: &[&str],
    no_open_browser: bool,
) -> Result<(), (StatusCode, String)> {
    let pty_system = portable_pty::native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: 30,
            cols: 120,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("openpty failed: {e}"),
            )
        })?;

    let program = cursor_agent_preflight()?;
    // Windows: bypass the .cmd -> PowerShell launcher under ConPTY (the
    // PowerShell shim dies with a cleared env; see cursor_direct_node).
    let mut cmd = if cfg!(windows) {
        match cursor_direct_node() {
            Some((node_bin, index_js)) => {
                let mut c = portable_pty::CommandBuilder::new(
                    node_bin.to_string_lossy().into_owned(),
                );
                c.arg(index_js.to_string_lossy().into_owned());
                c
            }
            None => crate::pty_command(&program),
        }
    } else {
        crate::pty_command(&program)
    };
    cmd.args(args);
    cmd.cwd(&session.repo);
    apply_cursor_env(
        &mut cmd,
        &session.home,
        &session.data_dir,
        &session.index_path,
        &session.events_path,
    );
    if no_open_browser {
        cmd.env("NO_OPEN_BROWSER", "1");
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "could not start cursor-agent at `{program}` ({e}) — reinstall it with `curl -fsSL https://cursor.com/install | bash` or set CURSOR_AGENT_BIN."
            ),
        )
    })?;
    let writer = pair.master.take_writer().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("pty writer: {e}"),
        )
    })?;
    let reader = pair.master.try_clone_reader().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("pty reader: {e}"),
        )
    })?;
    // Keep the slave handle open for the process lifetime (ConPTY stdinEOF
    // guard — same as the Claude bridge); the slave type is not Send.
    std::mem::forget(pair.slave);

    *session.writer.lock().expect("writer lock") = writer;
    *session.child.lock().expect("child lock") = child;
    spawn_reader(session.clone(), reader);
    Ok(())
}

fn spawn_tui(session: &Arc<CursorSession>) -> Result<(), (StatusCode, String)> {
    spawn_pty_process(session, &[], false)?;
    *session.phase.lock().expect("phase lock") = CursorPhase::Tui;
    Ok(())
}

fn create_session(
    session_id: &str,
    user_key: &str,
    user_dir: &Path,
    home: PathBuf,
    repo: PathBuf,
    data_dir: PathBuf,
    authenticated: bool,
) -> Arc<CursorSession> {
    let (tx, _rx) = broadcast::channel::<String>(256);
    // Placeholder writer/child replaced by the first spawn below; a broken
    // pipe writer and a no-op child keep the types honest until then.
    #[derive(Debug)]
    struct NoopChild;
    impl portable_pty::ChildKiller for NoopChild {
        fn kill(&mut self) -> Result<(), std::io::Error> {
            Ok(())
        }
        fn clone_killer(&self) -> Box<dyn portable_pty::ChildKiller + Send + Sync + 'static> {
            Box::new(NoopChild)
        }
    }
    impl portable_pty::Child for NoopChild {
        fn try_wait(&mut self) -> Result<Option<portable_pty::ExitStatus>, std::io::Error> {
            Ok(Some(portable_pty::ExitStatus::with_exit_code(1)))
        }
        fn wait(&mut self) -> Result<portable_pty::ExitStatus, std::io::Error> {
            Ok(portable_pty::ExitStatus::with_exit_code(1))
        }
        fn process_id(&self) -> Option<u32> {
            None
        }
        #[cfg(windows)]
        fn as_raw_handle(&self) -> Option<*mut std::ffi::c_void> {
            None
        }
    }
    struct SinkWriter;
    impl Write for SinkWriter {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let _ = user_dir;
    Arc::new(CursorSession {
        id: session_id.to_string(),
        user_key: user_key.to_string(),
        home,
        repo,
        data_dir,
        index_path: user_dir.join(".napier-index.json"),
        writer: Arc::new(Mutex::new(Box::new(SinkWriter) as Box<dyn Write + Send>)),
        child: Arc::new(Mutex::new(
            Box::new(NoopChild) as Box<dyn portable_pty::Child + Send>
        )),
        tx,
        log: Arc::new(Mutex::new(std::collections::VecDeque::new())),
        auth_url: Arc::new(Mutex::new(None)),
        authenticated: Arc::new(AtomicBool::new(authenticated)),
        phase: Arc::new(Mutex::new(if authenticated {
            CursorPhase::Tui
        } else {
            CursorPhase::LoginPending
        })),
        events_path: user_dir.join("home").join(".napier-hook-events.jsonl"),
    })
}

fn start_background_tasks(session: Arc<CursorSession>, sessions: CursorSessions) {
    // Hook-events tailer.
    {
        let session = session.clone();
        let sessions_task = sessions.clone();
        let session_id = session.id.clone();
        tokio::spawn(async move {
            let mut offset: u64 = 0;
            loop {
                tokio::time::sleep(Duration::from_millis(300)).await;
                {
                    let map = sessions_task.lock().expect("sessions lock");
                    if !map.contains_key(&session_id) {
                        break;
                    }
                }
                let Ok(meta) = tokio::fs::metadata(&session.events_path).await else {
                    continue;
                };
                if meta.len() < offset {
                    offset = 0;
                }
                if meta.len() == offset {
                    continue;
                }
                use tokio::io::{AsyncReadExt, AsyncSeekExt};
                let Ok(mut file) = tokio::fs::File::open(&session.events_path).await else {
                    continue;
                };
                if file.seek(std::io::SeekFrom::Start(offset)).await.is_err() {
                    continue;
                }
                let mut bytes = Vec::new();
                if file.read_to_end(&mut bytes).await.is_err() {
                    continue;
                }
                offset += bytes.len() as u64;
                for line in String::from_utf8_lossy(&bytes).lines() {
                    let line = line.trim();
                    if line.is_empty() {
                        continue;
                    }
                    let event = serde_json::from_str::<Value>(line)
                        .unwrap_or_else(|_| json!({ "type": "hook_raw", "text": line }));
                    session.broadcast(json!({ "type": "hook", "event": event }));
                }
            }
        });
    }
    // Auth poller: real status check; on flip, promote login → TUI session.
    {
        let session = session.clone();
        let sessions_task = sessions.clone();
        let session_id = session.id.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(3)).await;
                {
                    let map = sessions_task.lock().expect("sessions lock");
                    if !map.contains_key(&session_id) {
                        break;
                    }
                }
                if session.authenticated.load(Ordering::Relaxed) {
                    continue;
                }
                if cursor_authenticated(&session.home, &session.data_dir).await {
                    session.authenticated.store(true, Ordering::Relaxed);
                    session.broadcast(json!({ "type": "status", "authenticated": true }));
                    let needs_tui = *session.phase.lock().expect("phase lock") != CursorPhase::Tui;
                    if needs_tui {
                        if let Err(e) = spawn_tui(&session) {
                            session.broadcast(json!({ "type": "error", "message": e.1 }));
                        }
                    }
                }
            }
        });
    }
}

/* ---------------- HTTP handlers (sandbox-key, server-to-server) ---------------- */

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorSessionRequest {
    pub user_key: String,
    #[serde(default)]
    pub clone_url: Option<String>,
    /// Per-request clone credential minted by the main worker for the
    /// repo's workspace. Falls back to the server's GITHUB_TOKEN.
    #[serde(default)]
    pub clone_token: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorSessionResponse {
    pub session_id: String,
    pub authenticated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_url: Option<String>,
    pub running: bool,
}

fn session_view(session: &CursorSession) -> CursorSessionResponse {
    CursorSessionResponse {
        session_id: session.id.clone(),
        authenticated: session.authenticated.load(Ordering::Relaxed),
        auth_url: session.auth_url.lock().expect("auth url lock").clone(),
        running: session.running(),
    }
}

type ApiResult<T> = Result<Json<T>, (StatusCode, Json<Value>)>;

pub async fn session_start_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    Json(req): Json<CursorSessionRequest>,
) -> ApiResult<CursorSessionResponse> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let user_key = sanitize_user_key(&req.user_key).map_err(|(c, m)| api_err(c, m))?;
    let session_id = cursor_session_id_for(&user_key);

    {
        let map = state.cursor_sessions.lock().expect("sessions lock");
        if let Some(existing) = map.get(&session_id) {
            if existing.running() {
                let view = session_view(existing);
                return Ok(Json(view));
            }
        }
    }
    if state.cursor_sessions.lock().expect("sessions lock").len() >= MAX_SESSIONS {
        return Err(api_err(
            StatusCode::SERVICE_UNAVAILABLE,
            "too many active Cursor sessions on this machine — retry shortly",
        ));
    }

    let clone_url = req.clone_url.as_deref().filter(|s| !s.trim().is_empty());
    let (user_dir, home, repo, data_dir) =
        ensure_cursor_workspace(&state.cfg, &user_key, clone_url, req.clone_token.as_deref())
            .await?;

    let authenticated = cursor_authenticated(&home, &data_dir).await;
    let session = create_session(
        &session_id,
        &user_key,
        &user_dir,
        home,
        repo,
        data_dir,
        authenticated,
    );
    if authenticated {
        spawn_tui(&session).map_err(|(c, m)| api_err(c, m))?;
    } else {
        spawn_pty_process(&session, &["login"], true).map_err(|(c, m)| api_err(c, m))?;
    }
    state
        .cursor_sessions
        .lock()
        .expect("sessions lock")
        .insert(session_id.clone(), session.clone());
    start_background_tasks(session.clone(), state.cursor_sessions.clone());
    Ok(Json(session_view(&session)))
}

pub async fn diff_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    AxumPath(session_id): AxumPath<String>,
) -> ApiResult<Value> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let session = {
        let map = state.cursor_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    }
    .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "unknown Cursor session"))?;
    Ok(Json(
        crate::claude_bridge::workspace_diff_files(&session.repo).await,
    ))
}

pub async fn session_status_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    AxumPath(session_id): AxumPath<String>,
) -> ApiResult<CursorSessionResponse> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let map = state.cursor_sessions.lock().expect("sessions lock");
    match map.get(&session_id) {
        Some(session) => Ok(Json(session_view(session))),
        None => Err(api_err(StatusCode::NOT_FOUND, "unknown Cursor session")),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackRequest {
    #[serde(default)]
    pub sha: Option<String>,
}

pub async fn rollback_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    AxumPath(session_id): AxumPath<String>,
    Json(req): Json<RollbackRequest>,
) -> ApiResult<Value> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let session = {
        let map = state.cursor_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    }
    .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "unknown Cursor session"))?;

    let sha = match req.sha {
        Some(sha) if !sha.trim().is_empty() => sha.trim().to_string(),
        _ => {
            let out = tokio::process::Command::new("git")
                .args([
                    "-C",
                    &session.repo.to_string_lossy(),
                    "log",
                    "-1",
                    "--format=%H",
                    "--grep=napier checkpoint",
                ])
                .output()
                .await
                .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("git log: {e}")))?;
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if text.is_empty() {
                return Err(api_err(
                    StatusCode::NOT_FOUND,
                    "no git checkpoint exists yet — checkpoints are created on each prompt",
                ));
            }
            text
        }
    };

    let out = tokio::process::Command::new("git")
        .args([
            "-C",
            &session.repo.to_string_lossy(),
            "reset",
            "--hard",
            &sha,
        ])
        .output()
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("git reset: {e}")))?;
    if !out.status.success() {
        return Err(api_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!(
                "rollback failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ),
        ));
    }
    session.broadcast(json!({ "type": "hook", "event": { "type": "rollback", "sha": sha } }));
    Ok(Json(json!({ "sha": sha, "rolledBack": true })))
}

/* ---------------- WebSocket (ticket-authenticated) ---------------- */

#[derive(Debug, Deserialize)]
pub struct TicketQuery {
    pub exp: i64,
    pub ticket: String,
}

pub async fn ws_handler(
    State(state): State<crate::ServerState>,
    AxumPath(session_id): AxumPath<String>,
    Query(query): Query<TicketQuery>,
    ws: WebSocketUpgrade,
) -> Response {
    let Some(secret) = state.cfg.shared_secret.as_deref().filter(|s| !s.is_empty()) else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": "sandbox disabled: SANDBOX_SHARED_SECRET is not configured" })),
        )
            .into_response();
    };
    if !verify_ticket(secret, &session_id, query.exp, &query.ticket) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "invalid or expired Cursor session ticket" })),
        )
            .into_response();
    }
    let session = {
        let map = state.cursor_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    };
    let Some(session) = session else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "unknown Cursor session — start it from Napier first" })),
        )
            .into_response();
    };
    ws.on_upgrade(move |socket| handle_socket(socket, session))
}

async fn handle_socket(mut socket: WebSocket, session: Arc<CursorSession>) {
    let mut rx = session.tx.subscribe();
    let replay: Option<String> = {
        let log = session.log.lock().expect("log lock");
        if log.is_empty() {
            None
        } else {
            Some(log.iter().cloned().collect::<Vec<_>>().join(""))
        }
    };
    if let Some(joined) = replay {
        let _ = socket
            .send(Message::Text(
                json!({ "type": "output", "text": joined })
                    .to_string()
                    .into(),
            ))
            .await;
    }
    let status = json!({
        "type": "status",
        "authenticated": session.authenticated.load(Ordering::Relaxed),
        "authUrl": session.auth_url.lock().expect("auth url lock").clone(),
    });
    if socket
        .send(Message::Text(status.to_string().into()))
        .await
        .is_err()
    {
        return;
    }

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                let Some(Ok(message)) = incoming else { break };
                let text = match message {
                    Message::Text(text) => text.to_string(),
                    Message::Close(_) => break,
                    _ => continue,
                };
                let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
                let kind = value["type"].as_str().unwrap_or_default();
                let payload = value["text"].as_str().unwrap_or_default();
                let to_write = match kind {
                    "prompt" => format!("{payload}\r"),
                    "input" => payload.to_string(),
                    // Cursor login completes by browser approval (no code to
                    // paste); auth_code is accepted for forward-compat.
                    "auth_code" => {
                        let code = value["code"].as_str().unwrap_or_default().trim();
                        format!("{code}\r")
                    }
                    _ => continue,
                };
                if let Err(e) = session.write_input(&to_write) {
                    let _ = socket
                        .send(Message::Text(json!({ "type": "error", "message": e }).to_string().into()))
                        .await;
                }
            }
            event = rx.recv() => {
                match event {
                    Ok(text) => {
                        if socket.send(Message::Text(text.into())).await.is_err() { break; }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_login_deep_control_url() {
        let text = "Open a browser and navigate to this link: https://cursor.com/loginDeepControl?challenge=abc&uuid=def&mode=login&redirectTarget=cli done";
        assert_eq!(
            detect_cursor_login_url(text).as_deref(),
            Some("https://cursor.com/loginDeepControl?challenge=abc&uuid=def&mode=login&redirectTarget=cli")
        );
        assert_eq!(detect_cursor_login_url("nothing here"), None);
        // TUI hint glued to the URL without a separator must be trimmed.
        assert_eq!(
            detect_cursor_login_url(
                "https://cursor.com/loginDeepControl?challenge=x&supportsSelectedTeamLogin=truePress q to show a QR code"
            )
            .as_deref(),
            Some("https://cursor.com/loginDeepControl?challenge=x&supportsSelectedTeamLogin=true")
        );
    }

    #[test]
    fn picks_latest_cli_version_dir() {
        let candidates = vec![
            PathBuf::from("versions/2026.12.23-045d656"),
            PathBuf::from("versions/2026.9.1-aaaaaa"),
            PathBuf::from("versions/2027.1.2-bbbbbb"),
        ];
        assert_eq!(
            pick_latest_version_dir(&candidates)
                .unwrap()
                .file_name()
                .unwrap()
                .to_string_lossy(),
            "2027.1.2-bbbbbb"
        );
        assert!(pick_latest_version_dir(&[]).is_none());
    }

    #[test]
    fn per_user_appdata_lives_inside_home() {
        // Regression: forwarding the operator's APPDATA/LOCALAPPDATA made
        // every user's status check read the host's Cursor login on
        // Windows. Both roots must stay inside the isolated home.
        let home = Path::new("/isolated/home");
        let (appdata, localappdata) = per_user_appdata(home);
        assert!(appdata.starts_with(home));
        assert!(localappdata.starts_with(home));
        assert!(appdata.ends_with("Roaming"));
        assert!(localappdata.ends_with("Local"));
    }

    #[test]
    fn status_json_parsing() {
        assert!(parse_status_json(
            r#"{"isAuthenticated":true,"status":"authenticated"}"#
        ));
        assert!(!parse_status_json(
            r#"{"isAuthenticated":false,"message":"Not logged in"}"#
        ));
        assert!(!parse_status_json("not json"));
        assert!(!parse_status_json("{}"));
    }

    #[test]
    fn hooks_settings_version_and_merge() {
        let merged = cursor_hooks_settings(json!({
            "version": 1,
            "hooks": { "preToolUse": [{ "command": "node /mine.js" }] }
        }));
        assert_eq!(merged["version"], 1);
        let hooks = merged["hooks"].as_object().unwrap();
        let pre = hooks["preToolUse"].as_array().unwrap();
        assert_eq!(pre.len(), 2, "user hook preserved, Napier hook appended");
        assert!(hooks.contains_key("beforeSubmitPrompt"));
        assert!(hooks.contains_key("postToolUse"));
        assert!(hooks.contains_key("stop"));
        // Idempotent: merging again does not duplicate Napier commands.
        let again = cursor_hooks_settings(merged);
        let pre2 = again["hooks"]["preToolUse"].as_array().unwrap();
        assert_eq!(pre2.len(), 2);
    }

    #[test]
    fn rules_frontmatter_always_apply() {
        let rules = initial_rules_content();
        assert!(rules.starts_with("---"));
        assert!(rules.contains("alwaysApply: true"));
    }

    #[test]
    fn user_key_sanitization() {
        assert!(sanitize_user_key("gh-123").is_ok());
        assert!(sanitize_user_key("../etc").is_err());
        assert!(sanitize_user_key("a/b").is_err());
    }
}
