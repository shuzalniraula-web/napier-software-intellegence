//! Native Codex control plane: per-user isolated workspaces with a
//! persistent `CODEX_HOME`, the official `codex` CLI driven over a PTY,
//! and WebSocket streaming to the Napier web UI. Mirrors the Claude
//! bridge so both share the ticket scheme, workspace conventions, and
//! Windows home-isolation rules.
//!
//! Honest mechanics:
//! - The CLI runs UNMODIFIED. The user signs in with their own ChatGPT
//!   account (browser approval) or API key inside the PTY, exactly as
//!   in a local terminal. Napier never asks for, stores, or proxies a
//!   Codex credential on this path.
//! - Login persists under the per-user CODEX_HOME (`<home>/.codex`,
//!   pinned explicitly), so it survives reconnects and never bleeds
//!   into another user's workspace or the operator's profile.
//! - Windows: USERPROFILE is pointed at the per-user home (Node/CLI
//!   homedir resolution reads it there, not HOME) — see claude_bridge.
//! - No silent hooks: Codex has no Claude-style settings hooks. Napier
//!   leverage here is the isolated clone, the AGENTS.md context file,
//!   and the same gates/verdicts around the session. Checkout trust
//!   prompts are answered by the user in the terminal input.

use crate::claude_bridge::{api_err, sanitize_user_key, strip_ansi, verify_ticket};
use crate::{run_git, validate_clone_url, GatesConfig};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use portable_pty::PtySize;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::broadcast;

const MAX_SESSIONS: usize = 32;
const LOG_CHUNKS_CAP: usize = 200;

pub fn session_id_for(user_key: &str) -> String {
    format!("codex-{user_key}")
}

fn codex_home(home: &Path) -> PathBuf {
    home.join(".codex")
}

fn credentials_path(home: &Path) -> PathBuf {
    codex_home(home).join("auth.json")
}

fn is_authenticated(home: &Path) -> bool {
    credentials_path(home).exists()
}

/// Detects Codex's sign-in URL in raw PTY output (ChatGPT OAuth flow).
pub fn detect_codex_auth_url(text: &str) -> Option<String> {
    // Device-auth flow prints this exact fixed URL; PTY output often
    // glues the next numbered step onto it (".../device2. Enter..."),
    // so return the known prefix verbatim for that flow.
    const DEVICE_URL: &str = "https://auth.openai.com/codex/device";
    if text.contains(DEVICE_URL) && text.contains("one-time code") {
        return Some(DEVICE_URL.to_string());
    }
    for prefix in ["https://auth.openai.com", "https://chatgpt.com/auth"] {
        if let Some(start) = text.find(prefix) {
            let tail = &text[start..];
            let end = tail
                .find(|c: char| {
                    c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')' | ']')
                })
                .unwrap_or(tail.len());
            let url = tail[..end].trim_end_matches('.');
            if url.len() > prefix.len() {
                return Some(url.to_string());
            }
        }
    }
    None
}

/* ---------------- workspace provisioning ---------------- */

async fn ensure_codex_workspace(
    cfg: &GatesConfig,
    user_key: &str,
    clone_url: Option<&str>,
    clone_token: Option<&str>,
) -> Result<(PathBuf, PathBuf), (StatusCode, Json<serde_json::Value>)> {
    let user_dir = crate::claude_bridge::workspaces_base()
        .join("codex")
        .join(user_key);
    let home = user_dir.join("home");
    let repo = user_dir.join("repo");
    tokio::fs::create_dir_all(&home)
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("home dir: {e}")))?;
    tokio::fs::create_dir_all(codex_home(&home))
        .await
        .map_err(|e| {
            api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("codex home: {e}"))
        })?;
    tokio::fs::create_dir_all(&repo)
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("repo dir: {e}")))?;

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
                .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("git init: {e}")))?;
            let _ = tokio::fs::write(
                repo.join(".napier-workspace.txt"),
                "Napier Codex workspace\n",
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
                    "--allow-empty",
                    "-m",
                    "napier workspace seed",
                ],
                Some(&repo),
                60,
            )
            .await;
        }
    }

    // Napier context for the agent: one small AGENTS.md (Codex reads it
    // natively). Never overwrites a repo's own instructions file.
    let agents_md = repo.join("AGENTS.md");
    if !agents_md.exists() {
        let _ = tokio::fs::write(
            &agents_md,
            "# Napier workspace\n\nYou are working in a disposable Napier clone. Make the smallest change that resolves the task. Napier's gates (typecheck/tests/blast-radius) verify your work after the session — a change that breaks dependents will be sent back.\n",
        )
        .await;
    }
    Ok((home, repo))
}

