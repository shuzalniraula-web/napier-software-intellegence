//! Reproducible Rust side of the Nykst engine benchmark.
//!
//! Scans the real repository with the engine's own import parser, builds the
//! engine's real dependency graph, and computes blast radius for a fixed set
//! of production files. Emits one JSON object on stdout with measured timings.
//!
//! The TypeScript harness in scripts/benchmark-engines.mjs uses the same
//! extraction rules, the same path resolution and the same level thresholds.
//! Only the implementation language and runtime differ.

use nykst_engine::blast_radius::{self, GuardVerdict};
use nykst_engine::graph;
use nykst_engine::{BlastLevel, Engine, ImportEdge, Language, SourceFile};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "coverage",
    "vendor",
    ".output",
    ".vinxi",
    ".tanstack",
];
const EXTENSIONS: &[&str] = &["ts", "tsx", "js", "jsx"];
const TARGETS: &[&str] = &[
    "src/lib/blast-radius.ts",
    "src/lib/rust-engine.ts",
    "src/lib/graph-data.ts",
    "src/lib/mcp.server.ts",
];

fn walk(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
    paths.sort();
    for path in paths {
        if path.is_dir() {
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !SKIP_DIRS.contains(&name) {
                walk(root, &path, out);
            }
            continue;
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if !EXTENSIONS.contains(&ext) {
            continue;
        }
        if let Ok(rel) = path.strip_prefix(root) {
            out.push(rel.to_path_buf());
        }
    }
}

fn slash(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Resolve "." and ".." segments without touching the filesystem.
fn normalize(input: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in input.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    parts.join("/")
}

/// Map an import target to a real file, using the same rules as the TS harness.
/// `spec` is already the engine's resolved `to` value (relative imports have
/// been joined to the importing file's directory by `graph::resolve_import`).
fn canonicalize(from: &str, spec: &str, files: &HashSet<String>) -> Option<String> {
    let base = if let Some(rest) = spec.strip_prefix("@/") {
        format!("src/{rest}")
    } else if spec.starts_with('.') {
        let dir = from.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        normalize(&format!("{dir}/{spec}"))
    } else if spec.starts_with('/') {
        normalize(spec.trim_start_matches('/'))
    } else if spec.contains('/') || spec.contains('@') {
        normalize(spec)
    } else {
        return None;
    };
    let candidates = [
        base.clone(),
        format!("{base}.ts"),
        format!("{base}.tsx"),
        format!("{base}.js"),
        format!("{base}.jsx"),
        format!("{base}/index.ts"),
        format!("{base}/index.tsx"),
        format!("{base}/index.js"),
    ];
    candidates.into_iter().find(|c| files.contains(c))
}

fn json_string(value: &str) -> String {
    let mut out = String::from("\"");
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn json_array(values: &[String]) -> String {
    let items: Vec<String> = values.iter().map(|v| json_string(v)).collect();
    format!("[{}]", items.join(","))
}

fn level_name(level: &BlastLevel) -> &'static str {
    match level {
        BlastLevel::Low => "low",
        BlastLevel::Moderate => "moderate",
        BlastLevel::High => "high",
        BlastLevel::Critical => "critical",
    }
}

fn language_for(path: &str) -> Language {
    match path.rsplit_once('.').map(|(_, e)| e) {
        Some("ts") | Some("tsx") => Language::TypeScript,
        Some("js") | Some("jsx") | Some("mjs") | Some("cjs") => Language::JavaScript,
        _ => Language::Unknown,
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let gate_target = if args.first().map(String::as_str) == Some("--gate") {
        args.get(1).cloned()
    } else {
        None
    };
    let root = if gate_target.is_some() {
        std::env::current_dir().expect("current directory must exist")
    } else {
        args.first()
            .cloned()
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
    };
    let root = fs::canonicalize(&root).expect("repository root must exist");

    let parse_start = Instant::now();

    let mut paths = Vec::new();
    walk(&root, &root, &mut paths);
    let files: HashSet<String> = paths.iter().map(|p| slash(p)).collect();

    let mut engine = Engine::new();
    let mut contents: HashMap<String, String> = HashMap::new();
    for path in &paths {
        let rel = slash(path);
        if let Ok(content) = fs::read_to_string(root.join(path)) {
            let source = SourceFile {
                path: PathBuf::from(&rel),
                language: language_for(&rel),
                content: content.clone(),
                imports: Vec::new(),
                exports: Vec::new(),
                symbols: Vec::new(),
            };
            engine.add_file(source);
            contents.insert(rel, content);
        }
    }

    let mut edges_added = 0usize;
    let mut seen_edges: HashSet<(String, String)> = HashSet::new();
    let mut rel_paths: Vec<String> = contents.keys().cloned().collect();
    rel_paths.sort();
    for from in &rel_paths {
        let content = match contents.get(from) {
            Some(c) => c,
            None => continue,
        };
        let parsed = graph::parse_imports(content, Path::new(from));
        for edge in parsed {
            let to = slash(&edge.to);
            if let Some(target) = canonicalize(from, &to, &files) {
                if seen_edges.insert((from.clone(), target.clone())) {
                    engine.add_edge(ImportEdge {
                        from: PathBuf::from(from),
                        to: PathBuf::from(&target),
                        kind: edge.kind,
                        line: edge.line,
                    });
                    edges_added += 1;
                }
            }
        }
    }
    let parse_ms = parse_start.elapsed().as_secs_f64() * 1000.0;

    if let Some(target) = gate_target {
        let radius = engine.compute_blast_radius(&PathBuf::from(&target));
        let verdict = match blast_radius::verdict_from_radius(&radius) {
            GuardVerdict::Allow => "allow",
            GuardVerdict::Warn => "warn",
            GuardVerdict::Block => "block",
        };
        let mut direct: Vec<String> = radius.dependents.iter().map(|p| slash(p)).collect();
        let mut transitive: Vec<String> = radius
            .transitive_dependents
            .iter()
            .map(|p| slash(p))
            .collect();
        direct.sort();
        transitive.sort();
        println!(
            "{{\"engine\":\"rust\",\"target\":{},\"verdict\":{},\"level\":{},\"direct\":{},\"transitive\":{},\"runtime_dependents\":{},\"parse_ms\":{:.3}}}",
            json_string(&target),
            json_string(verdict),
            json_string(level_name(&radius.level)),
            json_array(&direct),
            json_array(&transitive),
            radius.runtime_dependents,
            parse_ms
        );
        return;
    }

    let blast_start = Instant::now();
    let mut results = Vec::new();
    for target in TARGETS {
        let path = PathBuf::from(target);
        if !files.contains(*target) {
            panic!("benchmark target missing from repository: {target}");
        }
        let radius = engine.compute_blast_radius(&path);
        let mut direct: Vec<String> = radius.dependents.iter().map(|p| slash(p)).collect();
        let mut transitive: Vec<String> = radius
            .transitive_dependents
            .iter()
            .map(|p| slash(p))
            .collect();
        direct.sort();
        transitive.sort();
        results.push(format!(
            "{{\"target\":{},\"direct\":{},\"transitive\":{},\"level\":{},\"runtime_dependents\":{}}}",
            json_string(target),
            json_array(&direct),
            json_array(&transitive),
            json_string(level_name(&radius.level)),
            radius.runtime_dependents
        ));
    }
    let blast_ms = blast_start.elapsed().as_secs_f64() * 1000.0;

    println!(
        "{{\"engine\":\"rust\",\"files_scanned\":{},\"edges\":{},\"parse_ms\":{:.3},\"blast_ms\":{:.3},\"results\":[{}]}}",
        files.len(),
        edges_added,
        parse_ms,
        blast_ms,
        results.join(",")
    );
}
