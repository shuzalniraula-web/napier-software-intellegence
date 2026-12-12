//! `napier-issues-serve` — native binary for the Fly.io deployment.
//! Binds `0.0.0.0:$PORT` (default 8080). Secrets come from the host
//! environment: `SANDBOX_SHARED_SECRET` (required for /gates/run),
//! `GITHUB_TOKEN` (optional, private-repo clones).
//!
//! When `GO_BACKEND_BIN` points to the Go orchestrator binary, it is
//! launched as a loopback sidecar on `GO_BACKEND_PORT` (default 8081).
//! `/go/depth` then routes issue depth through Go → Rust: Go owns job
//! orchestration, Rust computes every verdict. No LLM on this path.

use napier_issues_serve::{router, GatesConfig};
use std::process::Stdio;

#[tokio::main]
async fn main() {
    let cfg = GatesConfig::from_env();
    if cfg.shared_secret.is_none() {
        eprintln!(
            "[napier-issues] WARNING: SANDBOX_SHARED_SECRET is not set — /gates/run is disabled (fail-closed)"
        );
    }

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8080);
    let go_port: u16 = std::env::var("GO_BACKEND_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8081);
    std::env::set_var(
        "RUST_DEPTH_URL",
        std::env::var("RUST_DEPTH_URL")
            .unwrap_or_else(|_| format!("http://127.0.0.1:{port}/depth")),
    );
    std::env::set_var(
        "RUST_CLOSED_URL",
        std::env::var("RUST_CLOSED_URL")
            .unwrap_or_else(|_| format!("http://127.0.0.1:{port}/closed")),
    );

    // Go sidecar: orchestration boundary for depth, MCP analyze and jobs.
    // Failures are logged, never fatal — Rust classification and the
    // existing Cloudflare fallback keep working without it.
    let mut go_child = None;
    if let Ok(bin) = std::env::var("GO_BACKEND_BIN") {
        if !bin.trim().is_empty() && std::path::Path::new(&bin).exists() {
            match tokio::process::Command::new(&bin)
                .env("PORT", go_port.to_string())
                .env("RUST_DEPTH_URL", format!("http://127.0.0.1:{port}/depth"))
                .stdout(Stdio::inherit())
                .stderr(Stdio::inherit())
                .spawn()
            {
                Ok(child) => {
                    eprintln!("[napier-issues] Go orchestrator sidecar started on :{go_port}");
                    go_child = Some(child);
                }
                Err(e) => eprintln!("[napier-issues] Go sidecar failed to start: {e}"),
            }
        }
    }

    let app = router(cfg);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port))
        .await
        .expect("bind listener");
    eprintln!("[napier-issues] listening on 0.0.0.0:{port}");
    axum::serve(listener, app).await.expect("server error");

    if let Some(mut child) = go_child {
        let _ = child.kill().await;
    }
}