/* ---------------- session ---------------- */

pub struct CodexSession {
    pub id: String,
    pub user_key: String,
    home: PathBuf,
    // Kept so the login -> TUI promotion can respawn in the same repo.
    repo: PathBuf,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Arc<Mutex<Box<dyn portable_pty::Child + Send>>>,
    tx: broadcast::Sender<String>,
    log: Arc<Mutex<VecDeque<String>>>,
    auth_url: Arc<Mutex<Option<String>>>,
    device_code: Arc<Mutex<Option<String>>>,
    device_code_at: Arc<Mutex<Option<Instant>>>,
    authenticated: Arc<AtomicBool>,
}

impl CodexSession {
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

pub type CodexSessions = Arc<Mutex<HashMap<String, Arc<CodexSession>>>>;

/// Extracts the one-time device code from `codex login --device-auth`
/// output ("Enter this one-time code (expires in 15 minutes) XXXX-XXXXX").
/// The code is short-lived and is the only credential the browser page
/// needs besides the user's own sign-in.
pub fn detect_device_code(text: &str) -> Option<String> {
    // PTY output can glue the following sentence onto the code
    // ("NH83-N72N9Continue only if..."), so match the exact shape
    // XXXX-XXXXX (observed device-code format) instead of a whole
    // whitespace-delimited token.
    let idx = text.find("one-time code")?;
    let seg = &text[idx..];
    let seg = &seg[..seg.len().min(300)];
    let bytes = seg.as_bytes();
    let is_code_char = |b: u8| b.is_ascii_alphanumeric();
    for i in 0..bytes.len().saturating_sub(9) {
        let bounded_before = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if bounded_before
            && bytes[i..i + 4].iter().all(|b| is_code_char(*b))
            && bytes[i + 4] == b'-'
            && bytes[i + 5..i + 10].iter().all(|b| is_code_char(*b))
        {
            return Some(seg[i..i + 10].to_string());
        }
    }
    None
}

fn spawn_reader(session: Arc<CodexSession>, mut reader: Box<dyn Read + Send>) {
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
                    // Auth URL + one-time device code (login --device-auth
                    // prints both; either may arrive in a later chunk).
                    let mut changed = false;
                    if let Some(url) = detect_codex_auth_url(&tail) {
                        let mut stored = session.auth_url.lock().expect("auth url lock");
                        if stored.as_deref() != Some(url.as_str()) {
                            *stored = Some(url);
                            changed = true;
                        }
                    }
                    if let Some(code) = detect_device_code(&tail) {
                        let mut stored = session.device_code.lock().expect("device code lock");
                        if stored.as_deref() != Some(code.as_str()) {
                            *stored = Some(code);
                            changed = true;
                            drop(stored);
                            *session.device_code_at.lock().expect("device code at lock") =
                                Some(Instant::now());
                        }
                    }
                    if changed {
                        session.broadcast(json!({
                            "type": "auth_url",
                            "url": session.auth_url.lock().expect("auth url lock").clone(),
                            "deviceCode": session.device_code.lock().expect("device code lock").clone(),
                        }));
                    }
                }
                Err(_) => break,
            }
        }
    });
}

