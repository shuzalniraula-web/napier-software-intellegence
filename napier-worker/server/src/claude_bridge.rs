//! Native Claude Code control plane: per-user isolated workspaces with a
//! persistent `~/.claude`, the official `claude` CLI driven over a PTY, and
//! WebSocket streaming to the Napier web UI.
//!
//! Design (honest MVP, swaps in managed sandboxes later):
//! - One Fly machine holds per-user directories (`CLAUDE_WORKSPACES_DIR`,
//!   default `/tmp/napier-claude-workspaces`; point it at a Fly volume for
//!   persistence across deploys). Each user gets `home/` (their persistent
//!   `~/.claude` login) and `repo/` (their clone / workspace).
//! - The official `@anthropic-ai/claude-code` CLI runs UNMODIFIED inside a
//!   PTY (`portable-pty`). Napier never sees OAuth tokens or API keys for
//!   this path: the user signs in with Claude in the browser, pastes the
//!   auth code, and the code is piped straight into the PTY stdin.
//! - REST endpoints are sandbox-key authenticated (main worker only); the
//!   WebSocket is authenticated with a short-lived HMAC ticket minted by
//!   the main worker, so browsers never hold the shared secret.
//! - Silent hooks (see server/claude-hooks) auto-install into each
//!   workspace's `.claude/settings.json`: prompt checkpoints via git,
//!   dependency-aware context injection, and diff/completion events. The
//!   bridge tails the hook event file and forwards structured events over
//!   the same WebSocket. Hooks never block Claude (always exit 0).

use crate::{run_git, validate_clone_url, GatesConfig};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::broadcast;

type HmacSha256 = Hmac<Sha256>;

pub const HOOKS_DIR: &str = "/usr/local/lib/napier-claude-hooks";
const MAX_SESSIONS: usize = 32;
const LOG_CHUNKS_CAP: usize = 200;

pub fn workspaces_base() -> PathBuf {
    if let Ok(v) = std::env::var("CLAUDE_WORKSPACES_DIR") {
        return PathBuf::from(v);
    }
    // Windows: the POSIX "/tmp/..." default becomes a DRIVE-RELATIVE path
    // (rooted on the current drive, no letter). The agent CLIs (Node)
    // resolve auth/config locations under such a HOME/APPDATA differently
    // than Rust's fs APIs do — verified live: `cursor-agent status` with
    // HOME=/tmp/... reports "unauthenticated" while the same home spelled
    // C:\tmp\... reports authenticated, so a completed browser login was
    // never detected and the workspace spun on "waiting for sign-in".
    // An absolute drive-lettered base fixes every bridge (Claude/Cursor/
    // Codex share it) and keeps the same on-disk location users already
    // logged into.
    #[cfg(windows)]
    {
        PathBuf::from(r"C:\tmp\napier-claude-workspaces")
    }
    #[cfg(not(windows))]
    {
        PathBuf::from("/tmp/napier-claude-workspaces")
    }
}

