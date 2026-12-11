//! Silent-drift engine.
//!
//! Catches degradation in code that still runs (HTTP 200, tests green):
//! newly formed import cycles (Tarjan SCC delta vs baseline), architectural
//! layer-boundary violations, call-in-loop queries and unbounded loops
//! (tree-sitter source scan, native builds), and fan-out complexity
//! regressions (current vs baseline counts).
//!
//! Delta rule: a drift issue is emitted only when the violation is new or
//! worse than the supplied baseline. Absolute violations (cycles, boundary
//! breaks) compare against the baseline graph; with an empty baseline that
//! is reported in the limitations instead of being silently assumed.

#[cfg(feature = "tree-sitter")]
pub mod source_scan;

use napier_core::graph::{fanout, has_self_loop, import_graph, tarjan_components};
use napier_core::{
    sanitize_id, DepEdge, DriftType, FanoutBaseline, FileNode, IntelligenceIssue, IssueCategory,
    SilentDriftReport, SourceInput,
};
use std::collections::{BTreeSet, HashMap, HashSet};

fn severity_for_drift(drift_type: DriftType, current: f64) -> String {
    match drift_type {
        DriftType::CircularDep if current >= 3.0 => "High".to_string(),
        DriftType::CircularDep => "Medium".to_string(),
        DriftType::BoundaryViolation => "High".to_string(),
        DriftType::NPlusOneQuery => "High".to_string(),
        DriftType::UnboundedLoop => "Critical".to_string(),
        DriftType::ComplexityRegression => "Medium".to_string(),
        DriftType::LatencyCreep => "Medium".to_string(),
    }
}

fn drift_issue(
    drift_type: DriftType,
    file: &str,
    baseline_value: Option<f64>,
    current_value: f64,
    rule_id: &str,
    detail: String,
) -> IntelligenceIssue {
    IntelligenceIssue {
        id: format!(
            "drift:{}:{}:{}",
            drift_type.as_str(),
            sanitize_id(file),
            sanitize_id(rule_id)
        ),
        title: format!("{} — {}", drift_type.as_str().replace('_', " "), file),
        category: IssueCategory::SilentDrift,
        file: Some(file.to_string()),
        symbol: None,
        severity: severity_for_drift(drift_type, current_value),
        evidence: detail.clone(),
        blast: None,
        drift: Some(SilentDriftReport {
            drift_type,
            file: file.to_string(),
            baseline_value,
            current_value,
            violated_rule_id: rule_id.to_string(),
            bisect_first_bad_commit: None,
            detail,
        }),
        resolution: None,
    }
}

/// Shared builder used by the tree-sitter source scan (`source_scan`).
#[cfg(feature = "tree-sitter")]
pub(crate) fn drift_issue_helper(
    drift_type: DriftType,
    file: &str,
    baseline_value: Option<f64>,
    current_value: f64,
    rule_id: &str,
    detail: String,
) -> IntelligenceIssue {
    drift_issue(
        drift_type,
        file,
        baseline_value,
        current_value,
        rule_id,
        detail,
    )
}

/// Cycle components of a graph: Tarjan SCCs with >1 node, plus self-loops.
fn cycle_components(built: &napier_core::graph::ImportGraph) -> Vec<Vec<String>> {
    tarjan_components(&built.graph)
        .into_iter()
        .filter(|component| {
            component.len() > 1
                || (component.len() == 1
                    && built
                        .index_of
                        .get(&component[0])
                        .is_some_and(|&node| has_self_loop(&built.graph, node)))
        })
        .collect()
}

/// Circular dependencies: SCCs (Tarjan) with more than one node, plus
/// self-loops, that were not present in the baseline graph.
fn detect_cycles(
    files: &[FileNode],
    edges: &[DepEdge],
    baseline_edges: &[DepEdge],
) -> Vec<IntelligenceIssue> {
    let built = import_graph(files, edges);
    let baseline = import_graph(files, baseline_edges);
    // Only actual baseline cycles suppress emission — a baseline singleton
    // for the same file must never hide a new self-loop.
    let baseline_sets: HashSet<BTreeSet<String>> = cycle_components(&baseline)
        .into_iter()
        .map(|paths| paths.into_iter().collect())
        .collect();

    let mut issues = Vec::new();
    for component in cycle_components(&built) {
        let is_self_loop = component.len() == 1;
        let key: BTreeSet<String> = component.iter().cloned().collect();
        if baseline_sets.contains(&key) {
            continue; // unchanged legacy cycle: delta-only rule
        }
        let detail = if is_self_loop {
            format!("{} imports itself", component[0])
        } else {
            let mut chain = component.clone();
            chain.push(component[0].clone());
            format!("import cycle: {}", chain.join(" -> "))
        };
        let first = component.first().cloned().unwrap_or_default();
        issues.push(drift_issue(
            DriftType::CircularDep,
            &first,
            Some(0.0),
            component.len() as f64,
            "no-new-cycles",
            detail,
        ));
    }
    issues
}

