//! Shared import-graph construction on petgraph `StableDiGraph`.
//!
//! Edge direction is importer -> imported throughout. Blast traversal walks
//! the reversed graph (`Reversed`) so dependents are reached outward from a
//! changed file; drift SCCs walk the graph as-is.

use crate::{DepEdge, FileNode};
use petgraph::graph::{DiGraph, NodeIndex};
use petgraph::stable_graph::StableDiGraph;
use std::collections::HashMap;

/// A built import graph plus the path -> node map.
pub struct ImportGraph {
    pub graph: StableDiGraph<String, ()>,
    pub index_of: HashMap<String, NodeIndex>,
    /// Edges whose endpoints were not in the file list.
    pub skipped_edges: usize,
}

/// Build the graph for `files` with `edges` (importer -> imported).
/// Duplicate files keep their first node; unknown endpoints are counted in
/// `skipped_edges` so callers can report them as a limitation.
pub fn import_graph(files: &[FileNode], edges: &[DepEdge]) -> ImportGraph {
    let mut graph: StableDiGraph<String, ()> = StableDiGraph::new();
    let mut index_of: HashMap<String, NodeIndex> = HashMap::new();
    for file in files {
        if index_of.contains_key(&file.path) {
            continue;
        }
        let node = graph.add_node(file.path.clone());
        index_of.insert(file.path.clone(), node);
    }
    let mut skipped_edges = 0usize;
    for edge in edges {
        match (index_of.get(&edge.from), index_of.get(&edge.to)) {
            (Some(from), Some(to)) => {
                graph.add_edge(*from, *to, ());
            }
            _ => skipped_edges += 1,
        }
    }
    ImportGraph {
        graph,
        index_of,
        skipped_edges,
    }
}

/// Reversed view type alias used for dependent traversal.
pub type ReversedImportGraph<'a> = petgraph::visit::Reversed<&'a StableDiGraph<String, ()>>;

/// Strongly connected components as sorted path sets, via Tarjan. Includes
/// singletons; callers filter (`len > 1` or self-loop).
pub fn tarjan_components(graph: &StableDiGraph<String, ()>) -> Vec<Vec<String>> {
    let components: Vec<Vec<NodeIndex>> = petgraph::algo::tarjan_scc(graph);
    components
        .into_iter()
        .map(|component| {
            let mut paths: Vec<String> = component
                .into_iter()
                .filter_map(|node| graph.node_weight(node).cloned())
                .collect();
            paths.sort();
            paths
        })
        .collect()
}

/// True when the node has an edge to itself.
pub fn has_self_loop(graph: &StableDiGraph<String, ()>, node: NodeIndex) -> bool {
    graph.contains_edge(node, node)
}

/// Outgoing (import) edge counts per file path.
pub fn fanout(graph: &StableDiGraph<String, ()>) -> HashMap<String, usize> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for node in graph.node_indices() {
        if let Some(path) = graph.node_weight(node) {
            counts.insert(path.clone(), graph.neighbors(node).count());
        }
    }
    counts
}

/// Silence an unused-import warning for the plain `DiGraph` re-export path
/// used by tests in downstream crates.
#[allow(dead_code)]
pub(crate) fn _di_graph_marker(_: &DiGraph<String, ()>) {}
