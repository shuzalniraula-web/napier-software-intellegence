//! Napier core domain types.
//!
//! Strongly typed schemas shared by the blast-risk, silent-drift and
//! resolution engines. Every issue the engines emit is one of these types —
//! there is no stringly-typed issue bag anywhere downstream.
//!
//! Wire format is camelCase JSON (the frontend is TypeScript); enum values
//! are snake_case (`blast_risk`, `signature_change`, …).

pub mod closed;
pub mod collisions;
pub mod consequences;
pub mod depth;
pub mod graph;

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Which of the three detection families an issue belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IssueCategory {
    Open,
    BlastRisk,
    SilentDrift,
}

/// Where an issue is in the autonomous-resolution pipeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResolutionState {
    Detecting,
    Verifying,
    Ready,
    Blocked,
    Resolved,
}

/// What kind of upstream change creates blast exposure.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeType {
    SignatureChange,
    TypeContract,
    SchemaMigration,
    SharedState,
    EnvVar,
}

impl ChangeType {
    pub fn as_str(&self) -> &'static str {
        match self {
            ChangeType::SignatureChange => "signature_change",
            ChangeType::TypeContract => "type_contract",
            ChangeType::SchemaMigration => "schema_migration",
            ChangeType::SharedState => "shared_state",
            ChangeType::EnvVar => "env_var",
        }
    }
}

/// What kind of non-crashing degradation a silent-drift finding is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DriftType {
    BoundaryViolation,
    CircularDep,
    ComplexityRegression,
    NPlusOneQuery,
    UnboundedLoop,
    LatencyCreep,
}

impl DriftType {
    pub fn as_str(&self) -> &'static str {
        match self {
            DriftType::BoundaryViolation => "boundary_violation",
            DriftType::CircularDep => "circular_dep",
            DriftType::ComplexityRegression => "complexity_regression",
            DriftType::NPlusOneQuery => "n_plus_one_query",
            DriftType::UnboundedLoop => "unbounded_loop",
            DriftType::LatencyCreep => "latency_creep",
        }
    }
}

/// One analyzed file. `layer` is only set when the caller can honestly name
/// the architectural layer (`ui`, `service`, `repo`, `db`, …); unknown layers
/// stay `None` and boundary rules skip them instead of guessing.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// Symbols this file imports from its internal dependencies, when known.
    #[serde(default)]
    pub imported_symbols: Vec<String>,
}

/// A directed import edge: `from` imports `to`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepEdge {
    pub from: String,
    pub to: String,
}

/// A changed public/exported symbol — the seed of a blast-radius walk.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedSymbol {
    pub file: String,
    pub symbol: String,
    #[serde(default = "default_change_type")]
    pub change_type: ChangeType,
}

fn default_change_type() -> ChangeType {
    ChangeType::SignatureChange
}

/// One file exposed to a blast-radius origin.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AffectedNode {
    pub file_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    pub hop_distance: u32,
    pub breakage_reason: String,
    /// Deterministic confidence in `0.0..=1.0`.
    pub confidence: f32,
    /// The file through which this node is reached (one hop closer).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

/// The blast payload attached to a `BLAST_RISK` issue. All affected nodes for
/// one `(origin_file, origin_symbol)` change live in exactly one issue.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlastRadiusReport {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_commit: Option<String>,
    pub origin_file: String,
    pub origin_symbol: String,
    pub change_type: ChangeType,
    pub affected_nodes: Vec<AffectedNode>,
    pub total_impacted_files: usize,
}

/// The drift payload attached to a `SILENT_DRIFT` issue.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SilentDriftReport {
    pub drift_type: DriftType,
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_value: Option<f64>,
    pub current_value: f64,
    pub violated_rule_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bisect_first_bad_commit: Option<String>,
    pub detail: String,
}

/// The four gates a patch must pass before it may be called `Ready`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerificationProof {
    pub typecheck_or_build_passed: bool,
    pub tests_passed: bool,
    pub downstream_blast_clear: bool,
    pub zero_new_drift: bool,
}