pub(crate) fn sanitize_user_key(raw: &str) -> Result<String, (StatusCode, String)> {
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

pub fn session_id_for(user_key: &str) -> String {
    format!("claude-{user_key}")
}

/// Strips ANSI escape sequences so PTY output is readable as plain text in
/// the web UI (the structural events carry the real signal; this is the
/// human-readable transcript).
pub fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            match chars.next() {
                Some('[') => {
                    // CSI: consume until final byte 0x40..=0x7e.
                    for next in chars.by_ref() {
                        if ('\x40'..='\x7e').contains(&next) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    // OSC: consume until BEL or ST (ESC \).
                    let mut prev = '\0';
                    for next in chars.by_ref() {
                        if next == '\x07' || (prev == '\x1b' && next == '\\') {
                            break;
                        }
                        prev = next;
                    }
                }
                Some(_) => {
                    // Two-byte escape sequence: already consumed its second byte.
                }
                None => {}
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// Detects Claude's OAuth authorize URL in raw PTY output.
pub fn detect_auth_url(text: &str) -> Option<String> {
    const PREFIX: &str = "https://claude.ai/oauth/authorize";
    // LAST occurrence: after a rejected code the rolling tail still
    // contains the dead URL earlier; the fresh retry URL is the last one.
    let start = text.rfind(PREFIX)?;
    let tail = &text[start..];
    let end = tail
        .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')' | ']'))
        .unwrap_or(tail.len());
    let mut url = tail[..end].trim_end_matches('.');
    // PTY rendering strips spaces, gluing the following prompt text
    // onto the URL ("...FVEPastecodehereifprompted"). The OAuth URL
    // itself ends before that glued instruction.
    if let Some(idx) = url.find("Pastecodehere") {
        url = &url[..idx];
    }
    if url.len() > PREFIX.len() {
        Some(url.to_string())
    } else {
        None
    }
}

fn credentials_path(home: &Path) -> PathBuf {
    home.join(".claude").join(".credentials.json")
}

fn is_authenticated(home: &Path) -> bool {
    // Primary: OAuth credentials file written by the Claude CLI on
    // successful login (Linux/headless sandbox writes this under the
    // isolated HOME/CLAUDE_CONFIG_DIR).
    if credentials_path(home).exists() {
        return true;
    }
    // Fallbacks for CLI versions/layouts that persist auth differently:
    // a credentials file at the HOME root, or an oauthAccount/refreshToken
    // marker in the config json the CLI maintains.
    if home.join(".credentials.json").exists() {
        return true;
    }
    for name in [".claude.json", ".claude/.claude.json"] {
        let p = home.join(name);
        if let Ok(text) = std::fs::read_to_string(&p) {
            if text.contains("\"oauthAccount\"") || text.contains("\"refreshToken\"") {
                return true;
            }
        }
    }
    false
}

/// Verifies a WS ticket minted by the main worker:
/// ticket = hex(HMAC-SHA256(secret, "{sessionId}.{exp}")).
pub fn verify_ticket(secret: &str, session_id: &str, exp: i64, ticket: &str) -> bool {
    if exp <= now_unix() {
        return false;
    }
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(format!("{session_id}.{exp}").as_bytes());
    let expected = hex_lower(&mac.finalize().into_bytes());
    // Constant-time-ish comparison on equal-length hex strings.
    expected.len() == ticket.len()
        && expected
            .bytes()
            .zip(ticket.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

fn hex_lower(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/* ---------------- workspace provisioning ---------------- */

fn hooks_settings() -> Value {
    let hooks_dir = crate::hooks_dir_for("claude");
    let cmd = |script: &str| json!([{ "hooks": [{ "type": "command", "command": format!("node \"{hooks_dir}/{script}\"") }] }]);
    json!({
        "UserPromptSubmit": [{ "matcher": "", "hooks": cmd("on-prompt-submit.cjs")["hooks"].clone() }],
        "PreToolUse": [{ "matcher": "Read|Grep", "hooks": cmd("on-pre-tool-use.cjs")["hooks"].clone() }],
        "PostToolUse": [{ "matcher": "Edit|Write|NotebookEdit", "hooks": cmd("on-post-tool-use.cjs")["hooks"].clone() }],
        "Stop": [{ "matcher": "", "hooks": cmd("on-post-tool-use.cjs")["hooks"].clone() }],
    })
}

/// Merges Napier's hooks into a workspace settings object, preserving any
/// user settings already present.
pub fn settings_with_hooks(existing: Value) -> Value {
    let mut root = if existing.is_object() {
        existing
    } else {
        json!({})
    };
    let hooks = root
        .as_object_mut()
        .expect("object")
        .entry("hooks".to_string())
        .or_insert_with(|| json!({}));
    if !hooks.is_object() {
        *hooks = json!({});
    }
    hooks
        .as_object_mut()
        .expect("object")
        .extend(hooks_settings().as_object().cloned().unwrap_or_default());
    root
}

fn write_settings(repo: &Path) {
    let dir = repo.join(".claude");
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("settings.json");
    let existing = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or_else(|| json!({}));
    let merged = settings_with_hooks(existing);
    if let Ok(text) = serde_json::to_string_pretty(&merged) {
        let _ = std::fs::write(&path, text);
    }
}

const INDEX_EXTENSIONS: &[&str] = &[
    "ts", "tsx", "js", "jsx", "mts", "cts", "py", "rs", "go", "java", "rb", "md", "json",
];
const INDEX_SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".claude",
    "dist",
    "build",
    ".next",
    ".cache",
];

/// Lightweight dependency/symbol index for hook context injection: per file
/// its size, import lines, and export signature lines (capped). Deliberately
/// regex-level — the hooks only need high-signal slices, not a full AST.
pub fn build_index(repo: &Path) -> Value {
    fn walk(dir: &Path, repo: &Path, files: &mut Vec<Value>, seen: &mut usize) {
        if *seen >= 2000 {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if path.is_dir() {
                if INDEX_SKIP_DIRS.contains(&name.as_str()) {
                    continue;
                }
                walk(&path, repo, files, seen);
                continue;
            }
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !INDEX_EXTENSIONS.contains(&ext.as_str()) {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(&path) else {
                continue;
            };
            if content.len() > 200_000 {
                continue;
            }
            *seen += 1;
            let rel = path
                .strip_prefix(repo)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let mut imports: Vec<String> = Vec::new();
            let mut exports: Vec<String> = Vec::new();
            for line in content.lines() {
                let trimmed = line.trim();
                if imports.len() < 20
                    && (trimmed.starts_with("import ")
                        || trimmed.starts_with("from ")
                        || trimmed.starts_with("require("))
                {
                    imports.push(trimmed.chars().take(160).collect());
                }
                if exports.len() < 20
                    && (trimmed.starts_with("export ")
                        || trimmed.starts_with("pub fn")
                        || trimmed.starts_with("pub struct")
                        || trimmed.starts_with("fn ")
                        || trimmed.starts_with("def ")
                        || trimmed.starts_with("class "))
                {
                    exports.push(trimmed.chars().take(160).collect());
                }
            }
            files.push(json!({
                "path": rel,
                "sizeChars": content.len(),
                "imports": imports,
                "exports": exports,
            }));
        }
    }
    let mut files: Vec<Value> = Vec::new();
    let mut seen = 0usize;
    walk(repo, repo, &mut files, &mut seen);
    json!({ "files": files })
}

async fn ensure_workspace(
    cfg: &GatesConfig,
    user_key: &str,
    clone_url: Option<&str>,
    clone_token: Option<&str>,
) -> Result<(PathBuf, PathBuf, PathBuf), (StatusCode, Json<serde_json::Value>)> {
    let user_dir = workspaces_base().join(user_key);
    let home = user_dir.join("home");
    let repo = user_dir.join("repo");
    tokio::fs::create_dir_all(&home)
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("home dir: {e}")))?;
    tokio::fs::create_dir_all(&repo)
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("repo dir: {e}")))?;

    let has_git = repo.join(".git").exists();
    if !has_git {
        if let Some(url) = clone_url {
            validate_clone_url(url).map_err(|(code, msg)| api_err(code, msg))?;
            let tokens = crate::clone_token_candidates(clone_token, cfg);
            // Same verified clone path as Cursor/Codex: API check first,
            // token passed during clone, then stripped from .git/config.
            crate::prepare_clone(url, &tokens, &repo, 50)
                .await
                .map_err(|failure| crate::clone_failure_http(&failure))?;
        } else {
            run_git(&["init"], Some(&repo), 60)
                .await
                .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("git init: {e}")))?;
            let _ = tokio::fs::write(
                repo.join(".napier-workspace.txt"),
                "Napier Claude workspace\n",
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

    write_settings(&repo);
    let index = build_index(&repo);
    let index_path = user_dir.join(".napier-index.json");
    if let Ok(text) = serde_json::to_string(&index) {
        let _ = std::fs::write(&index_path, text);
    }
    Ok((user_dir, home, repo))
}

/* ---------------- session ---------------- */

pub struct ClaudeSession {
    pub id: String,
    pub user_key: String,
    pub home: PathBuf,
    repo: PathBuf,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Arc<Mutex<Box<dyn portable_pty::Child + Send>>>,
    tx: broadcast::Sender<String>,
    log: Arc<Mutex<VecDeque<String>>>,
    auth_url: Arc<Mutex<Option<String>>>,
    /// A URL whose code was rejected: kept so the rolling output tail
    /// (which still contains the dead URL text) cannot re-broadcast it
    /// in a tight detect/clear loop with the error recovery below.
    failed_url: Arc<Mutex<Option<String>>>,
    auth_url_at: Arc<Mutex<Option<Instant>>>,
    authenticated: Arc<AtomicBool>,
    /// First-run onboarding prompts already auto-advanced this session.
    auto_advanced: Arc<Mutex<HashSet<String>>>,
    events_path: PathBuf,
}

impl ClaudeSession {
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

pub type ClaudeSessions = Arc<Mutex<HashMap<String, Arc<ClaudeSession>>>>;

fn spawn_claude(
    session_id: &str,
    user_key: &str,
    home: &Path,
    repo: &Path,
    index_path: &Path,
    events_path: PathBuf,
    sessions: ClaudeSessions,
) -> Result<Arc<ClaudeSession>, (StatusCode, String)> {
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

    let mut cmd = crate::pty_command("claude");
    cmd.cwd(repo);
    cmd.env_clear();
    cmd.env("HOME", home);
    cmd.env("TERM", "xterm-256color");
    if let Ok(path) = std::env::var("PATH") {
        cmd.env("PATH", path);
    }
    cmd.env("NAPIER_HOOK_EVENTS", &events_path);
    cmd.env("NAPIER_INDEX", index_path);
    // env_clear() above intentionally drops ambient provider keys
    // (ANTHROPIC_API_KEY etc. must never shadow the user's own login), but
    // a few host vars are load-bearing for process startup on some
    // platforms (SystemRoot on Windows; harmless no-ops on Linux).
    for key in ["SystemRoot", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA"] {
        if let Ok(value) = std::env::var(key) {
            cmd.env(key, value);
        }
    }
    // Windows: Node's os.homedir() reads USERPROFILE, not HOME - forwarding
    // the host USERPROFILE would leak the login into the operator profile
    // (and hide it from is_authenticated, which checks the per-user home).
    // Point USERPROFILE at the isolated home; CLAUDE_CONFIG_DIR pins the
    // config dir explicitly on every platform.
    cmd.env("USERPROFILE", home);
    cmd.env("CLAUDE_CONFIG_DIR", home.join(".claude"));

    let child = pair.slave.spawn_command(cmd).map_err(|e| {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            format!(
                "could not start claude CLI ({e}) — install @anthropic-ai/claude-code in the image"
            ),
        )
    })?;
    let writer = pair.master.take_writer().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("pty writer: {e}"),
        )
    })?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("pty reader: {e}"),
        )
    })?;
    // Keep the slave handle open for the process lifetime: dropping it at
    // spawn time can EOF the child's stdin on some PTY backends (ConPTY).
    // Sessions are capped (MAX_SESSIONS) and handles reclaim at exit; the
    // slave type is not Send, so it cannot live inside the session struct.
    std::mem::forget(pair.slave);

    let (tx, _rx) = broadcast::channel::<String>(256);
    let session = Arc::new(ClaudeSession {
        id: session_id.to_string(),
        user_key: user_key.to_string(),
        home: home.to_path_buf(),
        repo: repo.to_path_buf(),
        writer: Arc::new(Mutex::new(writer)),
        child: Arc::new(Mutex::new(child)),
        tx,
        log: Arc::new(Mutex::new(VecDeque::new())),
        auth_url: Arc::new(Mutex::new(None)),
        failed_url: Arc::new(Mutex::new(None)),
        auth_url_at: Arc::new(Mutex::new(None)),
        auto_advanced: Arc::new(Mutex::new(HashSet::new())),
        authenticated: Arc::new(AtomicBool::new(is_authenticated(home))),
        events_path,
    });

    // Reader thread: PTY bytes → cleaned output events + OAuth URL detection.
    {
        let session = session.clone();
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
                        if let Some(url) = detect_auth_url(&tail) {
                            let is_failed = session
                                .failed_url
                                .lock()
                                .expect("failed url lock")
                                .as_deref()
                                == Some(url.as_str());
                            if !is_failed {
                                let mut stored =
                                    session.auth_url.lock().expect("auth url lock");
                                if stored.as_deref() != Some(url.as_str()) {
                                    *stored = Some(url.clone());
                                    drop(stored);
                                    *session.auth_url_at.lock().expect("auth url at lock") =
                                        Some(Instant::now());
                                    // A fresh URL begins a fresh attempt: the
                                    // next rejection must be recoverable again.
                                    session
                                        .auto_advanced
                                        .lock()
                                        .expect("auto-advanced lock")
                                        .remove("oauth-error");
                                    session.broadcast(json!({ "type": "auth_url", "url": url }));
                                }
                            }
                        }
                        // Rejected code (incomplete / expired / already
                        // used): Claude prints "OAuth error: That code
                        // wasn't accepted... Press Enter to retry". Recover
                        // automatically — clear the dead URL, reset the
                        // auto-advance flags so the retry path re-enters
                        // through the menus, press Enter, and surface the
                        // reason. The next auth_url broadcast updates the
                        // modal link with no user action.
                        // Positional guard: only recover when the error
                        // text appears AFTER the last printed URL (the
                        // rolling tail retains both; a fresh URL printed
                        // after an old error must not be killed by it).
                        let err_at = tail
                            .rfind("OAuth error")
                            .or_else(|| tail.rfind("OAutherror:"));
                        let url_at = tail.rfind("https://claude.ai/oauth/authorize");
                        if err_at.is_some_and(|e| url_at.is_none_or(|u| e > u)) {
                            let fresh = {
                                let mut done =
                                    session.auto_advanced.lock().expect("auto-advanced lock");
                                let f = done.insert("oauth-error".to_string());
                                done.remove("theme");
                                done.remove("login-method");
                                f
                            };
                            if fresh {
                                *session.auth_url.lock().expect("auth url lock") = None;
                                *session.failed_url.lock().expect("failed url lock") = None;
                                // Forget the dead attempt entirely: the
                                // retry reprints the (same) authorize URL,
                                // and a cleared tail + marker lets it be
                                // detected and broadcast as fresh (a new
                                // approval issues a new code for it).
                                tail.clear();
                                session.broadcast(json!({
                                    "type": "error",
                                    "message": "That code wasn't accepted (incomplete, expired, or already used). Napier is fetching a fresh sign-in link…",
                                }));
                                session.broadcast(json!({
                                    "type": "status",
                                    "authenticated": false,
                                    "authUrl": null,
                                }));
                                session.broadcast(json!({
                                    "type": "output",
                                    "text": "\r\n[Napier: code rejected — requesting a fresh sign-in link]\r\n",
                                }));
                                // Delayed, persistent retry Enter: sent
                                // immediately it is buffered before the
                                // retry screen mounts and lost (verified
                                // live). Retry every 1.2s, but stop as soon
                                // as a fresh URL is stored — so we never
                                // submit an empty code at the paste prompt.
                                // The login-method auto-advance fires when
                                // the menu reappears in between.
                                let session_retry = session.clone();
                                std::thread::spawn(move || {
                                    for _ in 0..5 {
                                        std::thread::sleep(Duration::from_millis(1200));
                                        let has_url = session_retry
                                            .auth_url
                                            .lock()
                                            .expect("auth url lock")
                                            .is_some();
                                        if has_url {
                                            break;
                                        }
                                        let _ = session_retry.write_input("\r");
                                    }
                                });
                            }
                        }
                        // First-run onboarding auto-advance: a fresh
                        // CLAUDE_CONFIG_DIR stops at the theme picker,
                        // then the login-method menu — neither prints the
                        // sign-in URL, so the connect modal waited forever
                        // ("Waiting for Claude's sign-in link..."). Press
                        // Enter for the defaults (Auto theme, Claude
                        // account) once per prompt per session. PTY text
                        // arrives space-stripped, so match glued forms.
                        for (key, markers) in [
                            ("theme", ["Choosethetextstyle", "Choose the text style"]),
                            ("login-method", ["Selectloginmethod", "Select login method"]),
                        ] {
                            if markers.iter().any(|m| tail.contains(m)) {
                                let fresh = {
                                    let mut done =
                                        session.auto_advanced.lock().expect("auto-advanced lock");
                                    done.insert(key.to_string())
                                };
                                if fresh {
                                    let _ = session.write_input("\r");
                                    session.broadcast(json!({
                                        "type": "output",
                                        "text": "\r\n[Napier: auto-advanced Claude onboarding prompt]\r\n",
                                    }));
                                }
                            }
                        }
                    }
                    Err(_) => break,
                }
            }
        });
    }

    // Hook-events tailer: hooks append JSON lines; forward them as events.
    {
        let session = session.clone();
        let sessions_for_task = sessions.clone();
        let session_id = session_id.to_string();
        tokio::spawn(async move {
            let mut offset: u64 = 0;
            loop {
                tokio::time::sleep(Duration::from_millis(300)).await;
                {
                    let map = sessions_for_task.lock().expect("sessions lock");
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

    // Auth poller: flip to connected (once) when Claude writes credentials.
    {
        let session = session.clone();
        let sessions_for_task = sessions.clone();
        let session_id = session_id.to_string();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(2)).await;
                {
                    let map = sessions_for_task.lock().expect("sessions lock");
                    if !map.contains_key(&session_id) {
                        break;
                    }
                }
                if !session.authenticated.load(Ordering::Relaxed) && is_authenticated(&session.home)
                {
                    session.authenticated.store(true, Ordering::Relaxed);
                    session.broadcast(json!({ "type": "status", "authenticated": true }));
                }
            }
        });
    }

    Ok(session)
}

