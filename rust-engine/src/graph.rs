//! Graph construction and traversal for code intelligence.
//!
//! Builds a directed graph of files and their import relationships,
//! enabling reachability analysis, cycle detection, and service boundary
//! identification.

use crate::{ImportEdge, ImportKind, Language, SourceFile};
use std::path::{Path, PathBuf};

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
    let mut line_num = 0;

    for line in content.lines() {
        line_num += 1;
        let trimmed = line.trim();

        // TypeScript/JavaScript imports
        if let Some(captures) = parse_ts_import(trimmed) {
            edges.push(ImportEdge {
                from: path.to_path_buf(),
                to: resolve_import(path, &captures),
                kind: classify_import(&captures),
                line: line_num,
            });
        }

        // Python imports
        if let Some(captures) = parse_py_import(trimmed) {
            edges.push(ImportEdge {
                from: path.to_path_buf(),
                to: resolve_import(path, &captures),
                kind: ImportKind::Internal,
                line: line_num,
            });
        }

        // Go imports
        if let Some(captures) = parse_go_import(trimmed) {
            edges.push(ImportEdge {
                from: path.to_path_buf(),
                to: resolve_import(path, &captures),
                kind: ImportKind::External,
                line: line_num,
            });
        }

        // Rust imports
        if let Some(captures) = parse_rs_import(trimmed) {
            edges.push(ImportEdge {
                from: path.to_path_buf(),
                to: resolve_import(path, &captures),
                kind: ImportKind::Internal,
                line: line_num,
            });
        }
    }

    edges
}

/// Parse a TypeScript/JavaScript import/require statement.
fn parse_ts_import(line: &str) -> Option<String> {
    // import ... from "..."
    let re = regex_lite::regex!(r#"import\s+(?:[\w*,\s{}]+\s+from\s+)["']([^"']+)["']"#);
    if let Some(caps) = re.captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    // require("...")
    let re = regex_lite::regex!(r#"require\(\s*["']([^"']+)["']\s*\)"#);
    if let Some(caps) = re.captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    None
}

/// Parse a Python import statement.
fn parse_py_import(line: &str) -> Option<String> {
    // import foo
    let re = regex_lite::regex!(r#"^\s*import\s+([\w.]+)"#);
    if let Some(caps) = re.captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    // from foo import bar
    let re = regex_lite::regex!(r#"^\s*from\s+([\w.]+)\s+import"#);
    if let Some(caps) = re.captures(line) {
        return Some(caps.get(1)?.as_str().to_string());
    }
    None
}

/// Parse a Go import statement.
fn parse_go_import(line: &str) -> Option<String> {
    let re = regex_lite::regex!(r#"["']([^"']+)["']"#);
    if let Some(caps) = re.captures(line) {
        let s = caps.get(1)?.as_str();
        if s.contains('.') || s.starts_with('/') {
            return Some(s.to_string());
        }
    }
    None
}

/// Parse a Rust use statement.
fn parse_rs_import(line: &str) -> Option<String> {
    let re = regex_lite::regex!(r#"^\s*use\s+([\w:]+)"#);
    if let Some(caps) = re.captures(line) {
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
        graph.entry(edge.from.clone()).or_default().push(edge.to.clone());
    }

    let mut cycles = Vec::new();
    let mut visited: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();
    let mut rec_stack: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();
    let mut path: Vec<PathBuf> = Vec::new();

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

    for node in graph.keys() {
        if !visited.contains(node) {
            dfs(node, &graph, &mut visited, &mut rec_stack, &mut path, &mut cycles);
        }
    }

    cycles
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
        assert_eq!(language_of(Path::new("src/lib/util.ts")), Language::TypeScript);
        assert_eq!(language_of(Path::new("src/lib/util.jsx")), Language::JavaScript);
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
