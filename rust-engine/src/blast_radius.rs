//! Blast radius computation — determines what breaks when a file changes.
//!
//! Core guarantee: a guard that cannot say "block" is not a guard. The blast
//! radius is computed deterministically from the import graph — no model, no
//! guessing.

use crate::{BlastLevel, BlastRadius, Engine};

impl Engine {
    /// Compute the blast radius for a changed file.
    ///
    /// Returns the set of files that directly import the changed file,
    /// the transitive dependents, and the affected services.
    pub fn compute_blast_radius(&self, changed_file: &std::path::PathBuf) -> BlastRadius {
        let direct = self.direct_dependents(changed_file);
        let all_transitive = self.dependents_of(changed_file);

        // Filter out direct dependents from transitive
        let direct_set: std::collections::HashSet<&std::path::PathBuf> = direct.iter().collect();
        let transitive_only: Vec<std::path::PathBuf> = all_transitive
            .into_iter()
            .filter(|p| !direct_set.contains(p))
            .collect();

        let level = match transitive_only.len() {
            0 => BlastLevel::Low,
            1..=3 => BlastLevel::Moderate,
            4..=10 => BlastLevel::High,
            _ => BlastLevel::Critical,
        };

        BlastRadius {
            changed_file: changed_file.clone(),
            dependents: direct,
            transitive_dependents: transitive_only,
            affected_services: Vec::new(),
            level,
            runtime_dependents: direct.len() + transitive_only.len(),
        }
    }

    /// Direct dependents — files that import the changed file.
    fn direct_dependents(&self, path: &std::path::PathBuf) -> Vec<std::path::PathBuf> {
        let mut result = Vec::new();
        if let Some(node) = self.node_map.get(path) {
            for edge in self.graph.edges_directed(*node, petgraph::graph::Incoming) {
                let source = self.graph.node_weight(edge.source()).unwrap();
                result.push(source.clone());
            }
        }
        result
    }

    /// All transitive dependents — files that import something that imports the changed file.
    fn dependents_of(&self, path: &std::path::PathBuf) -> Vec<std::path::PathBuf> {
        let mut visited = std::collections::HashSet::new();
        let mut result = Vec::new();
        let mut stack = vec![path.clone()];

        while let Some(current) = stack.pop() {
            if let Some(node) = self.node_map.get(&current) {
                for edge in self.graph.edges_directed(*node, petgraph::graph::Incoming) {
                    let source = self.graph.node_weight(edge.source()).unwrap();
                    if visited.insert(source.clone()) {
                        result.push(source.clone());
                        stack.push(source.clone());
                    }
                }
            }
        }

        result
    }
}

/// Verdict for a proposed change.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GuardVerdict {
    /// The change is safe to merge.
    Allow,
    /// The change may cause issues — review before merging.
    Warn,
    /// The change will break dependents — must not merge without fixes.
    Block,
}

/// Determine the guard verdict from a blast radius.
pub fn verdict_from_radius(radius: &BlastRadius) -> GuardVerdict {
    match radius.level {
        BlastLevel::Low => GuardVerdict::Allow,
        BlastLevel::Moderate => GuardVerdict::Warn,
        BlastLevel::High => GuardVerdict::Block,
        BlastLevel::Critical => GuardVerdict::Block,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_verdict_levels() {
        let low = BlastRadius {
            changed_file: std::path::PathBuf::from("a.rs"),
            dependents: vec![],
            transitive_dependents: vec![],
            affected_services: vec![],
            level: BlastLevel::Low,
            runtime_dependents: 0,
        };
        assert_eq!(verdict_from_radius(&low), GuardVerdict::Allow);

        let critical = BlastRadius {
            changed_file: std::path::PathBuf::from("a.rs"),
            dependents: vec![],
            transitive_dependents: vec![],
            affected_services: vec![],
            level: BlastLevel::Critical,
            runtime_dependents: 100,
        };
        assert_eq!(verdict_from_radius(&critical), GuardVerdict::Block);
    }
}