fn spawn_pty_process(
    session: &Arc<CodexSession>,
    args: &[&str],
) -> Result<(), (StatusCode, String)> {
    use portable_pty::PtySize;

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

    let mut cmd = crate::pty_command("codex");
    cmd.args(args.iter().copied());
    cmd.cwd(&session.repo);
    cmd.env_clear();
    cmd.env("HOME", &session.home);
    cmd.env("CODEX_HOME", codex_home(&session.home));
    cmd.env("TERM", "xterm-256color");
    if let Ok(path) = std::env::var("PATH") {
        cmd.env("PATH", path);
    }
    for key in ["SystemRoot", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA"] {
        if let Ok(value) = std::env::var(key) {
            cmd.env(key, value);
        }
    }
    // Windows isolation, same rule as the Claude bridge: USERPROFILE is
    // what homedir resolution reads there, so it must point at the
    // per-user home — never the operator profile.
    cmd.env("USERPROFILE", &session.home);

    let child = pair.slave.spawn_command(cmd).map_err(|e| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "could not start codex CLI ({e}) — install it on this host (npm install -g @openai/codex)"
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
    // Keep the slave handle open for the process lifetime (ConPTY EOF
    // gotcha, same as the Claude bridge).
    std::mem::forget(pair.slave);

    *session.writer.lock().expect("writer lock") = writer;
    *session.child.lock().expect("child lock") = child;
    spawn_reader(session.clone(), reader);
    Ok(())
}

fn create_session(
    session_id: &str,
    user_key: &str,
    home: PathBuf,
    repo: PathBuf,
    authenticated: bool,
) -> Arc<CodexSession> {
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
    let (tx, _rx) = broadcast::channel::<String>(256);
    Arc::new(CodexSession {
        id: session_id.to_string(),
        user_key: user_key.to_string(),
        home,
        repo,
        writer: Arc::new(Mutex::new(Box::new(SinkWriter) as Box<dyn Write + Send>)),
        child: Arc::new(Mutex::new(
            Box::new(NoopChild) as Box<dyn portable_pty::Child + Send>
        )),
        tx,
        log: Arc::new(Mutex::new(VecDeque::new())),
        auth_url: Arc::new(Mutex::new(None)),
        device_code: Arc::new(Mutex::new(None)),
        device_code_at: Arc::new(Mutex::new(None)),
        authenticated: Arc::new(AtomicBool::new(authenticated)),
    })
}

fn start_poller(session: Arc<CodexSession>, sessions: CodexSessions) {
    let session_id = session.id.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            {
                let map = sessions.lock().expect("sessions lock");
                if !map.contains_key(&session_id) {
                    break;
                }
            }
            if !session.authenticated.load(Ordering::Relaxed)
                && is_authenticated(&session.home)
            {
                session.authenticated.store(true, Ordering::Relaxed);
                session.broadcast(json!({
                    "type": "status",
                    "authenticated": true,
                    "authUrl": session.auth_url.lock().expect("auth url lock").clone(),
                    "deviceCode": session.device_code.lock().expect("device code lock").clone(),
                }));
                // The login process exits on success; promote the
                // session to the interactive TUI so prompts work.
                if let Err(e) = spawn_pty_process(&session, &[]) {
                    session.broadcast(json!({ "type": "error", "message": e.1 }));
                }
            }
        }
    });
}


/* ---------------- HTTP handlers (sandbox-key, server-to-server) ---------------- */

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexSessionRequest {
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
pub struct CodexSessionResponse {
    pub session_id: String,
    pub authenticated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_code: Option<String>,
    pub running: bool,
}

fn session_view(session: &CodexSession) -> CodexSessionResponse {
    CodexSessionResponse {
        session_id: session.id.clone(),
        authenticated: session.authenticated.load(Ordering::Relaxed),
        auth_url: session.auth_url.lock().expect("auth url lock").clone(),
        device_code: session.device_code.lock().expect("device code lock").clone(),
        running: session.running(),
    }
}

type ApiResult<T> = Result<Json<T>, (StatusCode, Json<Value>)>;

pub async fn session_start_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    Json(req): Json<CodexSessionRequest>,
) -> ApiResult<CodexSessionResponse> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let user_key = sanitize_user_key(&req.user_key).map_err(|(c, m)| api_err(c, m))?;
    let session_id = session_id_for(&user_key);

    // Reuse a live session unless its device code has expired (~15 min
    // per OpenAI): kill and respawn so the user gets a fresh code
    // instead of a dead one.
    {
        let mut map = state.codex_sessions.lock().expect("sessions lock");
        let expired = match map.get(&session_id) {
            Some(e) if e.running() && !e.authenticated.load(Ordering::Relaxed) => e
                .device_code_at
                .lock()
                .expect("device code at lock")
                .map(|t| t.elapsed() > Duration::from_secs(13 * 60))
                .unwrap_or(false),
            _ => false,
        };
        if expired {
            if let Some(old) = map.remove(&session_id) {
                let mut child = old.child.lock().expect("child lock");
                let _ = child.kill();
            }
        } else if let Some(existing) = map.get(&session_id) {
            if existing.running() {
                return Ok(Json(session_view(existing)));
            }
        }
    }
    if state.codex_sessions.lock().expect("sessions lock").len() >= MAX_SESSIONS {
        return Err(api_err(
            StatusCode::SERVICE_UNAVAILABLE,
            "too many active Codex sessions on this machine — retry shortly",
        ));
    }

    let clone_url = req.clone_url.as_deref().filter(|s| !s.trim().is_empty());
    let (home, repo) =
        ensure_codex_workspace(&state.cfg, &user_key, clone_url, req.clone_token.as_deref())
            .await?;

    // Unauthenticated sessions spawn the device-auth login directly
    // (prints the sign-in URL + one-time code, works from any browser
    // through the remote sandbox — no localhost OAuth callback, and no
    // human driving the interactive TUI menu). Authenticated sessions
    // spawn the interactive TUI. The poller promotes login -> TUI.
    let authenticated = is_authenticated(&home);
    let session = create_session(&session_id, &user_key, home, repo, authenticated);
    if authenticated {
        spawn_pty_process(&session, &[]).map_err(|(c, m)| api_err(c, m))?;
    } else {
        spawn_pty_process(&session, &["login", "--device-auth"])
            .map_err(|(c, m)| api_err(c, m))?;
    }

    state
        .codex_sessions
        .lock()
        .expect("sessions lock")
        .insert(session_id.clone(), session.clone());
    start_poller(session.clone(), state.codex_sessions.clone());
    Ok(Json(session_view(&session)))
}

