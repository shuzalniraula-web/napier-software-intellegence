//! Napier issue-intelligence worker.
//!
//! Standalone Rust Worker (Option 2) serving exactly one consumer: the
//! Issue panel in the single-repo graph. It receives the stored analysis
//! graph (files, import edges, changed symbols, open issues) and returns
//! issues partitioned into the panel's four views — Open, Blast Risk,
//! Silent Drift, Ready & Blocked — each with its typed engine payload.
//!
//! Honest platform limits, stated in every response's `engine.limitations`
//! and in `GET /health`:
//! - The wasm build has no tree-sitter C grammars, so the source-level scan
//!   (call-in-loop, unbounded loop) does not run here. It runs in the native
//!   crates (`--features tree-sitter`) and in CI.
//! - A Worker cannot run git or gate commands, so `Ready` requires the
//!   caller to supply a verified diff + a complete 4-gate proof. Anything
//!   else routes to `Blocked` with the missing gates named.

use napier_core::{
    clamp_hops, ClassifyRequest, ClassifyResponse, EngineInfo, IntelligenceIssue, IssueCategory,
};

/// Service identity returned by `GET /health`.
pub fn health_value() -> serde_json::Value {
    serde_json::json!({
        "ok": true,
        "service": "napier-issues",
        "engines": ["napier-core", "napier-blast", "napier-drift", "napier-orchestrator"],
        "treeSitterSourceScan": cfg!(feature = "tree-sitter"),
        "sandboxExecution": false,
        "note": "wasm worker: no git/sandbox execution; Ready requires caller-supplied 4-gate proof",
    })
}

fn normalize_open(req: &ClassifyRequest) -> Vec<IntelligenceIssue> {
    req.open_issues
        .iter()
        .map(|open| IntelligenceIssue {
            id: open.id.clone(),
            title: open.title.clone(),
            category: IssueCategory::Open,
            file: open.file.clone(),
            symbol: open.symbol.clone(),
            severity: open.severity.clone(),
            evidence: open.evidence.clone(),
            blast: None,
            drift: None,
            resolution: None,
        })
        .collect()
}

/// The pure classify pipeline shared by the wasm fetch handler and native
/// tests. `generated_at` is supplied by the caller (worker::Date on wasm,
/// chrono on native) so no clock is assumed here.
pub fn classify(req: ClassifyRequest, generated_at: &str) -> ClassifyResponse {
    let max_hops = clamp_hops(req.max_hops);
    let mut limitations: Vec<String> = Vec::new();

    let (mut blast, blast_limits) = napier_blast::analyze(
        &req.files,
        &req.edges,
        &req.changed_symbols,
        req.origin_commit.as_deref(),
        max_hops,
    );
    limitations.extend(blast_limits);

    let (mut drift, drift_limits) = napier_drift::analyze(
        &req.files,
        &req.edges,
        &req.ordered_layers,
        &req.baseline_edges,
        &req.baseline_fanout,
        &req.sources,
    );
    limitations.extend(drift_limits);

    #[cfg(feature = "tree-sitter")]
    {
        let scanned = napier_drift::source_scan::scan_sources(&req.sources);
        drift.extend(scanned);
    }
    // Without the tree-sitter feature the drift engine already reported
    // "sources supplied but no source scan ran" in its limitations.

    let mut open = normalize_open(&req);
    napier_orchestrator::route_all(&mut open, &req.candidates);
    napier_orchestrator::route_all(&mut blast, &req.candidates);
    napier_orchestrator::route_all(&mut drift, &req.candidates);
    // Totals are recomputed from the attached outcomes so the ready/blocked
    // partitions below can never disagree with the engine counts.
    let count_state = |issues: &[IntelligenceIssue], ready: bool| -> usize {
        issues
            .iter()
            .filter(|i| {
                i.resolution
                    .as_ref()
                    .is_some_and(|r| (r.state == napier_core::ResolutionState::Ready) == ready)
            })
            .count()
    };
    let routed_ready =
        count_state(&open, true) + count_state(&blast, true) + count_state(&drift, true);
    let routed_blocked =
        count_state(&open, false) + count_state(&blast, false) + count_state(&drift, false);

    let ready: Vec<IntelligenceIssue> = open
        .iter()
        .chain(blast.iter())
        .chain(drift.iter())
        .filter(|i| {
            i.resolution
                .as_ref()
                .is_some_and(|r| r.state == napier_core::ResolutionState::Ready)
        })
        .cloned()
        .collect();
    let blocked: Vec<IntelligenceIssue> = open
        .iter()
        .chain(blast.iter())
        .chain(drift.iter())
        .filter(|i| {
            i.resolution
                .as_ref()
                .is_some_and(|r| r.state == napier_core::ResolutionState::Blocked)
        })
        .cloned()
        .collect();

    let blast_groups = blast.len();
    let drift_findings = drift.len();
    ClassifyResponse {
        repository: req.repository.clone(),
        generated_at: generated_at.to_string(),
        open,
        blast_risk: blast,
        silent_drift: drift,
        ready,
        blocked,
        engine: EngineInfo {
            files: req.files.len(),
            edges: req.edges.len(),
            blast_groups,
            drift_findings,
            routed_ready,
            routed_blocked,
            tree_sitter_source_scan: cfg!(feature = "tree-sitter"),
            limitations,
        },
    }
}

