//! Issue depth — the full "nervous system" picture behind one open issue.
//!
//! Ported 1:1 from the former TypeScript `issueDepth()` so verdicts are
//! identical, now computed in Rust from the stored analysis payload:
//! where the problem is, the detector evidence and failing paths, how it
//! became an issue (touching commits + PRs), legacy signals (first seen,
//! churn, co-change), architecture layers, direct + transitive (hop-2)
//! dependencies, import cycles, entrypoints/tests/services, and the
//! cross-repository reach. Pure function over plain inputs: no I/O, no
//! model, deterministic.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthImportInput {
    pub target: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub names: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzedFileInput {
    pub path: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub imports: Vec<DepthImportInput>,
    #[serde(default)]
    pub services: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthEdgeInput {
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthCommitInput {
    pub sha: String,
    pub message: String,
    pub date: String,
    pub files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthPrInput {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub merged_at: Option<String>,
    pub files: Vec<String>,
    #[serde(default)]
    pub closes: Vec<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthSnapshotIssueInput {
    pub title: String,
    pub body: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthTeamRepoInput {
    pub full_name: String,
    #[serde(default)]
    pub edges: Vec<DepthEdgeInput>,
    #[serde(default)]
    pub service_names: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthIssueInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub area: String,
    #[serde(default)]
    pub evidence: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub likely_files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthServiceCatalogInput {
    pub name: String,
    #[serde(default)]
    pub files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthRequest {
    pub repository: String,
    pub node_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_path: Option<String>,
    pub node_blast_level: String,
    pub node_blast_teams: usize,
    pub node_blast_services: usize,
    #[serde(default)]
    pub analyzed_files: Vec<AnalyzedFileInput>,
    #[serde(default)]
    pub services_catalog: Vec<DepthServiceCatalogInput>,
    #[serde(default)]
    pub cycles: Vec<Vec<String>>,
    #[serde(default)]
    pub dependency_edges: Vec<DepthEdgeInput>,
    #[serde(default)]
    pub history_commits: Vec<DepthCommitInput>,
    #[serde(default)]
    pub history_prs: Vec<DepthPrInput>,
    #[serde(default)]
    pub snapshot_issues: Vec<DepthSnapshotIssueInput>,
    #[serde(default)]
    pub team_repositories: Vec<DepthTeamRepoInput>,
    #[serde(default)]
    pub open_issues: Vec<DepthIssueInput>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthArea {
    pub area: String,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthDirectImporter {
    pub path: String,
    pub role: String,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDepthWire {
    pub areas: Vec<DepthArea>,
    pub failure: DepthFailure,
    pub dependencies: DepthDependencies,
    pub logic: String,
    pub history: Vec<DepthCommitWire>,
    pub pull_requests: Vec<DepthPrWire>,
    pub legacy: DepthLegacy,
    pub architecture: Vec<DepthArchitectureEntry>,
    pub organization: DepthOrganization,
    pub status: DepthStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthFailure {
    pub evidence: String,
    pub paths: Vec<String>,
    pub incidents: Vec<String>,
    pub recurrences: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthDependencies {
    pub direct: Vec<DepthDirectImporter>,
    pub count: usize,
    pub tests: Vec<String>,
    pub services: Vec<String>,
    pub entrypoints: Vec<String>,
    pub cycles: Vec<Vec<String>>,
    pub transitive: Vec<DepthTransitive>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthTransitive {
    pub path: String,
    pub via: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthCommitWire {
    pub sha: String,
    pub message: String,
    pub date: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthPrWire {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub merged_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthLegacy {
    pub first_seen: Option<String>,
    pub commits_touching: usize,
    pub co_changed: Vec<DepthCoChanged>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthCoChanged {
    pub path: String,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthArchitectureEntry {
    pub path: String,
    pub layer: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthOrganization {
    pub repositories: Vec<DepthRepoReach>,
    pub total_importers: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthRepoReach {
    pub repository: String,
    pub importers: Vec<String>,
    pub services: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthStatus {
    pub level: String,
    pub teams: usize,
    pub services: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthEntry {
    pub issue_id: String,
    pub depth: IssueDepthWire,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DepthResponse {
    pub repository: String,
    pub generated_at: String,
    pub depths: Vec<DepthEntry>,
    pub limitations: Vec<String>,
}

/// Role -> architectural layer. Mirrors the TypeScript mapping exactly.
fn layer_of_role(role: &str) -> Option<&'static str> {
    match role {
        "component" | "hook" | "route" | "api" => Some("ui"),
        "lib" => Some("service"),
        "server" => Some("repo"),
        _ => None,
    }
}

fn dirname_of(path: &str) -> String {
    match path.rfind('/') {
        Some(idx) if idx > 0 => path[..idx].to_string(),
        _ => "root".to_string(),
    }
}

fn compute_one(
    req: &DepthRequest,
    issue: &DepthIssueInput,
    by_path: &HashMap<&str, &AnalyzedFileInput>,
) -> IssueDepthWire {
    let files: Vec<String> = issue.likely_files.clone();
    let file_set: HashSet<&str> = files.iter().map(|f| f.as_str()).collect();

    let mut areas: Vec<DepthArea> = Vec::new();
    let mut area_index: HashMap<String, usize> = HashMap::new();
    for file in &files {
        let area = dirname_of(file);
        match area_index.get(&area) {
            Some(&idx) => areas[idx].files.push(file.clone()),
            None => {
                area_index.insert(area.clone(), areas.len());
                areas.push(DepthArea {
                    area,
                    files: vec![file.clone()],
                });
            }
        }
    }

    // Direct importers from the stored dependency graph (deduped by path,
    // first occurrence wins — mirrors the TS Map dedup).
    let mut direct: Vec<DepthDirectImporter> = Vec::new();
    let mut seen_importers: HashSet<&str> = HashSet::new();
    for edge in &req.dependency_edges {
        if !file_set.contains(edge.to.as_str()) {
            continue;
        }
        if seen_importers.insert(edge.from.as_str()) {
            direct.push(DepthDirectImporter {
                path: edge.from.clone(),
                role: if edge.kind == "external" {
                    "external".to_string()
                } else {
                    "imports".to_string()
                },
                line: 0,
            });
        }
    }

    let mut tests: Vec<String> = Vec::new();
    let mut services: Vec<String> = Vec::new();
    let push_unique = |list: &mut Vec<String>, value: &str| {
        if !list.iter().any(|v| v == value) {
            list.push(value.to_string());
        }
    };
    for file in &files {
        if let Some(analyzed) = by_path.get(file.as_str()) {
            if analyzed.role == "test" {
                push_unique(&mut tests, file);
            }
            for service in &analyzed.services {
                push_unique(&mut services, service);
            }
        }
    }
    let mut entrypoints: Vec<String> = Vec::new();
    for edge in &direct {
        if let Some(analyzed) = by_path.get(edge.path.as_str()) {
            if analyzed.role == "test" {
                push_unique(&mut tests, &edge.path);
            }
            if analyzed.role == "route" || analyzed.role == "api" {
                push_unique(&mut entrypoints, &edge.path);
            }
        }
    }
    for service in &req.services_catalog {
        if service.files.iter().any(|f| file_set.contains(f.as_str())) {
            push_unique(&mut services, &service.name);
        }
    }

    let cycles: Vec<Vec<String>> = req
        .cycles
        .iter()
        .filter(|cycle| cycle.iter().any(|path| file_set.contains(path.as_str())))
        .cloned()
        .collect();

    let incident_records: Vec<&DepthSnapshotIssueInput> = req
        .snapshot_issues
        .iter()
        .filter(|record| {
            if record.state.to_lowercase() != "closed" {
                return false;
            }
            let haystack = format!("{} {}", record.title, record.body).to_lowercase();
            files
                .iter()
                .any(|path| haystack.contains(&path.to_lowercase()))
        })
        .collect();
    let recurrences = incident_records.len();
    let incidents: Vec<String> = incident_records
        .iter()
        .take(6)
        .map(|record| {
            if record.title.is_empty() {
                "Closed issue".to_string()
            } else {
                record.title.clone()
            }
        })
        .collect();

    let failure_paths: Vec<String> = if files.is_empty() {
        vec![req
            .node_path
            .clone()
            .unwrap_or_else(|| req.node_label.clone())]
    } else {
        files.clone()
    };
    let evidence = if !issue.evidence.is_empty() {
        issue.evidence.clone()
    } else if !issue.body.is_empty() {
        issue.body.chars().take(240).collect()
    } else {
        "No detector evidence stored for this issue.".to_string()
    };

    let mut parts: Vec<String> = vec![
        format!(
            "{} file{} in {}",
            if files.is_empty() { 1 } else { files.len() },
            if files.len() == 1 { "" } else { "s" },
            if areas.is_empty() {
                "the selected area".to_string()
            } else {
                areas
                    .iter()
                    .map(|a| a.area.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            }
        ),
        format!(
            "imported by {} file{}",
            direct.len(),
            if direct.len() == 1 { "" } else { "s" }
        ),
    ];
    if !entrypoints.is_empty() {
        parts.push(format!(
            "reaching {} page/API entry point(s)",
            entrypoints.len()
        ));
    }
    if !services.is_empty() {
        parts.push(format!("{} service(s)", services.len()));
    }
    if !tests.is_empty() {
        parts.push(format!("{} test file(s)", tests.len()));
    }
    let cycle_sentence = if cycles.is_empty() {
        "No import cycle includes this code.".to_string()
    } else {
        format!(
            "{} import cycle(s) include this code, so the blast does not stop at one hop.",
            cycles.len()
        )
    };
    let logic = format!(
        "A failure here travels along this chain: {}. {}",
        parts.join(" → "),
        cycle_sentence
    );

    // GitHub history timestamps are ISO-8601 UTC, for which lexicographic
    // order is chronological order — no date parser needed (and none is
    // available in the wasm build).
    let mut touching: Vec<&DepthCommitInput> = req
        .history_commits
        .iter()
        .filter(|c| c.files.iter().any(|f| files.contains(f)))
        .collect();
    touching.sort_by(|a, b| b.date.cmp(&a.date));
    let history: Vec<DepthCommitWire> = touching
        .iter()
        .take(5)
        .map(|c| DepthCommitWire {
            sha: c.sha.clone(),
            message: c.message.clone(),
            date: c.date.clone(),
            url: c.url.clone(),
        })
        .collect();

    let commits_touching = touching.len();
    let first_seen = touching
        .iter()
        .map(|c| c.date.as_str())
        .filter(|d| !d.is_empty())
        .min()
        .map(|d| d.to_string());
    let mut co_counts: HashMap<&str, usize> = HashMap::new();
    for commit in &touching {
        for file in &commit.files {
            if !files.contains(file) {
                *co_counts.entry(file.as_str()).or_insert(0) += 1;
            }
        }
    }
    let mut co_changed: Vec<DepthCoChanged> = co_counts
        .into_iter()
        .filter(|(_, count)| *count >= 2)
        .map(|(path, count)| DepthCoChanged {
            path: path.to_string(),
            count,
        })
        .collect();
    co_changed.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.path.cmp(&b.path)));
    co_changed.truncate(5);
    let legacy = DepthLegacy {
        first_seen,
        commits_touching,
        co_changed,
    };

    let mut prs: Vec<&DepthPrInput> = req
        .history_prs
        .iter()
        .filter(|pr| pr.files.iter().any(|f| files.contains(f)))
        .collect();
    // ISO strings sort chronologically; None (unmerged) sorts last.
    prs.sort_by(|a, b| b.merged_at.cmp(&a.merged_at));
    let pull_requests: Vec<DepthPrWire> = prs
        .iter()
        .take(5)
        .map(|pr| DepthPrWire {
            number: pr.number,
            title: pr.title.clone(),
            state: pr.state.clone(),
            merged_at: pr.merged_at.clone(),
            url: if req.repository.is_empty() {
                None
            } else {
                Some(format!(
                    "https://github.com/{}/pull/{}",
                    req.repository, pr.number
                ))
            },
        })
        .collect();

    let direct_paths: HashSet<&str> = direct.iter().map(|d| d.path.as_str()).collect();
    let mut transitive_map: HashMap<&str, &str> = HashMap::new();
    for edge in &req.dependency_edges {
        if !direct_paths.contains(edge.to.as_str()) {
            continue;
        }
        if files.contains(&edge.from) || direct_paths.contains(edge.from.as_str()) {
            continue;
        }
        transitive_map
            .entry(edge.from.as_str())
            .or_insert(edge.to.as_str());
    }
    let mut transitive: Vec<DepthTransitive> = transitive_map
        .iter()
        .map(|(path, via)| DepthTransitive {
            path: path.to_string(),
            via: via.to_string(),
        })
        .collect();
    transitive.sort_by(|a, b| a.path.cmp(&b.path));
    transitive.truncate(6);

    let architecture: Vec<DepthArchitectureEntry> = files
        .iter()
        .map(|path| DepthArchitectureEntry {
            path: path.clone(),
            layer: by_path
                .get(path.as_str())
                .and_then(|f| layer_of_role(&f.role))
                .map(|l| l.to_string()),
        })
        .collect();

    let mut organization = DepthOrganization {
        repositories: Vec::new(),
        total_importers: 0,
    };
    for other in &req.team_repositories {
        if other.full_name.is_empty() || other.full_name == req.repository {
            continue;
        }
        let mut hits: Vec<&str> = Vec::new();
        for edge in &other.edges {
            let matched = files
                .iter()
                .any(|path| edge.to.ends_with(path.as_str()) || path.ends_with(edge.to.as_str()));
            if matched && !hits.contains(&edge.from.as_str()) {
                hits.push(edge.from.as_str());
            }
        }
        if hits.is_empty() {
            continue;
        }
        organization.total_importers += hits.len();
        organization.repositories.push(DepthRepoReach {
            repository: other.full_name.clone(),
            importers: hits.iter().map(|s| s.to_string()).collect(),
            services: other.service_names.iter().take(5).cloned().collect(),
        });
    }

    IssueDepthWire {
        areas,
        failure: DepthFailure {
            evidence,
            paths: failure_paths,
            incidents,
            recurrences,
        },
        dependencies: DepthDependencies {
            count: direct.len(),
            direct,
            tests,
            services,
            entrypoints,
            cycles,
            transitive,
        },
        logic,
        history,
        pull_requests,
        legacy,
        architecture,
        organization,
        status: DepthStatus {
            level: req.node_blast_level.clone(),
            teams: req.node_blast_teams,
            services: req.node_blast_services,
        },
    }
}

/// Compute depth for every open issue in the request, in input order.
/// `generated_at` is supplied by the caller (the wasm worker has no
/// clock of its own in core; the native server passes chrono time).
pub fn compute_depths(req: &DepthRequest, generated_at: &str) -> DepthResponse {
    let by_path: HashMap<&str, &AnalyzedFileInput> = req
        .analyzed_files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();
    let mut limitations: Vec<String> = Vec::new();
    if req.analyzed_files.is_empty() {
        limitations.push(
            "no analyzed files supplied: importers, tests, entrypoints and layers cannot be derived"
                .to_string(),
        );
    }
    if req.history_commits.is_empty() {
        limitations.push(
            "no commit history supplied: history and legacy sections will be empty".to_string(),
        );
    }
    let depths = req
        .open_issues
        .iter()
        .map(|issue| DepthEntry {
            issue_id: issue.id.clone(),
            depth: compute_one(req, issue, &by_path),
        })
        .collect();
    DepthResponse {
        repository: req.repository.clone(),
        generated_at: generated_at.to_string(),
        depths,
        limitations,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> DepthRequest {
        DepthRequest {
            repository: "example/repo".to_string(),
            node_label: "src/lib".to_string(),
            node_path: Some("src/lib/a.ts".to_string()),
            node_blast_level: "High".to_string(),
            node_blast_teams: 1,
            node_blast_services: 2,
            analyzed_files: vec![AnalyzedFileInput {
                path: "src/lib/a.ts".to_string(),
                role: "lib".to_string(),
                imports: Vec::new(),
                services: Vec::new(),
            }],
            services_catalog: Vec::new(),
            cycles: vec![vec!["src/lib/a.ts".to_string(), "src/lib/b.ts".to_string()]],
            dependency_edges: vec![
                DepthEdgeInput {
                    from: "src/lib/b.ts".to_string(),
                    to: "src/lib/a.ts".to_string(),
                    kind: "internal".to_string(),
                },
                DepthEdgeInput {
                    from: "src/lib/c.ts".to_string(),
                    to: "src/lib/b.ts".to_string(),
                    kind: "internal".to_string(),
                },
            ],
            history_commits: vec![
                DepthCommitInput {
                    sha: "old1111aaaa".to_string(),
                    message: "initial a".to_string(),
                    date: "2024-03-01T00:00:00Z".to_string(),
                    files: vec!["src/lib/a.ts".to_string()],
                    url: None,
                },
                DepthCommitInput {
                    sha: "mid2222bbbb".to_string(),
                    message: "change a and b".to_string(),
                    date: "2025-01-01T00:00:00Z".to_string(),
                    files: vec!["src/lib/a.ts".to_string(), "src/lib/b.ts".to_string()],
                    url: None,
                },
                DepthCommitInput {
                    sha: "new3333cccc".to_string(),
                    message: "change a and b again".to_string(),
                    date: "2026-06-01T00:00:00Z".to_string(),
                    files: vec!["src/lib/a.ts".to_string(), "src/lib/b.ts".to_string()],
                    url: None,
                },
            ],
            history_prs: vec![DepthPrInput {
                number: 12,
                title: "Fix a signature".to_string(),
                state: "closed".to_string(),
                merged_at: Some("2026-06-02T00:00:00Z".to_string()),
                files: vec!["src/lib/a.ts".to_string()],
                closes: Vec::new(),
            }],
            snapshot_issues: vec![
                DepthSnapshotIssueInput {
                    title: "Crash in foo".to_string(),
                    body: "src/lib/a.ts exploded".to_string(),
                    state: "closed".to_string(),
                },
                DepthSnapshotIssueInput {
                    title: "Another crash".to_string(),
                    body: "src/lib/a.ts again".to_string(),
                    state: "closed".to_string(),
                },
            ],
            team_repositories: Vec::new(),
            open_issues: vec![DepthIssueInput {
                id: "1".to_string(),
                title: "Crash".to_string(),
                area: "src/lib".to_string(),
                evidence: "detector evidence".to_string(),
                body: String::new(),
                likely_files: vec!["src/lib/a.ts".to_string()],
            }],
        }
    }

    #[test]
    fn deep_fields_match_the_typescript_semantics() {
        let resp = compute_depths(&fixture(), "2026-12-12T00:00:00Z");
        let d = &resp.depths[0].depth;
        assert_eq!(d.legacy.first_seen.as_deref(), Some("2024-03-01T00:00:00Z"));
        assert_eq!(d.legacy.commits_touching, 3);
        assert_eq!(
            d.legacy.co_changed,
            vec![DepthCoChanged {
                path: "src/lib/b.ts".to_string(),
                count: 2
            }]
        );
        assert_eq!(d.pull_requests.len(), 1);
        assert_eq!(
            d.pull_requests[0].url.as_deref(),
            Some("https://github.com/example/repo/pull/12")
        );
        assert_eq!(
            d.dependencies.transitive,
            vec![DepthTransitive {
                path: "src/lib/c.ts".to_string(),
                via: "src/lib/b.ts".to_string()
            }]
        );
        assert_eq!(d.dependencies.cycles.len(), 1);
        assert_eq!(
            d.architecture,
            vec![DepthArchitectureEntry {
                path: "src/lib/a.ts".to_string(),
                layer: Some("service".to_string())
            }]
        );
        assert_eq!(d.failure.recurrences, 2);
        assert_eq!(d.dependencies.direct[0].path, "src/lib/b.ts");
        assert!(d.logic.contains("imported by 1 file"));
        assert!(d.logic.contains("1 import cycle(s)"));
        assert_eq!(d.status.level, "High");
        assert_eq!(d.history[0].sha, "new3333cccc");
    }

    #[test]
    fn org_reach_uses_team_edges() {
        let mut req = fixture();
        req.team_repositories = vec![DepthTeamRepoInput {
            full_name: "example/other".to_string(),
            edges: vec![DepthEdgeInput {
                from: "src/x.ts".to_string(),
                to: "src/lib/a.ts".to_string(),
                kind: "internal".to_string(),
            }],
            service_names: vec!["svc".to_string()],
        }];
        let resp = compute_depths(&req, "2026-12-12T00:00:00Z");
        let org = &resp.depths[0].depth.organization;
        assert_eq!(org.total_importers, 1);
        assert_eq!(org.repositories[0].repository, "example/other");
    }

    #[test]
    fn empty_history_is_honest() {
        let mut req = fixture();
        req.history_commits.clear();
        let resp = compute_depths(&req, "2026-12-12T00:00:00Z");
        let d = &resp.depths[0].depth;
        assert!(d.history.is_empty());
        assert_eq!(d.legacy.commits_touching, 0);
        assert!(resp
            .limitations
            .iter()
            .any(|l| l.contains("no commit history")));
    }
}
