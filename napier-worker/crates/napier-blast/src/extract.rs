//! Tree-sitter symbol extraction and before/after symbol diffing.
//!
//! Native builds only (`--features tree-sitter`). Extracts named symbols
//! (functions, types, classes, …) with their normalized node text, then
//! diffs two versions of a file: added, removed, or text-modified symbols
//! become `SymbolChange`s — exactly the seeds the blast walk consumes.

use tree_sitter::{Node, Parser};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedSymbol {
    pub name: String,
    pub kind: String,
    pub line: usize,
    /// Whitespace-normalized node text: signature changes alter this.
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SymbolChangeKind {
    Added,
    Removed,
    Modified,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SymbolChange {
    pub name: String,
    pub kind: String,
    pub change: SymbolChangeKind,
}

fn normalize(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_with(source: &str, language: tree_sitter::Language) -> Option<tree_sitter::Tree> {
    let mut parser = Parser::new();
    parser.set_language(&language).ok()?;
    parser.parse(source, None)
}

fn kind_label(node_kind: &str) -> Option<&'static str> {
    Some(match node_kind {
        // Rust
        "function_item" => "function",
        "struct_item" => "struct",
        "enum_item" => "enum",
        "trait_item" => "trait",
        "type_item" => "type",
        "const_item" => "const",
        "static_item" => "static",
        "mod_item" => "module",
        // TypeScript / TSX
        "function_declaration" | "generator_function_declaration" => "function",
        "class_declaration" | "abstract_class_declaration" => "class",
        "method_definition" => "method",
        "interface_declaration" => "interface",
        "type_alias_declaration" => "type",
        "enum_declaration" => "enum",
        "variable_declarator" => "variable",
        _ => return None,
    })
}

fn collect(source: &str, root: Node<'_>) -> Vec<ExtractedSymbol> {
    let mut out = Vec::new();
    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        if let Some(kind) = kind_label(node.kind()) {
            if let Some(name_node) = node.child_by_field_name("name") {
                if let Ok(name) = name_node.utf8_text(source.as_bytes()) {
                    out.push(ExtractedSymbol {
                        name: name.to_string(),
                        kind: kind.to_string(),
                        line: node.start_position().row + 1,
                        text: normalize(node.utf8_text(source.as_bytes()).unwrap_or("")),
                    });
                }
            }
        }
        let mut cursor = node.walk();
        for child in node.children(&mut cursor) {
            stack.push(child);
        }
    }
    out.sort_by(|a, b| a.line.cmp(&b.line).then_with(|| a.name.cmp(&b.name)));
    out
}

/// Extract named symbols from Rust source.
pub fn extract_rust_symbols(source: &str) -> Vec<ExtractedSymbol> {
    match parse_with(source, tree_sitter_rust::language()) {
        Some(tree) => collect(source, tree.root_node()),
        None => Vec::new(),
    }
}

/// Extract named symbols from TypeScript (`tsx = false`) or TSX source.
pub fn extract_typescript_symbols(source: &str, tsx: bool) -> Vec<ExtractedSymbol> {
    let language = if tsx {
        tree_sitter_typescript::language_tsx()
    } else {
        tree_sitter_typescript::language_typescript()
    };
    match parse_with(source, language) {
        Some(tree) => collect(source, tree.root_node()),
        None => Vec::new(),
    }
}

/// Diff two symbol lists by name: added, removed, or text-modified.
pub fn diff_symbols(before: &[ExtractedSymbol], after: &[ExtractedSymbol]) -> Vec<SymbolChange> {
    use std::collections::HashMap;
    let before_map: HashMap<&str, &ExtractedSymbol> =
        before.iter().map(|s| (s.name.as_str(), s)).collect();
    let after_map: HashMap<&str, &ExtractedSymbol> =
        after.iter().map(|s| (s.name.as_str(), s)).collect();
    let mut changes = Vec::new();
    for sym in after {
        match before_map.get(sym.name.as_str()) {
            None => changes.push(SymbolChange {
                name: sym.name.clone(),
                kind: sym.kind.clone(),
                change: SymbolChangeKind::Added,
            }),
            Some(old) if old.text != sym.text || old.kind != sym.kind => {
                changes.push(SymbolChange {
                    name: sym.name.clone(),
                    kind: sym.kind.clone(),
                    change: SymbolChangeKind::Modified,
                })
            }
            _ => {}
        }
    }
    for sym in before {
        if !after_map.contains_key(sym.name.as_str()) {
            changes.push(SymbolChange {
                name: sym.name.clone(),
                kind: sym.kind.clone(),
                change: SymbolChangeKind::Removed,
            });
        }
    }
    changes.sort_by(|a, b| a.name.cmp(&b.name));
    changes
}

/// Convenience: extract Rust symbols from `before`/`after` and diff them.
pub fn diff_rust_sources(before: &str, after: &str) -> Vec<SymbolChange> {
    diff_symbols(&extract_rust_symbols(before), &extract_rust_symbols(after))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RUST_BEFORE: &str = r#"
pub fn alpha(x: i32) -> i32 { x + 1 }
pub struct Widget { pub id: i32 }
"#;

    const RUST_AFTER: &str = r#"
pub fn alpha(x: String) -> String { x.clone() }
pub struct Widget { pub id: i32 }
pub fn beta() {}
"#;

    #[test]
    fn extracts_rust_symbols_with_lines() {
        let symbols = extract_rust_symbols(RUST_BEFORE);
        let names: Vec<&str> = symbols.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["alpha", "Widget"]);
        assert_eq!(symbols[0].kind, "function");
        assert_eq!(symbols[1].kind, "struct");
        assert!(symbols[0].line >= 1);
    }

    #[test]
    fn diff_reports_modified_and_added() {
        let changes = diff_rust_sources(RUST_BEFORE, RUST_AFTER);
        let by_name: std::collections::HashMap<&str, SymbolChangeKind> = changes
            .iter()
            .map(|c| (c.name.as_str(), c.change))
            .collect();
        assert_eq!(by_name.get("alpha"), Some(&SymbolChangeKind::Modified));
        assert_eq!(by_name.get("beta"), Some(&SymbolChangeKind::Added));
        assert!(
            !by_name.contains_key("Widget"),
            "unchanged struct stays silent"
        );
    }

    #[test]
    fn diff_reports_removed() {
        let changes = diff_rust_sources(RUST_AFTER, RUST_BEFORE);
        assert!(changes
            .iter()
            .any(|c| c.name == "beta" && c.change == SymbolChangeKind::Removed));
    }

    #[test]
    fn extracts_typescript_symbols() {
        let source = "export function greet(name: string): string { return name; }\n\
                      export interface User { id: number }\n";
        let symbols = extract_typescript_symbols(source, false);
        let names: Vec<&str> = symbols.iter().map(|s| s.name.as_str()).collect();
        assert!(names.contains(&"greet"), "got {names:?}");
        assert!(names.contains(&"User"), "got {names:?}");
    }
}
