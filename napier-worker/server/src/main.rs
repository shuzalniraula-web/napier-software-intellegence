//! `napier-issues-serve` — native binary for the Fly.io deployment.
//! Binds `0.0.0.0:$PORT` (default 8080). Secrets come from the host
//! environment: `SANDBOX_SHARED_SECRET` (required for /gates/run),
//! `GITHUB_TOKEN` (optional, private-repo clones).

use napier_issues_serve::{router, GatesConfig};

#[tokio::main]
async fn main() {
    let cfg = GatesConfig::from_env();
    if cfg.shared_secret.is_none() {
        eprintln!(
            "[napier-issues] WARNING: SANDBOX_SHARED_SECRET is not set — /gates/run is disabled (fail-closed)"
        );
    }
    let app = router(cfg);
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8080);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port))
        .await
        .expect("bind listener");
    eprintln!("[napier-issues] listening on 0.0.0.0:{port}");
    axum::serve(listener, app).await.expect("server error");
}
