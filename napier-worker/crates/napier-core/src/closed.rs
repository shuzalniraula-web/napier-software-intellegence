//! Closed-issue intelligence — deeper than a GitHub "closed" badge.
//!
//! A closed issue is not proof that the risk is gone. This engine joins the
//! stored issue to: the exact affected paths, the commits/PRs that touched
//! those paths, PRs that explicitly closed the issue, later closed issues and
//! still-open issues on the same paths (recurrence), architecture layers,
//! direct + hop-2 importers, cycles, entrypoints/tests/services, and legacy
//! churn/co-change signals.
//!
//! Classification is deliberately honest: without a joined CI outcome there
//! is no "verified" claim. The engine reports `fix-linked`, `commit-only`,
//! `unlinked` or `recurred`, with the evidence behind each.
//!
//! No LLM, no network, no invented causality.

use crate::depth::{
    AnalyzedFileInput, DepthCommitInput, DepthEdgeInput, DepthPrInput, DepthTeamRepoInput,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedIssueInput {
    pub id: String,
    pub number: u64,
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub closed_at: Option<String>,
    #[serde(default)]
    pub likely_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedRequest {
    pub repository: String,
    #[serde(default)]
    pub analyzed_files: Vec<AnalyzedFileInput>,
    #[serde(default)]
    pub dependency_edges: Vec<DepthEdgeInput>,
    #[serde(default)]
    pub history_commits: Vec<DepthCommitInput>,
    #[serde(default)]
    pub history_prs: Vec<DepthPrInput>,
    #[serde(default)]
    pub closed_issues: Vec<ClosedIssueInput>,
    #[serde(default)]
    pub open_issues: Vec<crate::depth::DepthIssueInput>,
    #[serde(default)]
    pub team_repositories: Vec<DepthTeamRepoInput>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClosedClass {
    Recurred,
    FixLinked,
    CommitOnly,
    Unlinked,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedLink {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub merged_at: Option<String>,
    pub url: String,
    pub explicitly_closes: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedChange {
    pub sha: String,
    pub message: String,
    pub date: String,
    pub url: Option<String>,
    pub after_issue_created: bool,
    pub before_issue_closed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedRecurrence {
    pub id: String,
    pub title: String,
    pub at: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedCoChange {
    pub path: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedDossier {
    pub id: String,
    pub number: u64,
    pub title: String,
    pub classification: ClosedClass,
    pub classification_reason: String,
    pub failure: ClosedFailure,
    pub paths: Vec<String>,
    pub architecture: Vec<ClosedArchitectureEntry>,
    pub fix: ClosedFix,
    pub recurrence: ClosedRecurrenceReport,
    pub legacy: ClosedLegacy,
    pub dependencies: ClosedDependencies,
    pub organization: crate::depth::DepthOrganization,
    pub outcome: ClosedOutcome,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedFailure {
    pub evidence: String,
    pub labels: Vec<String>,
    pub created_at: Option<String>,
    pub closed_at: Option<String>,
    pub root_cause_candidates: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedArchitectureEntry {
    pub path: String,
    pub layer: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedFix {
    pub linked_prs: Vec<ClosedLink>,
    pub touching_commits: Vec<ClosedChange>,
    pub has_merged_fix: bool,
    pub has_commit_after_creation: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedRecurrenceReport {
    pub later_closed: Vec<ClosedRecurrence>,
    pub still_open: Vec<ClosedRecurrence>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedLegacy {
    pub first_seen: Option<String>,
    pub commits_touching: usize,
    pub co_changed: Vec<ClosedCoChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedDependencies {
    pub direct_importers: Vec<String>,
    pub transitive: Vec<crate::depth::DepthTransitive>,
    pub cycles: Vec<Vec<String>>,
    pub entrypoints: Vec<String>,
    pub tests: Vec<String>,
    pub services: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedOutcome {
    pub ci_verified: bool,
    pub verification_note: String,
    pub guard_lesson: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedResponse {
    pub repository: String,
    pub generated_at: String,
    pub dossiers: Vec<ClosedDossier>,
    pub limitations: Vec<String>,
}

fn layer_of_role(role: &str) -> Option<&'static str> {
    match role {
        "component" | "hook" | "route" | "api" => Some("ui"),
        "lib" => Some("service"),
        "server" => Some("repo"),
        _ => None,
    }
}

fn matches_paths(issue_title: &str, issue_body: &str, files: &[AnalyzedFileInput]) -> Vec<String> {
    let haystack = format!("{} {}", issue_title, issue_body).to_lowercase();
    files
        .iter()
        .filter(|file| {
            let stem = file
                .path
                .rsplit('/')
                .next()
                .unwrap_or(&file.path)
                .split('.')
                .next()
                .unwrap_or("")
                .to_lowercase();
            stem.len() > 3 && haystack.contains(&stem)
        })
        .map(|file| file.path.clone())
        .collect()
}

fn is_after(date: &str, than: &str) -> bool {
    !date.is_empty() && !than.is_empty() && date > than
}

fn is_before(date: &str, than: &str) -> bool {
    !date.is_empty() && !than.is_empty() && date < than
}

fn compute_one(req: &ClosedRequest, issue: &ClosedIssueInput) -> ClosedDossier {
    let analyzed_by_path: HashMap<&str, &AnalyzedFileInput> = req
        .analyzed_files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();
    let mut paths: Vec<String> = issue.likely_files.clone();
    for path in matches_paths(&issue.title, &issue.body, &req.analyzed_files) {
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    let path_set: HashSet<&str> = paths.iter().map(|p| p.as_str()).collect();

    let evidence = if !issue.body.is_empty() {
        issue.body.chars().take(500).collect::<String>()
    } else {
        issue.title.clone()
    };

    let linked_prs: Vec<ClosedLink> = req
        .history_prs
        .iter()
        .filter(|pr| {
            pr.closes.contains(&issue.number)
                || pr.files.iter().any(|file| path_set.contains(file.as_str()))
        })
        .map(|pr| {
            let repo = &req.repository;
            ClosedLink {
                number: pr.number,
                title: pr.title.clone(),
                state: pr.state.clone(),
                merged_at: pr.merged_at.clone(),
                url: if repo.is_empty() {
                    String::new()
                } else {
                    format!("https://github.com/{repo}/pull/{}", pr.number)
                },
                explicitly_closes: pr.closes.contains(&issue.number),
            }
        })
        .collect();

    let touching: Vec<&DepthCommitInput> = req
        .history_commits
        .iter()
        .filter(|commit| commit.files.iter().any(|f| path_set.contains(f.as_str())))
        .collect();
    let touching_commits: Vec<ClosedChange> = touching
        .iter()
        .map(|commit| ClosedChange {
            sha: commit.sha.clone(),
            message: commit.message.clone(),
            date: commit.date.clone(),
            url: commit.url.clone(),
            after_issue_created: issue
                .created_at
                .as_deref()
                .is_some_and(|created| is_after(&commit.date, created)),
            before_issue_closed: issue
                .closed_at
                .as_deref()
                .is_some_and(|closed| is_before(&commit.date, closed)),
        })
        .collect();

    let root_cause_candidates: Vec<String> = touching_commits
        .iter()
        .filter(|c| c.after_issue_created)
        .take(5)
        .map(|c| {
            format!(
                "{} · {}",
                c.sha.chars().take(7).collect::<String>(),
                c.message
            )
        })
        .collect();

    let mut later_closed: Vec<ClosedRecurrence> = Vec::new();
    for other in &req.closed_issues {
        if other.number == issue.number {
            continue;
        }
        let other_paths = matches_paths(&other.title, &other.body, &req.analyzed_files);
        let other_paths: Vec<String> = {
            let mut combined = other.likely_files.clone();
            for path in other_paths {
                if !combined.contains(&path) {
                    combined.push(path);
                }
            }
            combined
        };
        if !other_paths.iter().any(|p| path_set.contains(p.as_str())) {
            continue;
        }
        if other
            .closed_at
            .as_deref()
            .zip(issue.closed_at.as_deref())
            .is_some_and(|(a, b)| is_after(a, b))
        {
            later_closed.push(ClosedRecurrence {
                id: other.id.clone(),
                title: other.title.clone(),
                at: other.closed_at.clone().unwrap_or_default(),
                kind: "closed later".to_string(),
            });
        }
    }
    let mut still_open: Vec<ClosedRecurrence> = Vec::new();
    for open in &req.open_issues {
        if open
            .likely_files
            .iter()
            .any(|p| path_set.contains(p.as_str()))
        {
            still_open.push(ClosedRecurrence {
                id: open.id.clone(),
                title: open.title.clone(),
                at: String::new(),
                kind: "open now".to_string(),
            });
        }
    }

    let has_merged_fix = linked_prs
        .iter()
        .any(|pr| pr.merged_at.is_some() || pr.state.eq_ignore_ascii_case("merged"));
    let has_commit_after_creation = touching_commits.iter().any(|c| c.after_issue_created);
    let recurred = !later_closed.is_empty() || !still_open.is_empty();

    let (classification, reason) = if recurred {
        (
            ClosedClass::Recurred,
            format!(
                "{} later closed issue(s) and {} still-open issue(s) touch the same stored paths — the closure did not end the pattern",
                later_closed.len(),
                still_open.len()
            ),
        )
    } else if has_merged_fix {
        (
            ClosedClass::FixLinked,
            format!(
                "{} PR(s) reference this issue or touch its paths, with a recorded merge date — fix linkage is stored, CI outcome is not",
                linked_prs.len()
            ),
        )
    } else if has_commit_after_creation {
        (
            ClosedClass::CommitOnly,
            "commits touched the affected paths after the issue was created, but no PR explicitly closed it".to_string(),
        )
    } else {
        (
            ClosedClass::Unlinked,
            "no linked PR and no commit touching the affected paths in the stored history"
                .to_string(),
        )
    };

    let architecture: Vec<ClosedArchitectureEntry> = paths
        .iter()
        .map(|path| ClosedArchitectureEntry {
            path: path.clone(),
            layer: analyzed_by_path
                .get(path.as_str())
                .and_then(|f| layer_of_role(&f.role))
                .map(|l| l.to_string()),
        })
        .collect();

    let mut direct_importers: Vec<String> = Vec::new();
    let mut direct_set: HashSet<&str> = HashSet::new();
    for edge in &req.dependency_edges {
        if path_set.contains(edge.to.as_str()) && direct_set.insert(edge.from.as_str()) {
            direct_importers.push(edge.from.clone());
        }
    }
    let mut transitive_map: HashMap<&str, &str> = HashMap::new();
    for edge in &req.dependency_edges {
        if !direct_set.contains(edge.to.as_str()) {
            continue;
        }
        if path_set.contains(edge.from.as_str()) || direct_set.contains(edge.from.as_str()) {
            continue;
        }
        transitive_map
            .entry(edge.from.as_str())
            .or_insert(edge.to.as_str());
    }
    let mut transitive: Vec<crate::depth::DepthTransitive> = transitive_map
        .into_iter()
        .map(|(path, via)| crate::depth::DepthTransitive {
            path: path.to_string(),
            via: via.to_string(),
        })
        .collect();
    transitive.sort_by(|a, b| a.path.cmp(&b.path));

    let mut entrypoints: Vec<String> = Vec::new();
    let mut tests: Vec<String> = Vec::new();
    let mut services: Vec<String> = Vec::new();
    let push_unique = |list: &mut Vec<String>, value: &str| {
        if !list.iter().any(|v| v == value) {
            list.push(value.to_string());
        }
    };
    for path in &paths {
        if let Some(file) = analyzed_by_path.get(path.as_str()) {
            if file.role == "test" {
                push_unique(&mut tests, path);
            }
            for service in &file.services {
                push_unique(&mut services, service);
            }
        }
    }
    for importer in &direct_importers {
        if let Some(file) = analyzed_by_path.get(importer.as_str()) {
            if file.role == "route" || file.role == "api" {
                push_unique(&mut entrypoints, importer);
            }
            if file.role == "test" {
                push_unique(&mut tests, importer);
            }
        }
    }
    let cycles: Vec<Vec<String>> = Vec::new(); // no analysis cycles supplied in this request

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
            if !path_set.contains(file.as_str()) {
                *co_counts.entry(file.as_str()).or_insert(0) += 1;
            }
        }
    }
    let mut co_changed: Vec<ClosedCoChange> = co_counts
        .into_iter()
        .filter(|(_, count)| *count >= 2)
        .map(|(path, count)| ClosedCoChange {
            path: path.to_string(),
            count,
        })
        .collect();
    co_changed.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.path.cmp(&b.path)));
    co_changed.truncate(5);

    let mut organization = crate::depth::DepthOrganization {
        repositories: Vec::new(),
        total_importers: 0,
    };
    for other in &req.team_repositories {
        if other.full_name.is_empty() || other.full_name == req.repository {
            continue;
        }
        let hits: Vec<String> = other
            .edges
            .iter()
            .filter(|edge| {
                path_set
                    .iter()
                    .any(|p| edge.to.ends_with(p) || p.ends_with(edge.to.as_str()))
            })
            .map(|edge| edge.from.clone())
            .collect();
        if hits.is_empty() {
            continue;
        }
        organization.total_importers += hits.len();
        organization
            .repositories
            .push(crate::depth::DepthRepoReach {
                repository: other.full_name.clone(),
                importers: hits,
                services: other.service_names.iter().take(5).cloned().collect(),
            });
    }

    ClosedDossier {
        id: issue.id.clone(),
        number: issue.number,
        title: issue.title.clone(),
        classification,
        classification_reason: reason,
        failure: ClosedFailure {
            evidence,
            labels: issue.labels.clone(),
            created_at: issue.created_at.clone(),
            closed_at: issue.closed_at.clone(),
            root_cause_candidates,
        },
        paths,
        architecture,
        fix: ClosedFix {
            linked_prs,
            touching_commits,
            has_merged_fix,
            has_commit_after_creation,
        },
        recurrence: ClosedRecurrenceReport {
            total: later_closed.len() + still_open.len(),
            later_closed,
            still_open,
        },
        legacy: ClosedLegacy {
            first_seen,
            commits_touching,
            co_changed,
        },
        dependencies: ClosedDependencies {
            direct_importers,
            transitive,
            cycles,
            entrypoints,
            tests,
            services,
        },
        organization,
        outcome: ClosedOutcome {
            ci_verified: false,
            verification_note:
                "No CI outcome joined to this closure in the stored analysis — not called verified."
                    .to_string(),
            guard_lesson: if has_merged_fix && recurred {
                "Merged fix did not stop recurrence; treat this path as protected.".to_string()
            } else if recurred {
                "Recurring failure path; guard should not treat the closure as safety.".to_string()
            } else {
                "Closure has no joined CI outcome; keep it as historical evidence, not proof of safety.".to_string()
            },
        },
    }
}

/// Compute closed-issue dossiers from stored repository data.
pub fn compute_closed(req: &ClosedRequest, generated_at: &str) -> ClosedResponse {
    let mut limitations: Vec<String> = Vec::new();
    if req.analyzed_files.is_empty() {
        limitations.push(
            "no analyzed files supplied: affected paths cannot be derived from issue text"
                .to_string(),
        );
    }
    if req.history_commits.is_empty() {
        limitations.push(
            "no commit history supplied: fix linkage and legacy signals are limited".to_string(),
        );
    }
    let dossiers = req
        .closed_issues
        .iter()
        .map(|issue| compute_one(req, issue))
        .collect();
    ClosedResponse {
        repository: req.repository.clone(),
        generated_at: generated_at.to_string(),
        dossiers,
        limitations,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> ClosedRequest {
        ClosedRequest {
            repository: "example/repo".to_string(),
            analyzed_files: vec![
                AnalyzedFileInput {
                    path: "src/lib/checkout.ts".to_string(),
                    role: "lib".to_string(),
                    imports: Vec::new(),
                    services: vec!["stripe".to_string()],
                },
                AnalyzedFileInput {
                    path: "src/routes/pay.ts".to_string(),
                    role: "route".to_string(),
                    imports: Vec::new(),
                    services: Vec::new(),
                },
            ],
            dependency_edges: vec![
                DepthEdgeInput {
                    from: "src/routes/pay.ts".to_string(),
                    to: "src/lib/checkout.ts".to_string(),
                    kind: "internal".to_string(),
                },
                DepthEdgeInput {
                    from: "src/lib/retry.ts".to_string(),
                    to: "src/routes/pay.ts".to_string(),
                    kind: "internal".to_string(),
                },
            ],
            history_commits: vec![
                DepthCommitInput {
                    sha: "aaa1111".to_string(),
                    message: "initial checkout".to_string(),
                    date: "2024-01-01T00:00:00Z".to_string(),
                    files: vec!["src/lib/checkout.ts".to_string()],
                    url: None,
                },
                DepthCommitInput {
                    sha: "bbb2222".to_string(),
                    message: "fix crash in checkout".to_string(),
                    date: "2025-06-01T00:00:00Z".to_string(),
                    files: vec![
                        "src/lib/checkout.ts".to_string(),
                        "src/lib/retry.ts".to_string(),
                    ],
                    url: None,
                },
                DepthCommitInput {
                    sha: "ccc3333".to_string(),
                    message: "tune checkout retry".to_string(),
                    date: "2025-07-01T00:00:00Z".to_string(),
                    files: vec![
                        "src/lib/checkout.ts".to_string(),
                        "src/lib/retry.ts".to_string(),
                    ],
                    url: None,
                },
            ],
            history_prs: vec![DepthPrInput {
                number: 12,
                title: "Fix checkout crash".to_string(),
                state: "closed".to_string(),
                merged_at: Some("2025-06-02T00:00:00Z".to_string()),
                files: vec!["src/lib/checkout.ts".to_string()],
                closes: vec![42],
            }],
            closed_issues: vec![
                ClosedIssueInput {
                    id: "42".to_string(),
                    number: 42,
                    title: "checkout crashes on empty cart".to_string(),
                    body: "stack in checkout".to_string(),
                    labels: vec!["bug".to_string()],
                    created_at: Some("2025-05-01T00:00:00Z".to_string()),
                    closed_at: Some("2025-06-02T00:00:00Z".to_string()),
                    likely_files: Vec::new(),
                },
                ClosedIssueInput {
                    id: "77".to_string(),
                    number: 77,
                    title: "checkout crashes again".to_string(),
                    body: "same checkout path".to_string(),
                    labels: Vec::new(),
                    created_at: Some("2026-01-01T00:00:00Z".to_string()),
                    closed_at: Some("2026-01-05T00:00:00Z".to_string()),
                    likely_files: Vec::new(),
                },
            ],
            open_issues: Vec::new(),
            team_repositories: Vec::new(),
        }
    }

    #[test]
    fn detects_fix_linkage_legacy_and_recurrence() {
        let resp = compute_closed(&fixture(), "2026-12-12T00:00:00Z");
        let first = &resp.dossiers[0];
        assert_eq!(first.classification, ClosedClass::Recurred);
        assert_eq!(first.paths, vec!["src/lib/checkout.ts"]);
        assert!(first.fix.has_merged_fix);
        assert!(first.fix.linked_prs[0].explicitly_closes);
        assert_eq!(first.legacy.commits_touching, 3);
        assert_eq!(
            first.legacy.co_changed,
            vec![ClosedCoChange {
                path: "src/lib/retry.ts".to_string(),
                count: 2
            }]
        );
        assert_eq!(first.recurrence.later_closed.len(), 1);
        assert_eq!(first.dependencies.transitive[0].path, "src/lib/retry.ts");
        assert_eq!(first.dependencies.entrypoints, vec!["src/routes/pay.ts"]);
        assert!(!first.outcome.ci_verified);
    }

    #[test]
    fn unlinked_issue_is_not_claimed_as_fixed() {
        let mut req = fixture();
        req.history_prs.clear();
        req.history_commits.clear();
        req.closed_issues = vec![ClosedIssueInput {
            id: "9".to_string(),
            number: 9,
            title: "checkout oddity".to_string(),
            body: "checkout".to_string(),
            labels: Vec::new(),
            created_at: None,
            closed_at: None,
            likely_files: Vec::new(),
        }];
        let resp = compute_closed(&req, "t");
        let d = &resp.dossiers[0];
        assert_eq!(d.classification, ClosedClass::Unlinked);
        assert!(d.failure.root_cause_candidates.is_empty());
        assert!(!d.outcome.ci_verified);
    }
}
