//! Tree-sitter source scan (native builds, `--features tree-sitter`).
//!
//! Walks Rust and TypeScript ASTs looking for degradation that still runs:
//! - an I/O-shaped call (`query`, `execute`, `fetch`, …) inside a loop —
//!   the classic N+1 / unbounded-work shape;
//! - a loop with no exit (`loop {}`, `while true {}`, `for (;;) {}` with no
//!   `break`) — work that can never terminate on its own.
//!
//! Both emit `SILENT_DRIFT` issues with file + line evidence. Callee
//! matching is deliberately narrow (known I/O names) so ordinary in-loop
//! computation is never flagged.

use napier_core::{DriftType, IntelligenceIssue, SourceInput};
use tree_sitter::{Node, Parser};

fn is_query_call(callee_last_segment: &str) -> bool {
    let lower = callee_last_segment.to_lowercase();
    lower.contains("query")
        || lower.contains("execute")
        || [
            "fetch",
            "fetch_all",
            "request",
            "select",
            "find_many",
            "findmany",
            "get_many",
        ]
        .iter()
        .any(|name| lower == *name || lower.starts_with(&format!("{name}_")))
}

fn last_segment(callee: &str) -> &str {
    let callee = callee.trim();
    // Text after the last path/member separator, then the leading
    // identifier run (stops at `(` or whitespace).
    let after = callee.rsplit([':', '.', '>']).next().unwrap_or(callee);
    after
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .next()
        .unwrap_or(after)
}

fn node_text<'a>(node: Node<'_>, source: &'a str) -> &'a str {
    node.utf8_text(source.as_bytes()).unwrap_or("")
}

fn subtree_has_break(node: Node<'_>) -> bool {
    let mut stack = vec![node];
    while let Some(current) = stack.pop() {
        if matches!(current.kind(), "break_expression" | "break_statement") {
            return true;
        }
        let mut cursor = current.walk();
        for child in current.children(&mut cursor) {
            stack.push(child);
        }
    }
    false
}

fn is_unbounded_loop(node: Node<'_>, source: &str) -> bool {
    match node.kind() {
        "loop_expression" => !subtree_has_break(node),
        "while_loop" | "while_expression" | "while_statement" => {
            let condition = node
                .child_by_field_name("condition")
                .map(|c| {
                    node_text(c, source)
                        .trim()
                        .trim_matches(|ch| ch == '(' || ch == ')')
                })
                .unwrap_or("");
            condition == "true" && !subtree_has_break(node)
        }
        "for_statement" => {
            // `for (;;)` — no condition field at all.
            node.child_by_field_name("condition").is_none() && !subtree_has_break(node)
        }
        _ => false,
    }
}

fn is_loop_kind(kind: &str) -> bool {
    matches!(
        kind,
        // Rust grammar names
        "for_expression"
            | "while_expression"
            | "loop_expression"
            // TypeScript grammar names
            | "for_statement"
            | "while_statement"
            | "for_in_statement"
            | "do_statement"
    )
}

fn visit(
    node: Node<'_>,
    source: &str,
    file: &str,
    in_loop: bool,
    issues: &mut Vec<IntelligenceIssue>,
) {
    let kind = node.kind();
    let loop_here = is_loop_kind(kind);
    if loop_here && is_unbounded_loop(node, source) {
        let line = node.start_position().row + 1;
        issues.push(super::drift_issue_helper(
            DriftType::UnboundedLoop,
            file,
            None,
            1.0,
            "no-unbounded-loop",
            format!("{file}:{line} loop has no break and no falsifiable condition"),
        ));
    }
    let now_in_loop = in_loop || loop_here;

    if kind == "call_expression" && now_in_loop {
        if let Some(callee_node) = node.child_by_field_name("function") {
            let callee = node_text(callee_node, source);
            let segment = last_segment(callee);
            if is_query_call(segment) {
                let line = node.start_position().row + 1;
                issues.push(super::drift_issue_helper(
                    DriftType::NPlusOneQuery,
                    file,
                    None,
                    1.0,
                    "no-io-call-in-loop",
                    format!(
                        "{file}:{line} calls {segment} inside a loop — one I/O operation per iteration"
                    ),
                ));
            }
        }
    }

    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        visit(child, source, file, now_in_loop, issues);
    }
}

fn scan_one(source_input: &SourceInput, issues: &mut Vec<IntelligenceIssue>) -> bool {
    let language = match source_input.language.as_str() {
        "rust" => tree_sitter_rust::language(),
        "typescript" | "ts" => tree_sitter_typescript::language_typescript(),
        "tsx" => tree_sitter_typescript::language_tsx(),
        _ => return false,
    };
    let mut parser = Parser::new();
    if parser.set_language(&language).is_err() {
        return false;
    }
    let Some(tree) = parser.parse(&source_input.content, None) else {
        return false;
    };
    visit(
        tree.root_node(),
        &source_input.content,
        &source_input.path,
        false,
        issues,
    );
    true
}

/// Scan every supplied source file. Languages outside
/// rust/typescript/tsx are skipped (the caller reports limitations).
pub fn scan_sources(sources: &[SourceInput]) -> Vec<IntelligenceIssue> {
    let mut issues = Vec::new();
    for source in sources {
        scan_one(source, &mut issues);
    }
    issues
}

#[cfg(test)]
mod tests {
    use super::*;
    use napier_core::SourceInput;

    fn src(path: &str, language: &str, content: &str) -> SourceInput {
        SourceInput {
            path: path.to_string(),
            language: language.to_string(),
            content: content.to_string(),
        }
    }

    #[test]
    fn call_inside_loop_is_flagged_in_rust() {
        let content = r#"
fn load_all(db: &Db, ids: &[i32]) {
    for id in ids {
        let _row = db.execute_query(id);
    }
}
"#;
        let issues = scan_sources(&[src("src/load.rs", "rust", content)]);
        assert_eq!(issues.len(), 1, "got {issues:?}");
        assert_eq!(
            issues[0].drift.as_ref().unwrap().drift_type,
            DriftType::NPlusOneQuery
        );
        assert!(issues[0].evidence.contains("src/load.rs:"));
    }

    #[test]
    fn ordinary_call_outside_loop_is_not_flagged() {
        let content = r#"
fn load(db: &Db) {
    let _row = db.execute_query(1);
    let x = compute(2);
}
"#;
        let issues = scan_sources(&[src("src/load.rs", "rust", content)]);
        assert!(issues.is_empty(), "got {issues:?}");
    }

    #[test]
    fn while_true_without_break_is_unbounded() {
        let content = r#"
fn spin() {
    while true {
        tick();
    }
}
"#;
        let issues = scan_sources(&[src("src/spin.rs", "rust", content)]);
        assert!(issues
            .iter()
            .any(|i| i.drift.as_ref().unwrap().drift_type == DriftType::UnboundedLoop));
    }

    #[test]
    fn while_true_with_break_is_bounded() {
        let content = r#"
fn spin() {
    while true {
        if done() { break; }
        tick();
    }
}
"#;
        let issues = scan_sources(&[src("src/spin.rs", "rust", content)]);
        assert!(issues.is_empty(), "got {issues:?}");
    }

    #[test]
    fn typescript_loop_call_is_flagged() {
        let content = "async function load(ids: number[]) {\n  for (const id of ids) { await db.query(id); }\n}\n";
        let issues = scan_sources(&[src("src/load.ts", "typescript", content)]);
        assert!(issues
            .iter()
            .any(|i| i.drift.as_ref().unwrap().drift_type == DriftType::NPlusOneQuery));
    }
}