/// [`napier_core::depth::compute_depths`] serialized for the wire.
pub fn depth_value(req: napier_core::depth::DepthRequest, generated_at: &str) -> serde_json::Value {
    let response = napier_core::depth::compute_depths(&req, generated_at);
    serde_json::to_value(&response)
        .unwrap_or_else(|e| serde_json::json!({ "error": format!("serialization failed: {e}") }))
}

/// [`napier_core::closed::compute_closed`] serialized for the wire.
pub fn closed_value(
    req: napier_core::closed::ClosedRequest,
    generated_at: &str,
) -> serde_json::Value {
    let response = napier_core::closed::compute_closed(&req, generated_at);
    serde_json::to_value(&response)
        .unwrap_or_else(|e| serde_json::json!({ "error": format!("serialization failed: {e}") }))
}

/// [`napier_core::collisions::compute_collisions`] serialized for the wire.
pub fn collisions_value(req: napier_core::collisions::CollisionsRequest) -> serde_json::Value {
    let response = napier_core::collisions::compute_collisions(&req);
    serde_json::to_value(&response)
        .unwrap_or_else(|e| serde_json::json!({ "error": format!("serialization failed: {e}") }))
}

/// [`napier_core::consequences::record_consequence`] serialized for the wire.
/// Validation failures come back as `{ "error": ... }` — a record the engine
/// cannot trust is never silently stored.
pub fn consequences_record_value(
    req: napier_core::consequences::RecordRequest,
) -> serde_json::Value {
    match napier_core::consequences::record_consequence(&req) {
        Ok(response) => serde_json::to_value(&response).unwrap_or_else(
            |e| serde_json::json!({ "error": format!("serialization failed: {e}") }),
        ),
        Err(e) => serde_json::json!({ "error": e }),
    }
}

/// [`napier_core::consequences::query_consequences`] serialized for the wire.
pub fn consequences_query_value(req: napier_core::consequences::QueryRequest) -> serde_json::Value {
    let response = napier_core::consequences::query_consequences(&req);
    serde_json::to_value(&response)
        .unwrap_or_else(|e| serde_json::json!({ "error": format!("serialization failed: {e}") }))
}

/// [`classify`] serialized for the wire.
pub fn classify_value(req: ClassifyRequest, generated_at: &str) -> serde_json::Value {
    let response = classify(req, generated_at);
    serde_json::to_value(&response)
        .unwrap_or_else(|e| serde_json::json!({ "error": format!("serialization failed: {e}") }))
}

#[cfg(target_arch = "wasm32")]
mod wasm_fetch {
    use worker::*;

    fn with_cors(mut response: Response) -> Result<Response> {
        let headers = response.headers_mut();
        headers.set("Access-Control-Allow-Origin", "*")?;
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")?;
        headers.set("Access-Control-Allow-Headers", "Content-Type")?;
        Ok(response)
    }

    fn json_response(value: &serde_json::Value) -> Result<Response> {
        with_cors(Response::from_json(value)?)
    }

