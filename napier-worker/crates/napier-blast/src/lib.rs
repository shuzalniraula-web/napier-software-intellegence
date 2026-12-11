//! Blast-radius engine.
//!
//! Given changed public symbols and the import graph, walk outward over
//! dependents (petgraph `Bfs` on the reversed graph) up to `max_hops`,
//! recording the exact hop distance of every exposed file. All affected
//! nodes for one `(origin_file, origin_symbol)` change are grouped into a
//! single `BLAST_RISK` issue — never one issue per dependent.

#[cfg(feature = "tree-sitter")]
pub mod extract;

use napier_core::graph::{import_graph, ImportGraph};
use napier_core::{
    blast_confidence, sanitize_id, AffectedNode, BlastRadiusReport, ChangedSymbol, DepEdge,
    FileNode, IntelligenceIssue, IssueCategory,
};
use petgraph::visit::{Bfs, Reversed};
use std::collections::{HashMap, HashSet};

/// Group key preserving first-seen change type and input order.
struct OriginGroup {
    file: String,
    symbol: String,
    change_type: napier_core::ChangeType,
}

fn group_origins(changed: &[ChangedSymbol]) -> Vec<OriginGroup> {
    let mut groups: Vec<OriginGroup> = Vec::new();
    let mut seen: HashMap<(String, String), usize> = HashMap::new();
    for change in changed {
        let key = (change.file.clone(), change.symbol.clone());
        if seen.contains_key(&key) {
            continue;
        }
        seen.insert(key, groups.len());
        groups.push(OriginGroup {
            file: change.file.clone(),
            symbol: change.symbol.clone(),
            change_type: change.change_type,
        });
    }
    groups
}

fn severity_for(total: usize) -> &'static str {
    match total {
        0 => "Low",
        1..=3 => "Medium",
        4..=14 => "High",
        _ => "Critical",
    }
}

/// Walk dependents of one origin. Returns affected nodes sorted by hop then
/// path, deduped by file at the shortest hop (BFS visitation order makes the
/// first assignment the shortest).
fn walk_dependents(
    built: &ImportGraph,
    origin_file: &str,
    origin_symbol: &str,
    imported_symbols: &HashMap<String, HashSet<String>>,
    max_hops: u32,
) -> Vec<AffectedNode> {
    let Some(&origin) = built.index_of.get(origin_file) else {
        return Vec::new();
    };
    let reversed = Reversed(&built.graph);
    let mut discovered = HashSet::new();
    let mut distance: HashMap<petgraph::graph::NodeIndex, u32> = HashMap::new();
    let mut parent: HashMap<petgraph::graph::NodeIndex, petgraph::graph::NodeIndex> =
        HashMap::new();
    distance.insert(origin, 0);
    discovered.insert(origin);

    let mut bfs = Bfs::new(reversed, origin);
    while let Some(node) = bfs.next(reversed) {
        let Some(&node_dist) = distance.get(&node) else {
            continue;
        };
        if node_dist >= max_hops {
            continue;
        }
        // Dependents of `node` are the sources of its incoming edges in the
        // original graph (files that import it).
        for edge in built
            .graph
            .edges_directed(node, petgraph::Direction::Incoming)
        {
            use petgraph::visit::EdgeRef;
            let dependent = edge.source();
            if discovered.insert(dependent) {
                distance.insert(dependent, node_dist + 1);
                parent.insert(dependent, node);
            }
        }
    }

    let mut affected: Vec<AffectedNode> = Vec::new();
    for (node, hop) in distance {
        if hop == 0 {
            continue;
        }
        let Some(path) = built.graph.node_weight(node) else {
            continue;
        };
        let via = parent
            .get(&node)
            .and_then(|p| built.graph.node_weight(*p))
            .cloned();
        let imports_symbol = imported_symbols
            .get(path)
            .is_some_and(|symbols| symbols.contains(origin_symbol));
        let breakage_reason = if hop == 1 {
            format!("directly imports {origin_symbol} from {origin_file}")
        } else {
            match &via {
                Some(via_path) => {
                    format!("transitively imports {origin_symbol} via {via_path} (hop {hop})")
                }
                None => format!("transitively reaches {origin_file} at hop {hop}"),
            }
        };
        affected.push(AffectedNode {
            file_path: path.clone(),
            symbol: if imports_symbol {
                Some(origin_symbol.to_string())
            } else {
                None
            },
            hop_distance: hop,
            breakage_reason,
            confidence: blast_confidence(hop, imports_symbol),
            via,
        });
    }
    affected.sort_by(|a, b| {
        a.hop_distance
            .cmp(&b.hop_distance)
            .then_with(|| a.file_path.cmp(&b.file_path))
    });
    affected
}

