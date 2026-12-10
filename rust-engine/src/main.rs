//! Nykst Rust Engine binary entry point.
//!
//! Runs the code intelligence engine as a gRPC service consumed by the
//! Go backend.

use nykst_engine::{graph, blast_radius, detection, consequence, self_heal, type_impact};
use nykst_engine::{Engine, SourceFile, Language};
use std::collections::HashMap;
use std::path::PathBuf;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt::init();
    tracing::info!("Nykst Rust Engine starting on port 50051");

    let addr = "[::]:50051".parse().unwrap();
    let engine_service = EngineService::default();

    tonic::transport::Server::builder()
        .add_service(nykst_engine_proto::nykst_engine_server::NykstEngineServer::new(engine_service))
        .serve(addr)
        .await?;

    Ok(())
}

#[derive(Default)]
struct EngineService {
    engine: Engine,
}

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

        // Build graph from imports
        for file in engine.files.values() {
            let edges = graph::parse_imports(&file.content, &file.path);
            for edge in &edges {
                engine.add_edge(edge.clone());
            }
        }

        // Run detection
        let findings = engine.detect();

        // Compute blast radius for each changed file
        let mut blast_radii = Vec::new();
        for file in &engine.files {
            let radius = engine.blast_radius(file.0);
            blast_radii.push(nykst_engine_proto::BlastRadius {
                changed_file: radius.changed_file.to_string_lossy().to_string(),
                dependents: radius.dependents.iter().map(|p| p.to_string_lossy().to_string()).collect(),
                transitive_dependents: radius.transitive_dependents.iter().map(|p| p.to_string_lossy().to_string()).collect(),
                level: match radius.level {
                    blast_radius::BlastLevel::Low => "low".to_string(),
                    blast_radius::BlastLevel::Moderate => "moderate".to_string(),
                    blast_radius::BlastLevel::High => "high".to_string(),
                    blast_radius::BlastLevel::Critical => "critical".to_string(),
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
                    crate::Severity::Info => "info".to_string(),
                    crate::Severity::Low => "low".to_string(),
                    crate::Severity::Moderate => "moderate".to_string(),
                    crate::Severity::High => "high".to_string(),
                    crate::Severity::Critical => "critical".to_string(),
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
            fixes: fixes.iter().map(|f| nykst_engine_proto::DeterministicFix {
                path: f.path.to_string_lossy().to_string(),
                original_code: f.original_code.clone(),
                fixed_code: f.fixed_code.clone(),
                changed_lines: f.changed_lines as i32,
                rule_id: f.rule_id.clone(),
            }).collect(),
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

        Ok(tonic::Response::new(nykst_engine_proto::TypeImpactResponse {
            signature_changes: report.signature_changes.iter().map(|sc| nykst_engine_proto::SignatureChange {
                path: sc.path.to_string_lossy().to_string(),
                export: sc.export.clone(),
                before: sc.before.clone(),
                after: sc.after.clone(),
            }).collect(),
        }))
    }
}