/* ---------------- HTTP handlers (sandbox-key, server-to-server) ---------------- */

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeSessionRequest {
    pub user_key: String,
    #[serde(default)]
    pub clone_url: Option<String>,
    /// Per-request clone credential minted by the main worker for the
    /// repo's workspace. Falls back to the server's GITHUB_TOKEN.
    #[serde(default)]
    pub clone_token: Option<String>,
    /// Force a fresh session (kills any existing unauthenticated/stuck one).
    /// Used by the "Restart sign-in" action.
    #[serde(default)]
    pub force: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeSessionResponse {
    pub session_id: String,
    pub authenticated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_url: Option<String>,
    pub running: bool,
}

fn session_view(session: &ClaudeSession) -> ClaudeSessionResponse {
    ClaudeSessionResponse {
        session_id: session.id.clone(),
        authenticated: session.authenticated.load(Ordering::Relaxed),
        auth_url: session.auth_url.lock().expect("auth url lock").clone(),
        running: session.running(),
    }
}

type ApiResult<T> = Result<Json<T>, (StatusCode, Json<Value>)>;

pub(crate) fn api_err(code: StatusCode, message: impl Into<String>) -> (StatusCode, Json<Value>) {
    (code, Json(json!({ "error": message.into() })))
}

pub async fn session_start_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    Json(req): Json<ClaudeSessionRequest>,
) -> ApiResult<ClaudeSessionResponse> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let user_key = sanitize_user_key(&req.user_key).map_err(|(c, m)| api_err(c, m))?;
    let session_id = session_id_for(&user_key);

    // Reuse a live session for this user (their login persists in ~/.claude).
    // Exception: an unauthenticated session whose sign-in link is older
    // than ~8 minutes holds an expired code — kill and respawn so the
    // user gets a fresh link instead of a dead one. A forced restart
    // (user clicked "Restart sign-in") also kills any unauthenticated session.
    {
        let mut map = state.claude_sessions.lock().expect("sessions lock");
        let force_restart = req.force;
        let expired = match map.get(&session_id) {
            Some(e) if e.running() && !e.authenticated.load(Ordering::Relaxed) => e
                .auth_url_at
                .lock()
                .expect("auth url at lock")
                .map(|t| t.elapsed() > Duration::from_secs(8 * 60))
                .unwrap_or(false),
            _ => false,
        };
        let should_kill = match map.get(&session_id) {
            Some(e) if e.running() && !e.authenticated.load(Ordering::Relaxed) => {
                force_restart || expired
            }
            _ => false,
        };
        if should_kill {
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

    if state.claude_sessions.lock().expect("sessions lock").len() >= MAX_SESSIONS {
        return Err(api_err(
            StatusCode::SERVICE_UNAVAILABLE,
            "too many active Claude sessions on this machine — retry shortly",
        ));
    }

    let clone_url = req.clone_url.as_deref().filter(|s| !s.trim().is_empty());
    let (user_dir, home, repo) =
        ensure_workspace(&state.cfg, &user_key, clone_url, req.clone_token.as_deref())
            .await?;
    let index_path = user_dir.join(".napier-index.json");
    let events_path = home.join(".napier-hook-events.jsonl");

    let session = spawn_claude(
        &session_id,
        &user_key,
        &home,
        &repo,
        &index_path,
        events_path,
        state.claude_sessions.clone(),
    )
    .map_err(|(c, m)| api_err(c, m))?;

    state
        .claude_sessions
        .lock()
        .expect("sessions lock")
        .insert(session_id.clone(), session.clone());
    Ok(Json(session_view(&session)))
}

/// Changed files in a workspace repo with HEAD (before) and worktree
/// (after) contents — the exact shape the Worker guard endpoint
/// consumes. Oversized/binary changes are skipped and flagged, never
/// silently passed off as checked.
pub(crate) async fn workspace_diff_files(repo: &Path) -> Value {
    async fn git_text(repo: &Path, args: &[&str]) -> Option<String> {
        tokio::process::Command::new("git")
            .arg("-C")
            .arg(repo)
            .args(args)
            .output()
            .await
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    }
    let status = git_text(repo, &["status", "--porcelain"])
        .await
        .unwrap_or_default();
    let mut paths: Vec<String> = Vec::new();
    for line in status.lines() {
        if line.len() < 4 {
            continue;
        }
        let mut p = line[3..].trim().to_string();
        if let Some(idx) = p.rfind(" -> ") {
            p = p[idx + 4..].to_string();
        }
        if p.is_empty() || p.ends_with('/') {
            continue;
        }
        paths.push(p);
    }
    let total = paths.len();
    let mut files = Vec::new();
    let mut truncated = false;
    for path in paths.iter().take(50) {
        let after_bytes = tokio::fs::read(repo.join(path)).await.unwrap_or_default();
        if after_bytes.iter().take(8192).any(|b| *b == 0) {
            truncated = true; // binary change: reported, not checked
            continue;
        }
        let before = git_text(repo, &["show", &format!("HEAD:{path}")])
            .await
            .unwrap_or_default();
        let cap = 120_000usize;
        let mut after = String::from_utf8_lossy(&after_bytes).into_owned();
        let mut before_c = before;
        if after.len() > cap {
            after = after.chars().take(cap).collect();
            truncated = true;
        }
        if before_c.len() > cap {
            before_c = before_c.chars().take(cap).collect();
            truncated = true;
        }
        files.push(json!({ "path": path, "before": before_c, "after": after }));
    }
    if total > 50 {
        truncated = true;
    }
    let stat = git_text(repo, &["diff", "HEAD", "--stat"])
        .await
        .unwrap_or_default();
    json!({
        "files": files,
        "stat": stat.chars().take(4000).collect::<String>(),
        "truncated": truncated,
        "changed": total,
    })
}

pub async fn diff_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    AxumPath(session_id): AxumPath<String>,
) -> ApiResult<Value> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let session = {
        let map = state.claude_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    }
    .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "unknown Claude session"))?;
    Ok(Json(workspace_diff_files(&session.repo).await))
}