pub async fn diff_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    AxumPath(session_id): AxumPath<String>,
) -> ApiResult<Value> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let session = {
        let map = state.codex_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    }
    .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "unknown Codex session"))?;
    Ok(Json(
        crate::claude_bridge::workspace_diff_files(&session.repo).await,
    ))
}

pub async fn session_status_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    AxumPath(session_id): AxumPath<String>,
) -> ApiResult<CodexSessionResponse> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let map = state.codex_sessions.lock().expect("sessions lock");
    match map.get(&session_id) {
        Some(session) => Ok(Json(session_view(session))),
        None => Err(api_err(
            StatusCode::NOT_FOUND,
            "unknown Codex session — start it from Napier first",
        )),
    }
}

/* ---------------- WebSocket (ticket-authenticated, browser-facing) ---------------- */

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
            Json(json!({ "error": "invalid or expired Codex session ticket" })),
        )
            .into_response();
    }
    let session = {
        let map = state.codex_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    };
    let Some(session) = session else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "unknown Codex session — start it from Napier first" })),
        )
            .into_response();
    };
    ws.on_upgrade(move |socket| handle_socket(socket, session))
}

async fn handle_socket(mut socket: WebSocket, session: Arc<CodexSession>) {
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
        "deviceCode": session.device_code.lock().expect("device code lock").clone(),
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
                let code = value["code"].as_str().unwrap_or_default();
                let to_write = match kind {
                    "prompt" => format!("{payload}\r"),
                    "auth_code" => format!("{}\r", code.trim()),
                    "input" => payload.to_string(),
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
    fn session_id_and_auth_url_detection() {
        assert_eq!(session_id_for("gh-123"), "codex-gh-123");
        let text = "Sign in: https://auth.openai.com/authorize?x=1&y=2 to continue";
        assert_eq!(
            detect_codex_auth_url(text).as_deref(),
            Some("https://auth.openai.com/authorize?x=1&y=2")
        );
        assert_eq!(detect_codex_auth_url("no login here"), None);
        assert_eq!(detect_codex_auth_url("see https://example.com/docs"), None);
    }

    #[test]
    fn device_code_detection() {
        // Real `codex login --device-auth` output shape (ANSI stripped).
        let text = "Follow these steps to sign in with ChatGPT using device code authorization:\n\n1. Open this link in your browser and sign in to your account\n   https://auth.openai.com/codex/device\n\n2. Enter this one-time code (expires in 15 minutes)\n   NGV1-S3XS5\n";
        assert_eq!(
            detect_codex_auth_url(text).as_deref(),
            Some("https://auth.openai.com/codex/device")
        );
        assert_eq!(detect_device_code(text).as_deref(), Some("NGV1-S3XS5"));
        assert_eq!(detect_device_code("nothing here"), None);
        // PTY glue: line feeds stripped, next step/sentence fused on.
        let glued = "https://auth.openai.com/codex/device2. Enter this one-time code (expires in 15 minutes)\r\n   NH83-N72N9Continue only if you started this login";
        assert_eq!(
            detect_codex_auth_url(glued).as_deref(),
            Some("https://auth.openai.com/codex/device")
        );
        assert_eq!(detect_device_code(glued).as_deref(), Some("NH83-N72N9"));
    }

    #[test]
    fn credentials_live_under_codex_home_in_user_home() {
        let home = Path::new("/tmp/napier-user-home");
        assert_eq!(
            credentials_path(home),
            home.join(".codex").join("auth.json")
        );
        assert!(!is_authenticated(home));
    }
}