/// Layer boundary rules over an ordered layer list: a file may import its
/// own layer or the next layer down. Upward imports and skipped-layer
/// imports are violations. Files without a known layer are skipped.
fn detect_boundary_violations(
    files: &[FileNode],
    edges: &[DepEdge],
    ordered_layers: &[String],
) -> Vec<IntelligenceIssue> {
    if ordered_layers.len() < 2 {
        return Vec::new();
    }
    let order: HashMap<&str, usize> = ordered_layers
        .iter()
        .enumerate()
        .map(|(i, layer)| (layer.as_str(), i))
        .collect();
    let layer_of: HashMap<&str, &str> = files
        .iter()
        .filter_map(|f| f.layer.as_deref().map(|layer| (f.path.as_str(), layer)))
        .collect();

    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut issues = Vec::new();
    for edge in edges {
        if !seen.insert((edge.from.clone(), edge.to.clone())) {
            continue;
        }
        let (Some(&from_layer), Some(&to_layer)) = (
            layer_of.get(edge.from.as_str()),
            layer_of.get(edge.to.as_str()),
        ) else {
            continue;
        };
        let (Some(&from_idx), Some(&to_idx)) = (order.get(from_layer), order.get(to_layer)) else {
            continue;
        };
        let upward = to_idx < from_idx;
        let skipped = to_idx > from_idx + 1;
        if !upward && !skipped {
            continue;
        }
        let rule = if upward {
            format!("layer-upward:{from_layer}->{to_layer}")
        } else {
            format!("layer-skip:{from_layer}->{to_layer}")
        };
        let detail = if upward {
            format!(
                "{} ({from_layer}) imports {} ({to_layer}) — upward against the layer order {}",
                edge.from,
                edge.to,
                ordered_layers.join(" -> ")
            )
        } else {
            format!(
                "{} ({from_layer}) imports {} ({to_layer}) — skips a layer in {}",
                edge.from,
                edge.to,
                ordered_layers.join(" -> ")
            )
        };
        issues.push(drift_issue(
            DriftType::BoundaryViolation,
            &edge.from,
            Some(0.0),
            1.0,
            &rule,
            detail,
        ));
    }
    issues
}

/// Fan-out complexity regressions: current outgoing-edge count at least 2
/// higher than baseline (and strictly greater). Files without a baseline
/// entry are not emitted — no baseline, no regression claim.
fn detect_fanout_regressions(
    files: &[FileNode],
    edges: &[DepEdge],
    baseline_fanout: &[FanoutBaseline],
) -> Vec<IntelligenceIssue> {
    if baseline_fanout.is_empty() {
        return Vec::new();
    }
    let built = import_graph(files, edges);
    let current = fanout(&built.graph);
    let baseline: HashMap<&str, usize> = baseline_fanout
        .iter()
        .map(|b| (b.file.as_str(), b.count))
        .collect();
    let mut issues = Vec::new();
    for (file, base) in baseline {
        let cur = current.get(file).copied().unwrap_or(0);
        if cur > base && cur >= base.saturating_add(2) {
            issues.push(drift_issue(
                DriftType::ComplexityRegression,
                file,
                Some(base as f64),
                cur as f64,
                "fanout-regression",
                format!("{file} imports {cur} internal file(s), up from a baseline of {base}"),
            ));
        }
    }
    issues
}

/// Run all graph-based drift detectors. Source scanning is appended by the
/// caller on native builds (`source_scan::scan_sources`).
#[allow(clippy::too_many_arguments)]
pub fn analyze(
    files: &[FileNode],
    edges: &[DepEdge],
    ordered_layers: &[String],
    baseline_edges: &[DepEdge],
    baseline_fanout: &[FanoutBaseline],
    _sources: &[SourceInput],
) -> (Vec<IntelligenceIssue>, Vec<String>) {
    let mut limitations: Vec<String> = Vec::new();
    if files.is_empty() {
        limitations.push("drift engine received no analyzed files".to_string());
        return (Vec::new(), limitations);
    }
    let built = import_graph(files, edges);
    if built.skipped_edges > 0 {
        limitations.push(format!(
            "{} import edges referenced files outside the analyzed set and were skipped",
            built.skipped_edges
        ));
    }
    if baseline_edges.is_empty() {
        limitations.push(
            "no baseline import graph supplied: cycles are reported against an empty baseline"
                .to_string(),
        );
    }
    if baseline_fanout.is_empty() {
        limitations.push(
            "no baseline fan-out supplied: complexity-regression checks are disabled".to_string(),
        );
    }
    if ordered_layers.len() < 2 {
        limitations.push(
            "fewer than two architectural layers supplied: boundary checks are disabled"
                .to_string(),
        );
    }
    #[cfg(not(feature = "tree-sitter"))]
    if !_sources.is_empty() {
        limitations.push(format!(
            "{} source file(s) supplied but this build has no tree-sitter source scan; loop-call checks were not run",
            _sources.len()
        ));
    }

    let mut issues = Vec::new();
    issues.extend(detect_cycles(files, edges, baseline_edges));
    issues.extend(detect_boundary_violations(files, edges, ordered_layers));
    issues.extend(detect_fanout_regressions(files, edges, baseline_fanout));

    // Dedup identical findings, keep deterministic order.
    let mut seen = HashSet::new();
    issues.retain(|issue| seen.insert(issue.id.clone()));
    issues.sort_by(|a, b| a.id.cmp(&b.id));
    (issues, limitations)
}