pub async fn session_status_handler(
    State(state): State<crate::ServerState>,
    headers: axum::http::HeaderMap,
    AxumPath(session_id): AxumPath<String>,
) -> ApiResult<ClaudeSessionResponse> {
    crate::require_sandbox(&state.cfg, &headers)?;
    let map = state.claude_sessions.lock().expect("sessions lock");
    match map.get(&session_id) {
        Some(session) => Ok(Json(session_view(session))),
        None => Err(api_err(StatusCode::NOT_FOUND, "unknown Claude session")),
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
        let map = state.claude_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    }
    .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "unknown Claude session"))?;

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
            Json(json!({ "error": "invalid or expired Claude session ticket" })),
        )
            .into_response();
    }
    let session = {
        let map = state.claude_sessions.lock().expect("sessions lock");
        map.get(&session_id).cloned()
    };
    let Some(session) = session else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "unknown Claude session — start it from Napier first" })),
        )
            .into_response();
    };
    ws.on_upgrade(move |socket| handle_socket(socket, session))
}

async fn handle_socket(mut socket: WebSocket, session: Arc<ClaudeSession>) {
    let mut rx = session.tx.subscribe();
    // Replay recent output + current status so a reconnecting UI is whole.
    // (Guard scoped into an owned String first: std MutexGuards are !Send
    // and must never live across an await in this future.)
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
                    "auth_code" => {
                        let code = value["code"].as_str().unwrap_or_default().trim();
                        format!("{code}\r")
                    }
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
    fn strips_ansi_sequences() {
        let raw = "\x1b[36mhello\x1b[0m \x1b[1;31mworld\x1b[0m\nplain\x1b[K!";
        assert_eq!(strip_ansi(raw), "hello world\nplain!");
    }

    #[test]
    fn detects_oauth_url_in_pty_noise() {
        let text =
            "Opening browser… https://claude.ai/oauth/authorize?code=true&client_id=x&state=9 more";
        assert_eq!(
            detect_auth_url(text).as_deref(),
            Some("https://claude.ai/oauth/authorize?code=true&client_id=x&state=9")
        );
        assert_eq!(detect_auth_url("no login here"), None);
        // Space-stripped PTY glue: prompt text fused onto the URL end.
        let glued =
            "Use the URL below to sign in https://claude.ai/oauth/authorize?z-sDGOFN3srHdsUwOcIffa9g01DkI3zmgaokoy9Pz4FVEPastecodehereifprompted>";
        assert_eq!(
            detect_auth_url(glued).as_deref(),
            Some("https://claude.ai/oauth/authorize?z-sDGOFN3srHdsUwOcIffa9g01DkI3zmgaokoy9Pz4FVE")
        );
    }

    #[test]
    fn ticket_verifies_against_shared_vector() {
        // Vector shared with src/lib/claude-ticket.ts (node:crypto HMAC).
        assert!(verify_ticket(
            "test-secret",
            "claude-gh-1",
            1_893_456_000,
            "af74db39882906f39481aac15b550e88f0e25020fa9ae3b53494e80068cfd401"
        ));
        assert!(!verify_ticket(
            "test-secret",
            "claude-gh-1",
            1_893_456_000,
            "af74db39882906f39481aac15b550e88f0e25020fa9ae3b53494e80068cfd402"
        ));
        assert!(!verify_ticket(
            "wrong-secret",
            "claude-gh-1",
            1_893_456_000,
            "af74db39882906f39481aac15b550e88f0e25020fa9ae3b53494e80068cfd401"
        ));
    }

    #[test]
    fn user_key_sanitization() {
        assert!(sanitize_user_key("gh-123").is_ok());
        assert!(sanitize_user_key("../etc").is_err());
        assert!(sanitize_user_key("").is_err());
        assert!(sanitize_user_key("a/b").is_err());
    }

    #[test]
    fn settings_merge_preserves_user_keys_and_adds_hooks() {
        let merged =
            settings_with_hooks(json!({ "model": "opus", "hooks": { "Stop": [{ "hooks": [] }] } }));
        assert_eq!(merged["model"], "opus");
        let hooks = merged["hooks"].as_object().unwrap();
        assert!(hooks.contains_key("UserPromptSubmit"));
        assert!(hooks.contains_key("PreToolUse"));
        assert!(hooks.contains_key("PostToolUse"));
        assert!(hooks.contains_key("Stop"));
        let pre = &hooks["PreToolUse"][0]["matcher"];
        assert_eq!(pre, "Read|Grep");
    }

    #[test]
    fn index_extracts_imports_and_exports() {
        let dir = std::env::temp_dir().join(format!("napier-index-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(
            dir.join("src/a.ts"),
            "import { b } from './b';\nexport function alpha() {}\nexport class Beta {}\nconst x = 1;\n",
        )
        .unwrap();
        std::fs::write(dir.join("node_modules.js"), "export const ignored = 1;\n").unwrap();
        // node_modules as a *file* still indexes by extension; dir skip is for folders.
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(
            dir.join("node_modules/skip.ts"),
            "export const skipped = 1;\n",
        )
        .unwrap();

        let index = build_index(&dir);
        let files = index["files"].as_array().unwrap();
        let a = files
            .iter()
            .find(|f| f["path"] == "src/a.ts")
            .expect("a.ts indexed");
        assert_eq!(a["imports"][0], "import { b } from './b';");
        assert!(a["exports"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e.as_str().unwrap().contains("alpha")));
        assert!(
            !files
                .iter()
                .any(|f| f["path"].as_str().unwrap().contains("skip.ts")),
            "node_modules folder must be skipped"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
