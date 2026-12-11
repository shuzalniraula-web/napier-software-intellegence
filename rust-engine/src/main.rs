//! Nykst Rust Engine binary entry point.
//!
//! Runs the code intelligence engine as a gRPC service consumed by the
//! Go backend.

// tonic-generated service traits use `tonic::Status` (176 bytes) as the error
// type. That is outside this crate's control and not a defect in our code.
#![allow(clippy::result_large_err)]

use nykst_engine::graph;
use nykst_engine::type_impact;
use nykst_engine::{Engine, Language, SourceFile};
use std::collections::HashMap;
use std::path::PathBuf;

pub mod nykst_engine_proto {
    tonic::include_proto!("nykst.engine");
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt::init();
    tracing::info!("Nykst Rust Engine starting on port 50051");

    let addr = "[::]:50051".parse().unwrap();
    let engine_service = EngineService;

    tonic::transport::Server::builder()
        .add_service(
            nykst_engine_proto::nykst_engine_server::NykstEngineServer::new(engine_service),
        )
        .serve(addr)
        .await?;

    Ok(())
}

#[derive(Default)]
struct EngineService;

#[tonic::async_trait]
impl nykst_engine_proto::nykst_engine_server::NykstEngine for EngineService {
    async fn analyze(
        &self,
        request: tonic::Request<nykst_engine_proto::AnalyzeRequest>,
    ) -> Result<tonic::Response<nykst_engine_proto::AnalyzeResponse>, tonic::Status> {
        let req = request.into_inner();
        let mut engine = Engine::new();

        for file in &req.files {
            let sf = SourceFile {
                path: PathBuf::from(&file.path),
                language: match file.language.as_str() {
                    "typescript" => Language::TypeScript,
                    "javascript" => Language::JavaScript,
                    "python" => Language::Python,
                    "go" => Language::Go,
                    "rust" => Language::Rust,
                    "java" => Language::Java,
                    "cpp" => Language::Cpp,
                    _ => Language::Unknown,
                },
                content: file.content.clone(),
                imports: Vec::new(),
                exports: Vec::new(),
                symbols: Vec::new(),
            };
            engine.add_file(sf);
        }

        // Build graph from imports — collect first to avoid borrowing `engine`
        // immutably (files.values()) while mutating it (add_edge).
        let import_edges: Vec<_> = engine
            .files
            .values()
            .flat_map(|file| graph::parse_imports(&file.content, &file.path))
            .collect();
        for edge in &import_edges {
            engine.add_edge(edge.clone());
        }

        // Run detection
        let findings = engine.detect();

        // Compute blast radius for each changed file
        let mut blast_radii = Vec::new();
        for file in &engine.files {
            let radius = engine.blast_radius(file.0);
            blast_radii.push(nykst_engine_proto::BlastRadius {
                changed_file: radius.changed_file.to_string_lossy().to_string(),
                dependents: radius
                    .dependents
                    .iter()
                    .map(|p| p.to_string_lossy().to_string())
                    .collect(),
                transitive_dependents: radius
                    .transitive_dependents
                    .iter()
                    .map(|p| p.to_string_lossy().to_string())
                    .collect(),
                level: match radius.level {
                    nykst_engine::BlastLevel::Low => "low".to_string(),
                    nykst_engine::BlastLevel::Moderate => "moderate".to_string(),
                    nykst_engine::BlastLevel::High => "high".to_string(),
                    nykst_engine::BlastLevel::Critical => "critical".to_string(),
                },
                runtime_dependents: radius.runtime_dependents as i32,
            });
        }

        // Generate deterministic fixes
        let fixes = engine.fix(&findings);

        let findings_proto: Vec<nykst_engine_proto::Finding> = findings
            .iter()
            .map(|f| nykst_engine_proto::Finding {
                rule_id: f.rule_id.clone(),
                severity: match f.severity {
                    nykst_engine::Severity::Info => "info".to_string(),
                    nykst_engine::Severity::Low => "low".to_string(),
                    nykst_engine::Severity::Moderate => "moderate".to_string(),
                    nykst_engine::Severity::High => "high".to_string(),
                    nykst_engine::Severity::Critical => "critical".to_string(),
                },
                path: f.path.to_string_lossy().to_string(),
                line: f.line as i32,
                end_line: f.end_line as i32,
                snippet: f.snippet.clone(),
                evidence: f.evidence.clone(),
                fixable: f.fixable,
            })
            .collect();

        let fixes_proto: Vec<nykst_engine_proto::DeterministicFix> = fixes
            .iter()
            .map(|f| nykst_engine_proto::DeterministicFix {
                path: f.path.to_string_lossy().to_string(),
                original_code: f.original_code.clone(),
                fixed_code: f.fixed_code.clone(),
                changed_lines: f.changed_lines as i32,
                rule_id: f.rule_id.clone(),
            })
            .collect();

        Ok(tonic::Response::new(nykst_engine_proto::AnalyzeResponse {
            findings: findings_proto,
            blast_radii,
            fixes: fixes_proto,
        }))
    }