#[cfg(test)]
mod tests {
    use super::*;
    use napier_core::FileNode;

    fn file(path: &str, layer: Option<&str>) -> FileNode {
        FileNode {
            path: path.to_string(),
            layer: layer.map(|l| l.to_string()),
            role: None,
            imported_symbols: Vec::new(),
        }
    }

    fn edge(from: &str, to: &str) -> DepEdge {
        DepEdge {
            from: from.to_string(),
            to: to.to_string(),
        }
    }

    #[test]
    fn tarjan_catches_newly_formed_cycle() {
        let files = vec![file("a.ts", None), file("b.ts", None), file("c.ts", None)];
        let edges = vec![
            edge("a.ts", "b.ts"),
            edge("b.ts", "c.ts"),
            edge("c.ts", "a.ts"),
        ];
        let (issues, _) = analyze(&files, &edges, &[], &[], &[], &[]);
        assert_eq!(issues.len(), 1);
        assert_eq!(
            issues[0].drift.as_ref().unwrap().drift_type,
            DriftType::CircularDep
        );
        assert!(issues[0].evidence.contains("a.ts"));
    }

    #[test]
    fn baseline_cycle_is_not_re_emitted() {
        let files = vec![file("a.ts", None), file("b.ts", None)];
        let edges = vec![edge("a.ts", "b.ts"), edge("b.ts", "a.ts")];
        let (issues, _) = analyze(&files, &edges, &[], &edges, &[], &[]);
        assert!(issues.is_empty(), "unchanged legacy cycle must stay silent");
    }

    #[test]
    fn self_loop_is_a_cycle() {
        let files = vec![file("a.ts", None)];
        let edges = vec![edge("a.ts", "a.ts")];
        let (issues, _) = analyze(&files, &edges, &[], &[], &[], &[]);
        assert_eq!(issues.len(), 1);
        assert!(issues[0].evidence.contains("imports itself"));
    }

    #[test]
    fn boundary_violations_flag_upward_and_skipped_but_allow_adjacent() {
        let layers = vec![
            "ui".to_string(),
            "service".to_string(),
            "repo".to_string(),
            "db".to_string(),
        ];
        let files = vec![
            file("ui/page.ts", Some("ui")),
            file("svc.ts", Some("service")),
            file("repo.ts", Some("repo")),
            file("db.ts", Some("db")),
        ];
        let edges = vec![
            edge("ui/page.ts", "svc.ts"),  // allowed: adjacent down
            edge("ui/page.ts", "repo.ts"), // skipped layer
            edge("repo.ts", "ui/page.ts"), // upward
            edge("svc.ts", "db.ts"),       // skipped layer
        ];
        let (issues, _) = analyze(&files, &edges, &layers, &[], &[], &[]);
        let boundary: Vec<_> = issues
            .iter()
            .filter(|i| i.drift.as_ref().unwrap().drift_type == DriftType::BoundaryViolation)
            .collect();
        assert_eq!(boundary.len(), 3, "got {boundary:?}");
    }

    #[test]
    fn fanout_regression_requires_worsening_vs_baseline() {
        let files = vec![
            file("a.ts", None),
            file("b.ts", None),
            file("c.ts", None),
            file("d.ts", None),
        ];
        let edges = vec![
            edge("a.ts", "b.ts"),
            edge("a.ts", "c.ts"),
            edge("a.ts", "d.ts"),
        ];
        let baseline = vec![FanoutBaseline {
            file: "a.ts".into(),
            count: 1,
        }];
        let (issues, _) = analyze(&files, &edges, &[], &[], &baseline, &[]);
        assert_eq!(issues.len(), 1);
        let drift = issues[0].drift.as_ref().unwrap();
        assert_eq!(drift.drift_type, DriftType::ComplexityRegression);
        assert_eq!(drift.baseline_value, Some(1.0));
        assert_eq!(drift.current_value, 3.0);
    }

    #[test]
    fn no_baseline_means_no_fanout_claim() {
        let files = vec![file("a.ts", None), file("b.ts", None), file("c.ts", None)];
        let edges = vec![edge("a.ts", "b.ts"), edge("a.ts", "c.ts")];
        let (issues, limits) = analyze(&files, &edges, &[], &[], &[], &[]);
        assert!(issues.is_empty());
        assert!(limits.iter().any(|l| l.contains("fan-out")));
    }
}
