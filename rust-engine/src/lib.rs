//! Nykst Rust Engine — Code intelligence and deterministic analysis (30% of stack)
//!
//! This crate owns:
//!   - Dependency graph construction and traversal
//!   - Blast radius computation
//!   - Detection rules (bugs, secrets, anti-patterns)
//!   - Consequence memory analysis
//!   - Self-heal deterministic fix generation
//!   - Type-impact analysis (async→sync, removed exports, signature drift)
//!
//! Zero false positives: every finding names file, line range, and evidence.
//! Deterministic: same input always produces same output.
//! No AI key required for any analysis path.

pub mod blast_radius;
pub mod consequence;
pub mod detection;
pub mod graph;
pub mod self_heal;
pub mod type_impact;

use petgraph::visit::EdgeRef;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// A parsed source file with its AST metadata.
#[derive(Debug, Clone)]
pub struct SourceFile {
    pub path: PathBuf,
    pub language: Language,
    pub content: String,
    pub imports: Vec<ImportEdge>,
    pub exports: Vec<String>,
    pub symbols: Vec<Symbol>,
}

/// An import relationship between two files.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ImportEdge {
    pub from: PathBuf,
    pub to: PathBuf,
    pub kind: ImportKind,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum ImportKind {
    Internal, // within the same repository
    External, // third-party package
    Relative, // ./ or ../ path
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Language {
    TypeScript,
    JavaScript,
    Python,
    Go,
    Rust,
    Java,
    Cpp,
    Unknown,
}

/// A symbol (function, class, variable) defined in a file.
#[derive(Debug, Clone)]
pub struct Symbol {
    pub name: String,
    pub kind: SymbolKind,
    pub line: usize,
    pub column: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SymbolKind {
    Function,
    Class,
    Variable,
    Interface,
    Type,
    Method,
}

/// A finding from deterministic detection rules.
#[derive(Debug, Clone)]
pub struct Finding {
    pub rule_id: String,
    pub severity: Severity,
    pub path: PathBuf,
    pub line: usize,
    pub end_line: usize,
    pub snippet: String,
    pub evidence: String,
    pub fixable: bool,
}

/// Severity levels for findings.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Severity {
    Info,
    Low,
    Moderate,
    High,
    Critical,
}

/// A deterministic fix produced by the engine.
#[derive(Debug, Clone)]
pub struct DeterministicFix {
    pub path: PathBuf,
    pub original_code: String,
    pub fixed_code: String,
    pub changed_lines: usize,
    pub rule_id: String,
}

/// Result of blast radius computation.
#[derive(Debug, Clone)]
pub struct BlastRadius {
    pub changed_file: PathBuf,
    pub dependents: Vec<PathBuf>,
    pub transitive_dependents: Vec<PathBuf>,
    pub affected_services: Vec<String>,
    pub level: BlastLevel,
    pub runtime_dependents: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BlastLevel {
    Low,
    Moderate,
    High,
    Critical,
}

/// The engine context — holds the parsed repository state.
pub struct Engine {
    pub files: HashMap<PathBuf, SourceFile>,
    pub graph: petgraph::graph::DiGraph<PathBuf, ImportEdge>,
    pub node_map: HashMap<PathBuf, petgraph::graph::NodeIndex>,
}

impl Engine {
    pub fn new() -> Self {
        Self {
            files: HashMap::new(),
            graph: petgraph::graph::DiGraph::new(),
            node_map: HashMap::new(),
        }
    }

    pub fn add_file(&mut self, file: SourceFile) {
        let path = file.path.clone();
        let node = self.graph.add_node(path.clone());
        self.node_map.insert(path.clone(), node);
        self.files.insert(path, file);
    }

    pub fn add_edge(&mut self, edge: ImportEdge) {
        if let (Some(from), Some(to)) = (self.node_map.get(&edge.from), self.node_map.get(&edge.to))
        {
            self.graph.add_edge(*from, *to, edge);
        }
    }

    /// Get all files that directly or transitively depend on the given file.
    pub fn dependents_of(&self, path: &Path) -> Vec<PathBuf> {
        let mut visited = std::collections::HashSet::new();
        let mut result = Vec::new();
        let mut stack = vec![path.to_path_buf()];

        while let Some(current) = stack.pop() {
            if let Some(node) = self.node_map.get(&current) {
                for edge in self
                    .graph
                    .edges_directed(*node, petgraph::Direction::Incoming)
                {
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

    /// Get all files that directly import the given file.
    fn direct_dependents(&self, path: &PathBuf) -> Vec<PathBuf> {
        let mut result = Vec::new();
        if let Some(node) = self.node_map.get(path) {
            for edge in self
                .graph
                .edges_directed(*node, petgraph::Direction::Incoming)
            {
                let source = self.graph.node_weight(edge.source()).unwrap();
                result.push(source.clone());
            }
        }
        result
    }

    /// Compute blast radius for a changed file.
    pub fn blast_radius(&self, changed_file: &PathBuf) -> BlastRadius {
        let direct = self.direct_dependents(changed_file);
        let transitive = self.dependents_of(changed_file);

        // Filter transitive to only those not already in direct
        let direct_set: std::collections::HashSet<&PathBuf> = direct.iter().collect();
        let transitive_only: Vec<PathBuf> = transitive
            .into_iter()
            .filter(|p| !direct_set.contains(p))
            .collect();

        let direct_len = direct.len();
        let transitive_len = transitive_only.len();
        let level = match transitive_len {
            0 => BlastLevel::Low,
            1..=3 => BlastLevel::Moderate,
            4..=10 => BlastLevel::High,
            _ => BlastLevel::Critical,
        };

        BlastRadius {
            changed_file: changed_file.clone(),
            dependents: direct,
            transitive_dependents: transitive_only,
            affected_services: Vec::new(), // populated by service detection
            level,
            runtime_dependents: direct_len + transitive_len,
        }
    }

    /// Run deterministic detection rules over all files.
    pub fn detect(&self) -> Vec<Finding> {
        let mut findings = Vec::new();
        for file in self.files.values() {
            findings.extend(detection::detect(file));
        }
        findings
    }

    /// Generate deterministic fixes for findings.
    pub fn fix(&self, findings: &[Finding]) -> Vec<DeterministicFix> {
        let mut fixes = Vec::new();
        for finding in findings {
            if let Some(fix) = self_heal::deterministic_fix(finding, &self.files) {
                fixes.push(fix);
            }
        }
        fixes
    }
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}