    async fn heal(
        &self,
        request: tonic::Request<nykst_engine_proto::HealRequest>,
    ) -> Result<tonic::Response<nykst_engine_proto::HealResponse>, tonic::Status> {
        let req = request.into_inner();
        let mut engine = Engine::new();

        for file in &req.files {
            let sf = SourceFile {
                path: PathBuf::from(&file.path),
                language: match file.language.as_str() {
                    "typescript" => Language::TypeScript,
                    "javascript" => Language::JavaScript,
                    "python" => Language::Python,
                    "go" => Language::Go,
                    "rust" => Language::Rust,
                    "java" => Language::Java,
                    "cpp" => Language::Cpp,
                    _ => Language::Unknown,
                },
                content: file.content.clone(),
                imports: Vec::new(),
                exports: Vec::new(),
                symbols: Vec::new(),
            };
            engine.add_file(sf);
        }

        let findings = engine.detect();
        let fixes = engine.fix(&findings);

        Ok(tonic::Response::new(nykst_engine_proto::HealResponse {
            fixes: fixes
                .iter()
                .map(|f| nykst_engine_proto::DeterministicFix {
                    path: f.path.to_string_lossy().to_string(),
                    original_code: f.original_code.clone(),
                    fixed_code: f.fixed_code.clone(),
                    changed_lines: f.changed_lines as i32,
                    rule_id: f.rule_id.clone(),
                })
                .collect(),
            summary: format!("Fixed {} findings deterministically", fixes.len()),
        }))
    }

    async fn type_impact(
        &self,
        request: tonic::Request<nykst_engine_proto::TypeImpactRequest>,
    ) -> Result<tonic::Response<nykst_engine_proto::TypeImpactResponse>, tonic::Status> {
        let req = request.into_inner();

        let mut before_files = HashMap::new();
        let mut after_files = HashMap::new();

        for change in &req.changes {
            if let Some(before) = &change.before {
                before_files.insert(
                    PathBuf::from(&change.path),
                    SourceFile {
                        path: PathBuf::from(&change.path),
                        language: Language::TypeScript,
                        content: before.clone(),
                        imports: Vec::new(),
                        exports: Vec::new(),
                        symbols: Vec::new(),
                    },
                );
            }
            if let Some(after) = &change.after {
                after_files.insert(
                    PathBuf::from(&change.path),
                    SourceFile {
                        path: PathBuf::from(&change.path),
                        language: Language::TypeScript,
                        content: after.clone(),
                        imports: Vec::new(),
                        exports: Vec::new(),
                        symbols: Vec::new(),
                    },
                );
            }
        }

        let report = type_impact::compare(&before_files, &after_files);

        Ok(tonic::Response::new(
            nykst_engine_proto::TypeImpactResponse {
                signature_changes: report
                    .signature_changes
                    .iter()
                    .map(|sc| nykst_engine_proto::SignatureChange {
                        path: sc.path.to_string_lossy().to_string(),
                        export: sc.export.clone(),
                        before: sc.before.clone(),
                        after: sc.after.clone(),
                    })
                    .collect(),
            },
        ))
    }
}
