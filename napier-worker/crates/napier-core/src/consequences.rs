//! Consequences memory — what past changes did to the system, in Rust.
//!
//! The deterministic core behind Napier's consequence memory: when a change
//! touches a node, its dependencies, a contract, or a pod, the engine
//! answers "what happened last time something related changed, and what did
//! we learn?" from stored consequence records.
//!
//! Pure and deterministic, like every other engine here: the caller owns
//! persistence (Supabase storage layer) and supplies stored records;
//! `normalize_consequence` validates a raw record into its stored form
//! (the storage contract), `query_consequences` retrieves the records
//! related to a target, and `summarize_lessons` aggregates them per path.
//! No I/O, no clocks, no model calls — timestamps arrive on the record.

use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::BTreeMap;

/// What kind of upstream change produced the consequence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceKind {
    Change,
    PullRequest,
    Incident,
}

/// The verified outcome of the source change. `Unknown` means the outcome
/// was recorded but CI/deploy never confirmed it — never presented as fact.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Broke,
    Held,
    Unknown,
}

impl Outcome {
    pub fn as_str(&self) -> &'static str {
        match self {
            Outcome::Broke => "broke",
            Outcome::Held => "held",
            Outcome::Unknown => "unknown",
        }
    }
}

/// How much the consequence mattered. Ranked for query ordering.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Low,
    Medium,
    High,
    Critical,
}

impl Severity {
    pub fn as_str(&self) -> &'static str {
        match self {
            Severity::Low => "low",
            Severity::Medium => "medium",
            Severity::High => "high",
            Severity::Critical => "critical",
        }
    }
    pub fn rank(&self) -> u8 {
        match self {
            Severity::Low => 0,
            Severity::Medium => 1,
            Severity::High => 2,
            Severity::Critical => 3,
        }
    }
}

impl Default for Severity {
    fn default() -> Self {
        Severity::Low
    }
}

impl Default for Outcome {
    fn default() -> Self {
        Outcome::Unknown
    }
}

impl Default for SourceKind {
    fn default() -> Self {
        SourceKind::Change
    }
}

/// One stored consequence: a past change (or incident), what it touched in
/// the Org -> Domain -> Pod -> Repo graph, what actually happened, and the
/// lesson the company carries forward. This is the storage contract — the
/// shape the storage layer persists and later queries hand back verbatim.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsequenceRecord {
    /// Stable identity. Derived at store time when empty:
    /// `{repository}:{source_ref}:{path-or-repository}`.
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub source_kind: SourceKind,
    /// PR number, commit sha, or incident id — the source change's ref.
    pub source_ref: String,
    /// `owner/name`.
    pub repository: String,
    /// File or directory touched, normalized (`src/billing`). None = whole repo.
    #[serde(default)]
    pub path: Option<String>,
    /// Graph node id (`{repository}:{path}`), derived at store time when absent.
    #[serde(default)]
    pub node_id: Option<String>,
    /// Affected pods by org unit id (`pod:payments`), owner pod first.
    #[serde(default)]
    pub pod_ids: Vec<String>,
    /// Affected domains by org unit id.
    #[serde(default)]
    pub domain_ids: Vec<String>,
    /// Boundary contracts touched or consumed (contract ids).
    #[serde(default)]
    pub contract_ids: Vec<String>,
    /// Upstream nodes/paths this change depended on.
    #[serde(default)]
    pub dependencies: Vec<String>,
    #[serde(default)]
    pub severity: Severity,
    #[serde(default)]
    pub outcome: Outcome,
    /// RFC3339 timestamp supplied by the caller at occurrence time.
    pub occurred_at: String,
    /// The lesson / living invariant, in plain words. Required: a record
    /// without a lesson is an event, not a consequence.
    pub lesson: String,
    #[serde(default)]
    pub evidence_refs: Vec<String>,
}

impl ConsequenceRecord {
    /// The graph node this record attaches to, deriving it the same way
    /// `normalize_consequence` does (so stored and raw records query alike).
    pub fn node(&self) -> String {
        if let Some(node) = &self.node_id {
            if !node.trim().is_empty() {
                return node.clone();
            }
        }
        match &self.path {
            Some(path) if !path.trim().is_empty() => {
                format!("{}:{}", self.repository, normalize_path(path))
            }
            _ => self.repository.clone(),
        }
    }
}