impl VerificationProof {
    pub fn all_passed(&self) -> bool {
        self.typecheck_or_build_passed
            && self.tests_passed
            && self.downstream_blast_clear
            && self.zero_new_drift
    }

    /// Human-readable names of the gates that have not passed.
    pub fn missing_gates(&self) -> Vec<&'static str> {
        let mut missing = Vec::new();
        if !self.typecheck_or_build_passed {
            missing.push("typecheck/build");
        }
        if !self.tests_passed {
            missing.push("tests");
        }
        if !self.downstream_blast_clear {
            missing.push("downstream blast re-check");
        }
        if !self.zero_new_drift {
            missing.push("zero-new-drift re-check");
        }
        missing
    }

    pub const ALL_GATE_NAMES: [&'static str; 4] = [
        "typecheck/build",
        "tests",
        "downstream blast re-check",
        "zero-new-drift re-check",
    ];
}

/// One human decision offered when an issue is `Blocked`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockerOption {
    pub id: String,
    pub label: String,
    pub impact_summary: String,
}

/// Why an issue is blocked and what a human can choose instead.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockerDecision {
    /// Machine-readable kind, e.g. `conflicting_contract`,
    /// `schema_migration`, `verification_incomplete`.
    pub blocker_type: String,
    pub summary: String,
    pub options: Vec<BlockerOption>,
    pub downstream_impacted_files: usize,
}

/// The resolution half of an `IntelligenceIssue`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolutionOutcome {
    pub state: ResolutionState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verified_patch_diff: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verification_proof: Option<VerificationProof>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocker: Option<BlockerDecision>,
}

/// One issue, in one of the three detection families, with the typed payload
/// for its family attached.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntelligenceIssue {
    pub id: String,
    pub title: String,
    pub category: IssueCategory,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    pub severity: String,
    pub evidence: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blast: Option<BlastRadiusReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drift: Option<SilentDriftReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolution: Option<ResolutionOutcome>,
}

/// An already-reported (open) issue handed to the classifier. The engines do
/// not invent open issues; they only carry and route these.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenIssueInput {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    #[serde(default = "default_severity")]
    pub severity: String,
    #[serde(default)]
    pub evidence: String,
}

fn default_severity() -> String {
    "Medium".to_string()
}

/// A candidate patch for one issue, with whatever proof the caller has.
/// `Ready` requires a non-empty diff *and* a proof with all four gates true.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidatePatch {
    pub issue_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verified_patch_diff: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verification_proof: Option<VerificationProof>,
    /// Structured blocker kind when a human must decide, e.g.
    /// `conflicting_contract`, `missing_secret`, `destructive_migration`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocker_kind: Option<String>,
}

/// Baseline outgoing-edge count for one file (drift delta input).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FanoutBaseline {
    pub file: String,
    pub count: usize,
}

/// One source file handed to the tree-sitter source scan.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInput {
    pub path: String,
    /// `rust`, `typescript` or `tsx`.
    pub language: String,
    pub content: String,
}

/// The classify request: the analyzed graph plus the seeds and baselines the
/// engines are allowed to reason about. Nothing else is assumed.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassifyRequest {
    pub repository: String,
    #[serde(default)]
    pub files: Vec<FileNode>,
    #[serde(default)]
    pub edges: Vec<DepEdge>,
    #[serde(default)]
    pub changed_symbols: Vec<ChangedSymbol>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_hops: Option<u32>,
    /// Architectural layers from lowest to highest privilege of import:
    /// a file may import its own layer or the next one down, never upward
    /// and never skipping a layer.
    #[serde(default)]
    pub ordered_layers: Vec<String>,
    #[serde(default)]
    pub baseline_edges: Vec<DepEdge>,
    #[serde(default)]
    pub baseline_fanout: Vec<FanoutBaseline>,
    #[serde(default)]
    pub sources: Vec<SourceInput>,
    #[serde(default)]
    pub open_issues: Vec<OpenIssueInput>,
    #[serde(default)]
    pub candidates: Vec<CandidatePatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    pub files: usize,
    pub edges: usize,
    pub blast_groups: usize,
    pub drift_findings: usize,
    pub routed_ready: usize,
    pub routed_blocked: usize,
    /// True only when this build actually ran the tree-sitter source scan.
    pub tree_sitter_source_scan: bool,
    /// Honest list of what this run could not see.
    pub limitations: Vec<String>,
}

