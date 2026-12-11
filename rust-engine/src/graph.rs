//! Graph construction and traversal for code intelligence.
//!
//! Builds a directed graph of files and their import relationships,
//! enabling reachability analysis, cycle detection, and service boundary
//! identification.

use crate::{ImportEdge, ImportKind, Language};
use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

// Compile each parser once, not once per source line. On a repository with
// ~100k lines this changes graph construction from minutes to milliseconds.
static TS_IMPORT_RE: OnceLock<Regex> = OnceLock::new();
static REQUIRE_RE: OnceLock<Regex> = OnceLock::new();
static PY_IMPORT_RE: OnceLock<Regex> = OnceLock::new();
static PY_FROM_RE: OnceLock<Regex> = OnceLock::new();
static GO_QUOTED_RE: OnceLock<Regex> = OnceLock::new();
static RS_USE_RE: OnceLock<Regex> = OnceLock::new();

fn ts_import_re() -> &'static Regex {
    TS_IMPORT_RE.get_or_init(|| {
        Regex::new(r#"import\s+(?:[\w*,\s{}]+\s+from\s+)["']([^"']+)["']"#)
            .expect("valid TS import regex")
    })
}
fn require_re() -> &'static Regex {
    REQUIRE_RE.get_or_init(|| {
        Regex::new(r#"require\(\s*["']([^"']+)["']\s*\)"#).expect("valid require regex")
    })
}
fn py_import_re() -> &'static Regex {
    PY_IMPORT_RE
        .get_or_init(|| Regex::new(r#"^\s*import\s+([\w.]+)"#).expect("valid Python import regex"))
}
fn py_from_re() -> &'static Regex {
    PY_FROM_RE.get_or_init(|| {
        Regex::new(r#"^\s*from\s+([\w.]+)\s+import"#).expect("valid Python from regex")
    })
}
fn go_quoted_re() -> &'static Regex {
    GO_QUOTED_RE.get_or_init(|| Regex::new(r#"["']([^"']+)["']"#).expect("valid Go quoted regex"))
}
fn rs_use_re() -> &'static Regex {
    RS_USE_RE.get_or_init(|| Regex::new(r#"^\s*use\s+([\w:]+)"#).expect("valid Rust use regex"))
}

/// Detect the language of a file from its extension.
pub fn language_of(path: &Path) -> Language {
    match path.extension().and_then(|e| e.to_str()) {
        Some("ts") | Some("tsx") => Language::TypeScript,
        Some("js") | Some("jsx") | Some("mjs") | Some("cjs") => Language::JavaScript,
        Some("py") => Language::Python,
        Some("go") => Language::Go,
        Some("rs") => Language::Rust,
        Some("java") => Language::Java,
        Some("cpp") | Some("cc") | Some("cxx") | Some("h") | Some("hpp") => Language::Cpp,
        _ => Language::Unknown,
    }
}

/// Parse import edges from source content.
/// This is a heuristic parser — for production, use a real AST parser
/// (swc for TS/JS, tree-sitter for multi-language).
pub fn parse_imports(content: &str, path: &Path) -> Vec<ImportEdge> {
    let mut edges = Vec::new();

    for (index, line) in content.lines().enumerate() {
        let line_num = index + 1;
        let trimmed = line.trim();

        // One edge per line — check parsers in priority order.
        let parsed = parse_ts_import(trimmed)
            .map(|spec| (spec, ImportKind::Relative))
            .or_else(|| parse_py_import(trimmed).map(|spec| (spec, ImportKind::Internal)))
            .or_else(|| parse_go_import(trimmed).map(|spec| (spec, ImportKind::External)))
            .or_else(|| parse_rs_import(trimmed).map(|spec| (spec, ImportKind::Internal)));

        if let Some((spec, kind)) = parsed {
            let kind = if kind == ImportKind::Relative {
                classify_import(&spec)
            } else {
                kind
            };
            edges.push(ImportEdge {
                from: path.to_path_buf(),
                to: resolve_import(path, &spec),
                kind,
                line: line_num,
            });
        }
    }

    edges
}

/// Parse a TypeScript/JavaScript import/require statement.
fn parse_ts_import(line: &str) -> Option<String> {
    // import ... from "..."
    if let Some(caps) = ts_import_re().captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    // require("...")
    if let Some(caps) = require_re().captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    None
}

/// Parse a Python import statement.
fn parse_py_import(line: &str) -> Option<String> {
    // import foo
    if let Some(caps) = py_import_re().captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    // from foo import bar
    if let Some(caps) = py_from_re().captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    None
}

/// Parse a Go import statement.
fn parse_go_import(line: &str) -> Option<String> {
    if let Some(caps) = go_quoted_re().captures(line) {
        let s = caps.get(1)?.as_str();
        if s.contains('.') || s.starts_with('/') {
            return Some(s.to_string());
        }
    }
    None
}

/// Parse a Rust use statement.
fn parse_rs_import(line: &str) -> Option<String> {
    if let Some(caps) = rs_use_re().captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    None
}

/// Classify an import as internal, external, or relative.
fn classify_import(specifier: &str) -> ImportKind {
    if specifier.starts_with('.') || specifier.starts_with('/') {
        ImportKind::Relative
    } else if specifier.contains('/') || specifier.contains('@') {
        ImportKind::Internal
    } else {
        ImportKind::External
    }
}

/// Resolve an import specifier to a file path.
fn resolve_import(from_path: &Path, specifier: &str) -> PathBuf {
    if specifier.starts_with('.') || specifier.starts_with('/') {
        // Relative path — resolve relative to the importing file's directory
        let dir = from_path.parent().unwrap_or(Path::new(""));
        dir.join(specifier)
    } else {
        // External package — keep as-is (will be resolved against node_modules etc.)
        PathBuf::from(specifier)
    }
}

/// Find cycles in the import graph.
pub fn find_cycles(edges: &[ImportEdge]) -> Vec<Vec<PathBuf>> {
    // Simple cycle detection using DFS
    let mut graph: std::collections::HashMap<PathBuf, Vec<PathBuf>> =
        std::collections::HashMap::new();
    for edge in edges {
        graph
            .entry(edge.from.clone())
            .or_default()
            .push(edge.to.clone());
    }

    let mut cycles = Vec::new();
    let mut visited: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();
    let mut rec_stack: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();
    let mut path: Vec<PathBuf> = Vec::new();

    for node in graph.keys() {
        if !visited.contains(node) {
            dfs(
                node,
                &graph,
                &mut visited,
                &mut rec_stack,
                &mut path,
                &mut cycles,
            );
        }
    }

    cycles
}

fn dfs(
    node: &PathBuf,
    graph: &std::collections::HashMap<PathBuf, Vec<PathBuf>>,
    visited: &mut std::collections::HashSet<PathBuf>,
    rec_stack: &mut std::collections::HashSet<PathBuf>,
    path: &mut Vec<PathBuf>,
    cycles: &mut Vec<Vec<PathBuf>>,
) {
    visited.insert(node.clone());
    rec_stack.insert(node.clone());
    path.push(node.clone());

    if let Some(neighbors) = graph.get(node) {
        for neighbor in neighbors {
            if rec_stack.contains(neighbor) {
                // Found a cycle
                let cycle_start = path.iter().position(|p| p == neighbor).unwrap_or(0);
                let cycle: Vec<PathBuf> = path[cycle_start..].to_vec();
                cycles.push(cycle);
            } else if !visited.contains(neighbor) {
                dfs(neighbor, graph, visited, rec_stack, path, cycles);
            }
        }
    }

    path.pop();
    rec_stack.remove(node);
}

/// Identify service boundaries based on directory structure and import patterns.
pub fn identify_services(edges: &[ImportEdge]) -> Vec<ServiceBoundary> {
    let mut services: std::collections::HashMap<String, Vec<PathBuf>> =
        std::collections::HashMap::new();

    for edge in edges {
        let service = service_for_path(&edge.from);
        services.entry(service).or_default().push(edge.from.clone());
    }

    services
        .into_iter()
        .map(|(name, files)| ServiceBoundary { name, files })
        .collect()
}

/// Determine which service a file belongs to based on its path.
fn service_for_path(path: &Path) -> String {
    let parts: Vec<&str> = path.iter().filter_map(|s| s.to_str()).collect();
    if parts.len() >= 2 {
        format!("{}/{}", parts[0], parts[1])
    } else if let Some(first) = parts.first() {
        first.to_string()
    } else {
        "root".to_string()
    }
}

/// A service boundary — a group of files that form a deployable unit.
#[derive(Debug, Clone)]
pub struct ServiceBoundary {
    pub name: String,
    pub files: Vec<PathBuf>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_language_detection() {
        assert_eq!(
            language_of(Path::new("src/lib/util.ts")),
            Language::TypeScript
        );
        assert_eq!(
            language_of(Path::new("src/lib/util.jsx")),
            Language::JavaScript
        );
        assert_eq!(language_of(Path::new("src/lib/util.py")), Language::Python);
        assert_eq!(language_of(Path::new("src/lib/util.go")), Language::Go);
        assert_eq!(language_of(Path::new("src/lib/util.rs")), Language::Rust);
    }

    #[test]
    fn test_ts_import_parsing() {
        let edges = parse_imports("import { foo } from './bar';\n", Path::new("src/a.ts"));
        assert_eq!(edges.len(), 1);
        assert_eq!(edges[0].kind, ImportKind::Relative);
    }

    #[test]
    fn test_cycle_detection() {
        let edges = vec![
            ImportEdge {
                from: PathBuf::from("a.ts"),
                to: PathBuf::from("b.ts"),
                kind: ImportKind::Relative,
                line: 1,
            },
            ImportEdge {
                from: PathBuf::from("b.ts"),
                to: PathBuf::from("a.ts"),
                kind: ImportKind::Relative,
                line: 1,
            },
        ];
        let cycles = find_cycles(&edges);
        assert!(!cycles.is_empty());
    }
}