fn normalize_path(raw: &str) -> String {
    let mut p = raw.replace('\\', "/");
    while let Some(stripped) = p.strip_prefix("./") {
        p = stripped.to_string();
    }
    p = p.strip_prefix('/').unwrap_or(&p).to_string();
    while p.len() > 1 && p.ends_with('/') {
        p.pop();
    }
    p.trim().to_string()
}

fn dedupe_preserving(items: &[String]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let trimmed = item.trim().to_string();
        if !trimmed.is_empty() && seen.insert(trimmed.clone()) {
            out.push(trimmed);
        }
    }
    out
}

/// Validates a raw record and puts it in stored form — the "store" step of
/// the engine. Rejects records that cannot be trusted as memory: no lesson,
/// no source ref, malformed repository, or no timestamp.
pub fn normalize_consequence(raw: &ConsequenceRecord) -> Result<ConsequenceRecord, String> {
    let repository = raw.repository.trim().to_string();
    let (owner, repo) = repository
        .split_once('/')
        .ok_or_else(|| format!("repository must look like owner/name, got {repository:?}"))?;
    if owner.trim().is_empty()
        || repo.trim().is_empty()
        || repository.chars().any(char::is_whitespace)
    {
        return Err(format!(
            "repository must look like owner/name, got {repository:?}"
        ));
    }
    if raw.source_ref.trim().is_empty() {
        return Err("source_ref is required (PR number, commit sha, or incident id)".into());
    }
    if raw.occurred_at.trim().is_empty() {
        return Err("occurred_at is required (RFC3339 timestamp)".into());
    }
    if raw.lesson.trim().is_empty() {
        return Err("lesson is required — a consequence without a lesson is just an event".into());
    }

    let path = raw
        .path
        .as_ref()
        .map(|p| normalize_path(p))
        .filter(|p| !p.is_empty());
    let node_id = match &raw.node_id {
        Some(node) if !node.trim().is_empty() => Some(node.trim().to_string()),
        _ => None,
    };
    let id = if raw.id.trim().is_empty() {
        format!(
            "{}:{}:{}",
            repository,
            raw.source_ref.trim(),
            path.clone().unwrap_or_else(|| repository.clone())
        )
    } else {
        raw.id.trim().to_string()
    };

    Ok(ConsequenceRecord {
        id,
        source_kind: raw.source_kind,
        source_ref: raw.source_ref.trim().to_string(),
        repository,
        path,
        node_id,
        pod_ids: dedupe_preserving(&raw.pod_ids),
        domain_ids: dedupe_preserving(&raw.domain_ids),
        contract_ids: dedupe_preserving(&raw.contract_ids),
        dependencies: dedupe_preserving(
            &raw.dependencies
                .iter()
                .map(|d| normalize_path(d))
                .collect::<Vec<_>>(),
        ),
        severity: raw.severity,
        outcome: raw.outcome,
        occurred_at: raw.occurred_at.trim().to_string(),
        lesson: raw.lesson.trim().to_string(),
        evidence_refs: dedupe_preserving(&raw.evidence_refs),
    })
}

/// Request to store one consequence. The response is the normalized record
/// in stored form — exactly what the storage layer persists.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordRequest {
    pub record: ConsequenceRecord,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordResponse {
    pub stored: ConsequenceRecord,
}

pub fn record_consequence(req: &RecordRequest) -> Result<RecordResponse, String> {
    Ok(RecordResponse {
        stored: normalize_consequence(&req.record)?,
    })
}