/// The classify response: issues partitioned into the issue panel's four
/// views, each with its typed payload.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassifyResponse {
    pub repository: String,
    pub generated_at: String,
    pub open: Vec<IntelligenceIssue>,
    pub blast_risk: Vec<IntelligenceIssue>,
    pub silent_drift: Vec<IntelligenceIssue>,
    pub ready: Vec<IntelligenceIssue>,
    pub blocked: Vec<IntelligenceIssue>,
    pub engine: EngineInfo,
}

#[derive(Debug, thiserror::Error)]
pub enum NapierError {
    #[error("confidence {0} is outside 0.0..=1.0")]
    InvalidConfidence(f32),
    #[error("unknown layer: {0}")]
    UnknownLayer(String),
}

pub type NapierResult<T> = Result<T, NapierError>;

/// Hop count for a blast walk: caller value clamped to `1..=12`, default 5.
pub fn clamp_hops(max_hops: Option<u32>) -> u32 {
    max_hops.unwrap_or(5).clamp(1, 12)
}

/// Deterministic confidence for an affected node: decays with hop distance,
/// slightly higher when the dependent provably imports the changed symbol.
pub fn blast_confidence(hop_distance: u32, imports_symbol: bool) -> f32 {
    let base: f32 = match hop_distance {
        0 => 1.0,
        1 => 0.95,
        2 => 0.85,
        3 => 0.74,
        4 => 0.66,
        5 => 0.58,
        _ => 0.50,
    };
    let adjusted = if imports_symbol {
        (base + 0.03).min(0.98)
    } else {
        base
    };
    debug_assert!((0.0..=1.0).contains(&adjusted));
    adjusted
}

/// Id-safe slug: `[A-Za-z0-9_-]` preserved, everything else becomes `-`.
pub fn sanitize_id(raw: &str) -> String {
    let mapped: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = mapped.trim_matches('-');
    if trimmed.is_empty() {
        "unknown".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Dedupe helper preserving first-seen order.
pub fn dedupe_paths(paths: &[String]) -> Vec<String> {
    let mut seen: HashSet<&str> = HashSet::new();
    let mut out = Vec::new();
    for path in paths {
        if seen.insert(path.as_str()) {
            out.push(path.clone());
        }
    }
    out
}

/// Current RFC 3339 timestamp on native builds; empty on wasm (the worker
/// supplies its own clock via `worker::Date`).
#[cfg(not(target_arch = "wasm32"))]
pub fn now_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339()
}

#[cfg(target_arch = "wasm32")]
pub fn now_rfc3339() -> String {
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confidence_decays_with_hops_and_caps() {
        assert!((blast_confidence(1, false) - 0.95).abs() < f32::EPSILON);
        assert!(blast_confidence(2, false) < blast_confidence(1, false));
        assert!((blast_confidence(1, true) - 0.98).abs() < f32::EPSILON);
        assert!((blast_confidence(9, false) - 0.50).abs() < f32::EPSILON);
    }

    #[test]
    fn hops_are_clamped() {
        assert_eq!(clamp_hops(None), 5);
        assert_eq!(clamp_hops(Some(0)), 1);
        assert_eq!(clamp_hops(Some(99)), 12);
    }

    #[test]
    fn proof_requires_all_four_gates() {
        let proof = VerificationProof {
            typecheck_or_build_passed: true,
            tests_passed: true,
            downstream_blast_clear: true,
            zero_new_drift: false,
        };
        assert!(!proof.all_passed());
        assert_eq!(proof.missing_gates(), vec!["zero-new-drift re-check"]);
    }

    #[test]
    fn ids_are_sanitized() {
        assert_eq!(sanitize_id("src/lib/a b.ts"), "src-lib-a-b-ts");
    }
}