    #[event(fetch)]
    pub async fn main(mut req: Request, _env: Env, _ctx: Context) -> Result<Response> {
        let path = req.path();
        match (req.method(), path.as_str()) {
            (Method::Get, "/" | "/health") => json_response(&super::health_value()),
            (Method::Post, "/classify") => {
                let body = match req.json::<serde_json::Value>().await {
                    Ok(value) => value,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("request body is not valid JSON: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let request: napier_core::ClassifyRequest = match serde_json::from_value(body) {
                    Ok(request) => request,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("invalid classify request: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let generated_at = worker::Date::now().to_string();
                let value = super::classify_value(request, &generated_at);
                json_response(&value)
            }
            (Method::Post, "/depth") => {
                let body = match req.json::<serde_json::Value>().await {
                    Ok(value) => value,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("request body is not valid JSON: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let request: napier_core::depth::DepthRequest = match serde_json::from_value(body) {
                    Ok(request) => request,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("invalid depth request: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let generated_at = worker::Date::now().to_string();
                let value = super::depth_value(request, &generated_at);
                json_response(&value)
            }
            (Method::Post, "/closed") => {
                let body = match req.json::<serde_json::Value>().await {
                    Ok(value) => value,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("request body is not valid JSON: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let request: napier_core::closed::ClosedRequest = match serde_json::from_value(body)
                {
                    Ok(request) => request,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("invalid closed-issue request: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let generated_at = worker::Date::now().to_string();
                let value = super::closed_value(request, &generated_at);
                json_response(&value)
            }
            (Method::Post, "/collisions") => {
                let body = match req.json::<serde_json::Value>().await {
                    Ok(value) => value,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("request body is not valid JSON: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let request: napier_core::collisions::CollisionsRequest =
                    match serde_json::from_value(body) {
                        Ok(request) => request,
                        Err(e) => {
                            return with_cors(Response::from_json(&serde_json::json!({
                                "error": format!("invalid collisions request: {e}")
                            }))?)
                            .map(|r| r.with_status(400));
                        }
                    };
                let value = super::collisions_value(request);
                json_response(&value)
            }
            (Method::Post, "/consequences/record") => {
                let body = match req.json::<serde_json::Value>().await {
                    Ok(value) => value,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("request body is not valid JSON: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let request: napier_core::consequences::RecordRequest =
                    match serde_json::from_value(body) {
                        Ok(request) => request,
                        Err(e) => {
                            return with_cors(Response::from_json(&serde_json::json!({
                                "error": format!("invalid consequence record request: {e}")
                            }))?)
                            .map(|r| r.with_status(400));
                        }
                    };
                let value = super::consequences_record_value(request);
                json_response(&value)
            }
            (Method::Post, "/consequences/query") => {
                let body = match req.json::<serde_json::Value>().await {
                    Ok(value) => value,
                    Err(e) => {
                        return with_cors(Response::from_json(&serde_json::json!({
                            "error": format!("request body is not valid JSON: {e}")
                        }))?)
                        .map(|r| r.with_status(400));
                    }
                };
                let request: napier_core::consequences::QueryRequest =
                    match serde_json::from_value(body) {
                        Ok(request) => request,
                        Err(e) => {
                            return with_cors(Response::from_json(&serde_json::json!({
                                "error": format!("invalid consequence query request: {e}")
                            }))?)
                            .map(|r| r.with_status(400));
                        }
                    };
                let value = super::consequences_query_value(request);
                json_response(&value)
            }
            (Method::Options, _) => {
                let response = Response::empty()?.with_status(204);
                with_cors(response)
            }
            _ => with_cors(Response::from_json(&serde_json::json!({
                "error": "not found",
                "routes": ["GET /health", "POST /classify", "POST /depth", "POST /closed", "POST /collisions", "POST /consequences/record", "POST /consequences/query"]
            }))?)
            .map(|r| r.with_status(404)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request_json() -> serde_json::Value {
        serde_json::json!({
            "repository": "example/repo",
            "files": [
                {"path": "src/a.ts", "layer": "service"},
                {"path": "src/b.ts", "layer": "service", "importedSymbols": ["foo"]},
                {"path": "src/c.ts", "layer": "ui"},
                {"path": "src/d.ts", "layer": "ui"},
                {"path": "src/e.ts", "layer": "ui"}
            ],
            "edges": [
                {"from": "src/b.ts", "to": "src/a.ts"},
                {"from": "src/c.ts", "to": "src/b.ts"},
                {"from": "src/d.ts", "to": "src/e.ts"},
                {"from": "src/e.ts", "to": "src/d.ts"}
            ],
            "changedSymbols": [
                {"file": "src/a.ts", "symbol": "foo", "changeType": "signature_change"}
            ],
            "originCommit": "deadbeef",
            "orderedLayers": ["ui", "service", "repo", "db"],
            "openIssues": [
                {"id": "42", "title": "Crash in foo", "file": "src/a.ts", "severity": "High", "evidence": "stack"}
            ],
            "candidates": []
        })
    }

    #[test]
    fn classify_end_to_end_partitions_all_four_views() {
        let req: ClassifyRequest =
            serde_json::from_value(request_json()).expect("request deserializes");
        let value = classify_value(req, "2026-12-11T00:00:00Z");
        let blast = value["blastRisk"].as_array().expect("blastRisk array");
        assert_eq!(blast.len(), 1);
        let affected = blast[0]["blast"]["affectedNodes"].as_array().unwrap();
        assert_eq!(affected.len(), 2, "b at hop1, c at hop2: {affected:?}");
        assert_eq!(affected[0]["hopDistance"], 1);
        assert_eq!(affected[1]["hopDistance"], 2);

        let drift = value["silentDrift"].as_array().unwrap();
        assert!(
            drift
                .iter()
                .any(|d| d["drift"]["driftType"] == "circular_dep"),
            "cycle d<->e must be found by Tarjan: {drift:?}"
        );
        let ready = value["ready"].as_array().unwrap();
        assert!(
            ready.is_empty(),
            "no candidate proof => nothing may be Ready"
        );
        let blocked = value["blocked"].as_array().unwrap();
        assert!(
            !blocked.is_empty(),
            "unverified issues must route to Blocked"
        );
        assert_eq!(value["open"].as_array().unwrap().len(), 1);
        assert_eq!(value["engine"]["routedReady"], 0);
        assert!(value["engine"]["routedBlocked"].as_u64().unwrap() >= 2);
        assert_eq!(value["generatedAt"], "2026-12-11T00:00:00Z");
    }

    #[test]
    fn boundary_violation_from_ui_to_repo_is_reported() {
        let mut value = request_json();
        value["edges"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({"from": "src/c.ts", "to": "src/a.ts"}));
        // c.ts is ui, a.ts is service: adjacent, allowed. Make a.ts repo:
        value["files"][0]["layer"] = serde_json::json!("repo");
        let req: ClassifyRequest = serde_json::from_value(value).unwrap();
        let out = classify_value(req, "t");
        let drift = out["silentDrift"].as_array().unwrap();
        assert!(
            drift
                .iter()
                .any(|d| d["drift"]["driftType"] == "boundary_violation"),
            "{drift:?}"
        );
    }

    #[test]
    fn ready_requires_proof_end_to_end() {
        let mut value = request_json();
        value["candidates"] = serde_json::json!([{
            "issueId": "42",
            "verifiedPatchDiff": "-bad\n+good",
            "verificationProof": {
                "typecheckOrBuildPassed": true,
                "testsPassed": true,
                "downstreamBlastClear": true,
                "zeroNewDrift": true
            }
        }]);
        let req: ClassifyRequest = serde_json::from_value(value).unwrap();
        let out = classify_value(req, "t");
        let ready = out["ready"].as_array().unwrap();
        assert_eq!(ready.len(), 1);
        assert_eq!(ready[0]["id"], "42");
        assert_eq!(ready[0]["resolution"]["state"], "ready");
    }

    #[cfg(feature = "tree-sitter")]
    #[test]
    fn native_build_scans_sources_for_loop_calls() {
        let mut value = request_json();
        value["sources"] = serde_json::json!([{
            "path": "src/load.rs",
            "language": "rust",
            "content": "fn load_all(db: &Db, ids: &[i32]) { for id in ids { db.execute_query(id); } }"
        }]);
        let req: ClassifyRequest = serde_json::from_value(value).unwrap();
        let out = classify_value(req, "t");
        let drift = out["silentDrift"].as_array().unwrap();
        assert!(
            drift
                .iter()
                .any(|d| d["drift"]["driftType"] == "n_plus_one_query"),
            "{drift:?}"
        );
        assert_eq!(out["engine"]["treeSitterSourceScan"], true);
    }

    #[test]
    fn health_states_wasm_limits_honestly() {
        let health = health_value();
        // Matches this build's actual capability — false in the wasm worker
        // build, true only in native builds compiled with the feature.
        assert_eq!(
            health["treeSitterSourceScan"],
            cfg!(feature = "tree-sitter")
        );
        assert_eq!(health["sandboxExecution"], false);
    }
}