/// Analyze blast exposure for every changed symbol.
///
/// Returns one grouped `BLAST_RISK` issue per changed symbol that has at
/// least one dependent within `max_hops`, plus human-readable limitations
/// (skipped edges, origins outside the analyzed file set).
pub fn analyze(
    files: &[FileNode],
    edges: &[DepEdge],
    changed: &[ChangedSymbol],
    origin_commit: Option<&str>,
    max_hops: u32,
) -> (Vec<IntelligenceIssue>, Vec<String>) {
    let mut limitations: Vec<String> = Vec::new();
    if files.is_empty() {
        limitations.push("blast engine received no analyzed files".to_string());
        return (Vec::new(), limitations);
    }
    let built = import_graph(files, edges);
    if built.skipped_edges > 0 {
        limitations.push(format!(
            "{} import edges referenced files outside the analyzed set and were skipped",
            built.skipped_edges
        ));
    }
    let imported_symbols: HashMap<String, HashSet<String>> = files
        .iter()
        .map(|f| (f.path.clone(), f.imported_symbols.iter().cloned().collect()))
        .collect();

    let groups = group_origins(changed);
    let mut issues = Vec::new();
    let mut missing_origins = 0usize;
    for group in &groups {
        if !built.index_of.contains_key(&group.file) {
            missing_origins += 1;
            continue;
        }
        let affected = walk_dependents(
            &built,
            &group.file,
            &group.symbol,
            &imported_symbols,
            max_hops,
        );
        if affected.is_empty() {
            continue;
        }
        let total = affected.len();
        let report = BlastRadiusReport {
            origin_commit: origin_commit.map(|s| s.to_string()),
            origin_file: group.file.clone(),
            origin_symbol: group.symbol.clone(),
            change_type: group.change_type,
            affected_nodes: affected,
            total_impacted_files: total,
        };
        issues.push(IntelligenceIssue {
            id: format!(
                "blast:{}:{}",
                sanitize_id(&group.file),
                sanitize_id(&group.symbol)
            ),
            title: format!(
                "{} changed — {} dependent file(s) exposed",
                group.symbol, total
            ),
            category: IssueCategory::BlastRisk,
            file: Some(group.file.clone()),
            symbol: Some(group.symbol.clone()),
            severity: severity_for(total).to_string(),
            evidence: format!(
                "Reversed import-graph BFS from {} reached {} file(s) within {} hop(s); change type {}.",
                group.file,
                total,
                max_hops,
                group.change_type.as_str()
            ),
            blast: Some(report),
            drift: None,
            resolution: None,
        });
    }
    if missing_origins > 0 {
        limitations.push(format!(
            "{missing_origins} changed symbol origin(s) are not in the analyzed file set and produced no blast walk"
        ));
    }
    (issues, limitations)
}

#[cfg(test)]
mod tests {
    use super::*;
    use napier_core::{ChangeType, FileNode};

    fn file(path: &str, imported: &[&str]) -> FileNode {
        FileNode {
            path: path.to_string(),
            layer: None,
            role: None,
            imported_symbols: imported.iter().map(|s| s.to_string()).collect(),
        }
    }

    fn edge(from: &str, to: &str) -> DepEdge {
        DepEdge {
            from: from.to_string(),
            to: to.to_string(),
        }
    }

    fn fixture() -> (Vec<FileNode>, Vec<DepEdge>) {
        // a <- b <- c <- d (d imports c, c imports b, b imports a)
        let files = vec![
            file("src/a.ts", &[]),
            file("src/b.ts", &["foo"]),
            file("src/c.ts", &[]),
            file("src/d.ts", &[]),
            file("src/unrelated.ts", &[]),
        ];
        let edges = vec![
            edge("src/b.ts", "src/a.ts"),
            edge("src/c.ts", "src/b.ts"),
            edge("src/d.ts", "src/c.ts"),
        ];
        (files, edges)
    }

    #[test]
    fn finds_one_and_two_hop_dependents_with_accurate_distances() {
        let (files, edges) = fixture();
        let changed = vec![ChangedSymbol {
            file: "src/a.ts".into(),
            symbol: "foo".into(),
            change_type: ChangeType::SignatureChange,
        }];
        let (issues, _limits) = analyze(&files, &edges, &changed, Some("abc123"), 5);
        assert_eq!(issues.len(), 1, "one grouped issue per changed symbol");
        let report = issues[0].blast.as_ref().expect("blast payload");
        assert_eq!(report.total_impacted_files, 3);
        let by_path: HashMap<&str, u32> = report
            .affected_nodes
            .iter()
            .map(|n| (n.file_path.as_str(), n.hop_distance))
            .collect();
        assert_eq!(by_path["src/b.ts"], 1);
        assert_eq!(by_path["src/c.ts"], 2);
        assert_eq!(by_path["src/d.ts"], 3);
        // Direct importer of the changed symbol scores highest.
        let b = report
            .affected_nodes
            .iter()
            .find(|n| n.file_path == "src/b.ts")
            .unwrap();
        assert!((b.confidence - 0.98).abs() < 0.001, "got {}", b.confidence);
        assert_eq!(b.symbol.as_deref(), Some("foo"));
    }

    #[test]
    fn duplicate_changes_group_into_one_issue() {
        let (files, edges) = fixture();
        let changed = vec![
            ChangedSymbol {
                file: "src/a.ts".into(),
                symbol: "foo".into(),
                change_type: ChangeType::SignatureChange,
            },
            ChangedSymbol {
                file: "src/a.ts".into(),
                symbol: "foo".into(),
                change_type: ChangeType::TypeContract,
            },
        ];
        let (issues, _) = analyze(&files, &edges, &changed, None, 5);
        assert_eq!(issues.len(), 1);
    }

    #[test]
    fn max_hops_bounds_the_walk() {
        let (files, edges) = fixture();
        let changed = vec![ChangedSymbol {
            file: "src/a.ts".into(),
            symbol: "foo".into(),
            change_type: ChangeType::SignatureChange,
        }];
        let (issues, _) = analyze(&files, &edges, &changed, None, 2);
        let report = issues[0].blast.as_ref().unwrap();
        assert_eq!(report.total_impacted_files, 2);
        assert!(report.affected_nodes.iter().all(|n| n.hop_distance <= 2));
    }

    #[test]
    fn unrelated_files_are_never_reported() {
        let (files, edges) = fixture();
        let changed = vec![ChangedSymbol {
            file: "src/unrelated.ts".into(),
            symbol: "bar".into(),
            change_type: ChangeType::EnvVar,
        }];
        let (issues, _) = analyze(&files, &edges, &changed, None, 5);
        assert!(issues.is_empty());
    }
}