/// A related-target query: every provided facet must match (AND). Path and
/// dependency matching are segment-aware ("related area"), so a change to
/// `src/billing/charge.ts` surfaces consequences recorded on `src/billing`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsequenceQuery {
    #[serde(default)]
    pub repository: Option<String>,
    #[serde(default)]
    pub node_id: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub pod_id: Option<String>,
    #[serde(default)]
    pub domain_id: Option<String>,
    #[serde(default)]
    pub contract_id: Option<String>,
    #[serde(default)]
    pub dependency: Option<String>,
    /// Outcome filter; empty means all outcomes.
    #[serde(default)]
    pub outcomes: Vec<Outcome>,
    /// Max matches returned (after sorting). None = engine default of 25.
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryRequest {
    #[serde(default)]
    pub records: Vec<ConsequenceRecord>,
    pub query: ConsequenceQuery,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResponse {
    pub matches: Vec<ConsequenceRecord>,
    /// Matches before limiting.
    pub total: usize,
}

/// Segment-aware relatedness: equal, or one path inside the other's tree.
fn related_path(a: &str, b: &str) -> bool {
    let (a, b) = (normalize_path(a), normalize_path(b));
    if a.is_empty() || b.is_empty() {
        return a == b;
    }
    a == b
        || a.starts_with(&format!("{b}/"))
        || b.starts_with(&format!("{a}/"))
}

fn record_matches(record: &ConsequenceRecord, query: &ConsequenceQuery) -> bool {
    if let Some(repo) = &query.repository {
        if record.repository != repo.trim() {
            return false;
        }
    }
    if let Some(node) = &query.node_id {
        if record.node() != node.trim() {
            return false;
        }
    }
    if let Some(path) = &query.path {
        match &record.path {
            // A whole-repo record (no path) is related to every path in its repo.
            None => {}
            Some(record_path) => {
                if !related_path(record_path, path) {
                    return false;
                }
            }
        }
    }
    if let Some(pod) = &query.pod_id {
        if !record.pod_ids.iter().any(|p| p == pod.trim()) {
            return false;
        }
    }
    if let Some(domain) = &query.domain_id {
        if !record.domain_ids.iter().any(|d| d == domain.trim()) {
            return false;
        }
    }
    if let Some(contract) = &query.contract_id {
        if !record.contract_ids.iter().any(|c| c == contract.trim()) {
            return false;
        }
    }
    if let Some(dependency) = &query.dependency {
        let wanted = normalize_path(dependency);
        // Dependencies may be recorded as bare paths or full node ids
        // (`repo:path`); compare against both readings.
        let hit = record.dependencies.iter().any(|dep| {
            let dep_path = dep
                .split_once(':')
                .map(|(_, rest)| rest.to_string())
                .unwrap_or_else(|| dep.clone());
            related_path(&normalize_path(&dep_path), &wanted)
                || dep.trim() == dependency.trim()
        });
        if !hit {
            return false;
        }
    }
    if !query.outcomes.is_empty() && !query.outcomes.contains(&record.outcome) {
        return false;
    }
    true
}

/// Retrieves stored consequences related to the target, most severe first,
/// then most recent, then by id — fully deterministic for a given input set.
pub fn query_consequences(req: &QueryRequest) -> QueryResponse {
    let mut matches: Vec<ConsequenceRecord> = req
        .records
        .iter()
        .filter(|r| record_matches(r, &req.query))
        .cloned()
        .collect();
    matches.sort_by(|a, b| {
        b.severity
            .rank()
            .cmp(&a.severity.rank())
            .then_with(|| b.occurred_at.cmp(&a.occurred_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    let total = matches.len();
    let limit = req.query.limit.unwrap_or(25);
    matches.truncate(limit);
    QueryResponse { matches, total }
}

/// Per-path aggregation of stored consequences — the lesson a change should
/// surface when it touches this path ("here, 3 of 5 broke; guard stronger").
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonSummary {
    pub repository: String,
    pub path: Option<String>,
    pub records: usize,
    pub broke: usize,
    pub held: usize,
    pub unknown: usize,
    pub break_rate_percent: f64,
    pub top_severity: String,
    pub pod_ids: Vec<String>,
    pub contract_ids: Vec<String>,
    /// Lesson text of the most recent severe record — the living invariant.
    pub lesson: String,
}

/// Groups records by (repository, path): most-broken groups first.
pub fn summarize_lessons(records: &[ConsequenceRecord]) -> Vec<LessonSummary> {
    let mut groups: BTreeMap<(String, Option<String>), Vec<&ConsequenceRecord>> = BTreeMap::new();
    for record in records {
        groups
            .entry((record.repository.clone(), record.path.clone()))
            .or_default()
            .push(record);
    }

    let mut summaries: Vec<LessonSummary> = groups
        .into_iter()
        .map(|((repository, path), group)| {
            let broke = group.iter().filter(|r| r.outcome == Outcome::Broke).count();
            let held = group.iter().filter(|r| r.outcome == Outcome::Held).count();
            let unknown = group.len() - broke - held;
            let resolved = broke + held;
            let break_rate_percent = if resolved > 0 {
                (broke as f64 / resolved as f64) * 100.0
            } else {
                0.0
            };
            let top = group
                .iter()
                .max_by_key(|r| Reverse(r.severity.rank()))
                .map(|r| r.severity)
                .unwrap_or(Severity::Low);
            let mut pods: Vec<String> = Vec::new();
            let mut contracts: Vec<String> = Vec::new();
            for r in &group {
                for p in &r.pod_ids {
                    if !pods.contains(p) {
                        pods.push(p.clone());
                    }
                }
                for c in &r.contract_ids {
                    if !contracts.contains(c) {
                        contracts.push(c.clone());
                    }
                }
            }
            // Living invariant: the lesson of the most severe, then most
            // recent broke record; fall back to the most recent record.
            let lesson_record = group
                .iter()
                .filter(|r| r.outcome == Outcome::Broke)
                .max_by(|a, b| {
                    a.severity
                        .rank()
                        .cmp(&b.severity.rank())
                        .then_with(|| a.occurred_at.cmp(&b.occurred_at))
                })
                .or_else(|| {
                    group
                        .iter()
                        .max_by(|a, b| a.occurred_at.cmp(&b.occurred_at))
                });
            LessonSummary {
                repository,
                path,
                records: group.len(),
                broke,
                held,
                unknown,
                break_rate_percent,
                top_severity: top.as_str().to_string(),
                pod_ids: pods,
                contract_ids: contracts,
                lesson: lesson_record.map(|r| r.lesson.clone()).unwrap_or_default(),
            }
        })
        .collect();

    summaries.sort_by(|a, b| {
        b.broke
            .cmp(&a.broke)
            .then_with(|| b.records.cmp(&a.records))
            .then_with(|| a.repository.cmp(&b.repository))
            .then_with(|| a.path.cmp(&b.path))
    });
    summaries
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw() -> ConsequenceRecord {
        ConsequenceRecord {
            id: String::new(),
            source_kind: SourceKind::PullRequest,
            source_ref: "88".into(),
            repository: "acme/billing".into(),
            path: Some("./src\\billing\\charge.ts".into()),
            node_id: None,
            pod_ids: vec!["pod:payments".into(), "pod:payments".into()],
            domain_ids: vec!["domain:commerce".into()],
            contract_ids: vec!["acme/billing:export:chargeCard".into()],
            dependencies: vec!["src/lib/money.ts".into()],
            severity: Severity::High,
            outcome: Outcome::Broke,
            occurred_at: "2026-12-01T10:00:00Z".into(),
            lesson: "chargeCard broke checkout twice — signature changes need a consumer review".into(),
            evidence_refs: vec!["ci:123".into()],
        }
    }

    fn stored() -> ConsequenceRecord {
        normalize_consequence(&raw()).expect("fixture record must normalize")
    }

    #[test]
    fn store_normalizes_and_derives_node_and_id() {
        let s = stored();
        assert_eq!(s.path.as_deref(), Some("src/billing/charge.ts"));
        assert_eq!(s.node(), "acme/billing:src/billing/charge.ts");
        assert_eq!(s.id, "acme/billing:88:src/billing/charge.ts");
        assert_eq!(s.pod_ids, vec!["pod:payments".to_string()]);
        assert_eq!(s.repository, "acme/billing");
    }

    #[test]
    fn stored_record_is_retrievable_by_node_path_pod_and_contract() {
        let records = vec![stored()];
        let by_node = query_consequences(&QueryRequest {
            records: records.clone(),
            query: ConsequenceQuery {
                node_id: Some("acme/billing:src/billing/charge.ts".into()),
                ..Default::default()
            },
        });
        assert_eq!(by_node.total, 1);

        // Related-path: a change to the billing area (the directory, or a
        // file beneath the recorded path's tree) surfaces the record.
        let by_path = query_consequences(&QueryRequest {
            records: records.clone(),
            query: ConsequenceQuery {
                path: Some("src/billing".into()),
                ..Default::default()
            },
        });
        assert_eq!(by_path.total, 1);

        let by_pod = query_consequences(&QueryRequest {
            records: records.clone(),
            query: ConsequenceQuery {
                pod_id: Some("pod:payments".into()),
                ..Default::default()
            },
        });
        assert_eq!(by_pod.total, 1);

        let by_contract = query_consequences(&QueryRequest {
            records,
            query: ConsequenceQuery {
                contract_id: Some("acme/billing:export:chargeCard".into()),
                ..Default::default()
            },
        });
        assert_eq!(by_contract.total, 1);
    }

    #[test]
    fn query_by_dependency_matches_related_upstream() {
        let records = vec![stored()];
        // Exact dependency path.
        let exact = query_consequences(&QueryRequest {
            records: records.clone(),
            query: ConsequenceQuery {
                dependency: Some("src/lib/money.ts".into()),
                ..Default::default()
            },
        });
        assert_eq!(exact.total, 1);
        // Parent directory of the recorded dependency is "related".
        let parent = query_consequences(&QueryRequest {
            records: records.clone(),
            query: ConsequenceQuery {
                dependency: Some("src/lib".into()),
                ..Default::default()
            },
        });
        assert_eq!(parent.total, 1);
        // Unrelated dependency does not match.
        let miss = query_consequences(&QueryRequest {
            records,
            query: ConsequenceQuery {
                dependency: Some("src/checkout/cart.ts".into()),
                ..Default::default()
            },
        });
        assert_eq!(miss.total, 0);
    }

    #[test]
    fn validation_rejects_untrustworthy_records() {
        let mut no_lesson = raw();
        no_lesson.lesson = "  ".into();
        assert!(normalize_consequence(&no_lesson).is_err());

        let mut bad_repo = raw();
        bad_repo.repository = "billing".into();
        assert!(normalize_consequence(&bad_repo).is_err());

        let mut no_ref = raw();
        no_ref.source_ref = String::new();
        assert!(normalize_consequence(&no_ref).is_err());

        let mut no_time = raw();
        no_time.occurred_at = String::new();
        assert!(normalize_consequence(&no_time).is_err());
    }

    #[test]
    fn query_sorts_by_severity_then_recency_and_limits() {
        let mut low_recent = stored();
        low_recent.id = "low-recent".into();
        low_recent.severity = Severity::Low;
        low_recent.occurred_at = "2026-12-10T10:00:00Z".into();
        let mut high_old = stored();
        high_old.id = "high-old".into();
        high_old.occurred_at = "2026-11-01T10:00:00Z".into();
        let out = query_consequences(&QueryRequest {
            records: vec![low_recent, high_old],
            query: ConsequenceQuery {
                limit: Some(1),
                ..Default::default()
            },
        });
        assert_eq!(out.total, 2);
        assert_eq!(out.matches.len(), 1);
        assert_eq!(out.matches[0].id, "high-old");
    }

    #[test]
    fn summarize_groups_counts_and_picks_living_invariant() {
        let mut held = stored();
        held.id = "held-1".into();
        held.outcome = Outcome::Held;
        held.occurred_at = "2026-12-05T10:00:00Z".into();
        held.lesson = "the fix held in CI".into();
        let summaries = summarize_lessons(&[stored(), held]);
        assert_eq!(summaries.len(), 1);
        let s = &summaries[0];
        assert_eq!(s.records, 2);
        assert_eq!(s.broke, 1);
        assert_eq!(s.held, 1);
        assert_eq!(s.break_rate_percent, 50.0);
        assert_eq!(s.top_severity, "high");
        assert!(
            s.lesson.contains("broke checkout twice"),
            "living invariant must come from the broke record, got: {}",
            s.lesson
        );
        assert_eq!(s.pod_ids, vec!["pod:payments".to_string()]);
    }

    #[test]
    fn record_then_query_roundtrip() {
        // The full store -> retrieve loop the API boundary performs.
        let response = record_consequence(&RecordRequest { record: raw() })
            .expect("record must be accepted");
        let out = query_consequences(&QueryRequest {
            records: vec![response.stored],
            query: ConsequenceQuery {
                domain_id: Some("domain:commerce".into()),
                outcomes: vec![Outcome::Broke],
                ..Default::default()
            },
        });
        assert_eq!(out.total, 1);
        assert_eq!(out.matches[0].source_ref, "88");
    }
}
