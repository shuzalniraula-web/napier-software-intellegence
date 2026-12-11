//! Resolution orchestrator.
//!
//! Takes issues from `OPEN`, `BLAST_RISK` and `SILENT_DRIFT` and routes each
//! to `READY` or `BLOCKED`:
//!
//! 1. **Ambiguity gate** — schema migrations and explicitly flagged contract
//!    conflicts / missing secrets are blocked immediately with structured
//!    human options. They can never auto-apply.
//! 2. **4-gate verification** — a patch is `READY` only with a non-empty
//!    verified diff *and* a proof passing all four gates (typecheck/build,
//!    tests, downstream blast re-check, zero-new-drift re-check).
//! 3. Everything else is `BLOCKED` with the exact missing gates named.
//!
//! `Ready` is therefore a claim with evidence attached, never a guess. On
//! native builds the `sandbox` feature runs the four gates for real in an
//! isolated git worktree; in the wasm worker proofs arrive as data.

#[cfg(feature = "sandbox")]
pub mod sandbox;

use napier_core::{
    BlockerDecision, BlockerOption, CandidatePatch, ChangeType, IntelligenceIssue,
    ResolutionOutcome, ResolutionState, VerificationProof,
};
use std::collections::HashMap;

fn downstream_impact(issue: &IntelligenceIssue) -> usize {
    issue
        .blast
        .as_ref()
        .map(|report| report.total_impacted_files)
        .unwrap_or(0)
}

fn contract_options(blocker_kind: &str, downstream: usize) -> Vec<BlockerOption> {
    let mut options = vec![
        BlockerOption {
            id: "dual-surface".to_string(),
            label:
                "Ship both contracts behind a flag, migrate callers, then remove the old surface"
                    .to_string(),
            impact_summary: format!(
                "{downstream} downstream file(s) keep working during the transition"
            ),
        },
        BlockerOption {
            id: "breaking-change".to_string(),
            label:
                "Accept the breaking change and update every dependent in one coordinated change"
                    .to_string(),
            impact_summary: format!(
                "{downstream} downstream file(s) must land together; nothing ships partially"
            ),
        },
    ];
    if blocker_kind.contains("secret") {
        options.push(BlockerOption {
            id: "provide-secret".to_string(),
            label: "Provide the missing secret/configuration, then re-run verification".to_string(),
            impact_summary: "Unblocks verification; the patch itself is unchanged".to_string(),
        });
    }
    options
}

fn migration_options(downstream: usize) -> Vec<BlockerOption> {
    vec![
        BlockerOption {
            id: "expand-contract".to_string(),
            label:
                "Expand/contract: add the new shape, dual-write, backfill, then drop the old shape"
                    .to_string(),
            impact_summary: format!(
                "{downstream} downstream file(s) migrate in stages; no destructive step first"
            ),
        },
        BlockerOption {
            id: "coordinated-migration".to_string(),
            label: "Run the destructive migration with all dependents in one release window"
                .to_string(),
            impact_summary: format!(
                "Requires a maintenance window; {downstream} file(s) change together"
            ),
        },
    ]
}

fn verification_options(downstream: usize) -> Vec<BlockerOption> {
    vec![
        BlockerOption {
            id: "run-verification".to_string(),
            label: "Run the 4-gate verification (typecheck/build, tests, blast re-check, drift re-check)".to_string(),
            impact_summary: format!("Needs a candidate patch; if all gates pass the issue becomes Ready ({downstream} downstream file(s) re-checked)"),
        },
        BlockerOption {
            id: "architectural-review".to_string(),
            label: "Human architectural decision before any patch is attempted".to_string(),
            impact_summary: format!("A person picks the contract direction for {downstream} downstream file(s)"),
        },
    ]
}

fn blocked(
    blocker_type: &str,
    summary: String,
    options: Vec<BlockerOption>,
    downstream: usize,
) -> ResolutionOutcome {
    ResolutionOutcome {
        state: ResolutionState::Blocked,
        verified_patch_diff: None,
        verification_proof: None,
        blocker: Some(BlockerDecision {
            blocker_type: blocker_type.to_string(),
            summary,
            options,
            downstream_impacted_files: downstream,
        }),
    }
}

/// Route one issue. `candidate` is the caller-supplied patch + proof, if any.
pub fn route(issue: &IntelligenceIssue, candidate: Option<&CandidatePatch>) -> ResolutionOutcome {
    let downstream = downstream_impact(issue);

    // Gate 0 — ambiguity. Destructive schema migrations never auto-apply.
    let is_schema_migration = issue
        .blast
        .as_ref()
        .is_some_and(|report| report.change_type == ChangeType::SchemaMigration);
    if is_schema_migration {
        return blocked(
            "schema_migration",
            format!(
                "{} is a schema migration; a destructive migration needs a human decision before any patch can be verified",
                issue.title
            ),
            migration_options(downstream),
            downstream,
        );
    }
    if let Some(kind) = candidate.and_then(|c| c.blocker_kind.as_deref()) {
        if !kind.is_empty() {
            return blocked(
                kind,
                format!(
                    "{} was flagged ambiguous ({kind}) before any fix was attempted",
                    issue.title
                ),
                contract_options(kind, downstream),
                downstream,
            );
        }
    }

    // Gates 1–4 — Ready only with a real diff and a complete proof.
    if let Some(candidate) = candidate {
        let diff = candidate
            .verified_patch_diff
            .as_deref()
            .map(str::trim)
            .unwrap_or("");
        let proof = candidate.verification_proof;
        if !diff.is_empty() {
            if let Some(proof) = proof {
                if proof.all_passed() {
                    return ResolutionOutcome {
                        state: ResolutionState::Ready,
                        verified_patch_diff: Some(diff.to_string()),
                        verification_proof: Some(proof),
                        blocker: None,
                    };
                }
                let missing = proof.missing_gates().join(", ");
                let mut outcome = blocked(
                    "verification_incomplete",
                    format!(
                        "{} has a candidate patch but verification is incomplete: missing gate(s) {missing}",
                        issue.title
                    ),
                    verification_options(downstream),
                    downstream,
                );
                outcome.verification_proof = Some(proof);
                return outcome;
            }
        }
    }

    // No usable candidate: blocked, with exactly what is missing named.
    let missing = match candidate.and_then(|c| c.verification_proof) {
        Some(proof) => proof.missing_gates().join(", "),
        None => VerificationProof::ALL_GATE_NAMES.join(", "),
    };
    let has_diff = candidate
        .and_then(|c| c.verified_patch_diff.as_deref())
        .is_some_and(|d| !d.trim().is_empty());
    let summary = if has_diff {
        format!(
            "{} has a candidate patch but no verification proof; missing gate(s): {}",
            issue.title, missing
        )
    } else {
        format!(
            "{} has no verified candidate patch; missing: patch diff and gate(s) {}",
            issue.title, missing
        )
    };
    blocked(
        "verification_incomplete",
        summary,
        verification_options(downstream),
        downstream,
    )
}

/// Route a set of issues in place, attaching each resolution outcome.
/// Returns `(ready_count, blocked_count)`.
pub fn route_all(
    issues: &mut [IntelligenceIssue],
    candidates: &[CandidatePatch],
) -> (usize, usize) {
    let by_issue: HashMap<&str, &CandidatePatch> = candidates
        .iter()
        .map(|c| (c.issue_id.as_str(), c))
        .collect();
    let mut ready = 0usize;
    let mut blocked_count = 0usize;
    for issue in issues.iter_mut() {
        let candidate = by_issue.get(issue.id.as_str()).copied();
        let outcome = route(issue, candidate);
        match outcome.state {
            ResolutionState::Ready => ready += 1,
            _ => blocked_count += 1,
        }
        issue.resolution = Some(outcome);
    }
    (ready, blocked_count)
}

#[cfg(test)]
mod tests {
    use super::*;
    use napier_core::{BlastRadiusReport, ChangeType, DriftType, IssueCategory, SilentDriftReport};

    fn open_issue(id: &str) -> IntelligenceIssue {
        IntelligenceIssue {
            id: id.to_string(),
            title: format!("Issue {id}"),
            category: IssueCategory::Open,
            file: Some("src/a.ts".into()),
            symbol: None,
            severity: "High".into(),
            evidence: "recorded".into(),
            blast: None,
            drift: None,
            resolution: None,
        }
    }

    fn full_proof() -> VerificationProof {
        VerificationProof {
            typecheck_or_build_passed: true,
            tests_passed: true,
            downstream_blast_clear: true,
            zero_new_drift: true,
        }
    }

    #[test]
    fn clean_fix_with_all_four_gates_becomes_ready() {
        let issue = open_issue("open-1");
        let candidate = CandidatePatch {
            issue_id: "open-1".into(),
            verified_patch_diff: Some("-old\n+new".into()),
            verification_proof: Some(full_proof()),
            blocker_kind: None,
        };
        let outcome = route(&issue, Some(&candidate));
        assert_eq!(outcome.state, ResolutionState::Ready);
        assert!(outcome.verified_patch_diff.is_some());
        assert!(outcome.blocker.is_none());
    }

    #[test]
    fn patch_without_full_proof_stays_blocked() {
        let issue = open_issue("open-1");
        let mut proof = full_proof();
        proof.tests_passed = false;
        let candidate = CandidatePatch {
            issue_id: "open-1".into(),
            verified_patch_diff: Some("-old\n+new".into()),
            verification_proof: Some(proof),
            blocker_kind: None,
        };
        let outcome = route(&issue, Some(&candidate));
        assert_eq!(outcome.state, ResolutionState::Blocked);
        let blocker = outcome.blocker.expect("blocker");
        assert_eq!(blocker.blocker_type, "verification_incomplete");
        assert!(
            blocker.summary.contains("tests"),
            "summary: {}",
            blocker.summary
        );
    }

    #[test]
    fn no_candidate_is_blocked_never_ready() {
        let issue = open_issue("open-9");
        let outcome = route(&issue, None);
        assert_eq!(outcome.state, ResolutionState::Blocked);
        assert!(outcome.verified_patch_diff.is_none());
    }

    #[test]
    fn conflicting_contract_routes_to_blocked_with_options() {
        let issue = open_issue("open-2");
        let candidate = CandidatePatch {
            issue_id: "open-2".into(),
            verified_patch_diff: Some("-old\n+new".into()),
            verification_proof: Some(full_proof()),
            blocker_kind: Some("conflicting_contract".into()),
        };
        let outcome = route(&issue, Some(&candidate));
        assert_eq!(outcome.state, ResolutionState::Blocked);
        let blocker = outcome.blocker.unwrap();
        assert_eq!(blocker.blocker_type, "conflicting_contract");
        assert_eq!(blocker.options.len(), 2);
    }

    #[test]
    fn schema_migration_is_blocked_even_with_proof() {
        let mut issue = open_issue("blast-1");
        issue.category = IssueCategory::BlastRisk;
        issue.blast = Some(BlastRadiusReport {
            origin_commit: None,
            origin_file: "src/schema.ts".into(),
            origin_symbol: "users".into(),
            change_type: ChangeType::SchemaMigration,
            affected_nodes: Vec::new(),
            total_impacted_files: 7,
        });
        let candidate = CandidatePatch {
            issue_id: "blast-1".into(),
            verified_patch_diff: Some("-old\n+new".into()),
            verification_proof: Some(full_proof()),
            blocker_kind: None,
        };
        let outcome = route(&issue, Some(&candidate));
        assert_eq!(outcome.state, ResolutionState::Blocked);
        let blocker = outcome.blocker.unwrap();
        assert_eq!(blocker.blocker_type, "schema_migration");
        assert_eq!(blocker.downstream_impacted_files, 7);
    }

    #[test]
    fn drift_issues_route_through_the_same_gates() {
        let mut issue = open_issue("drift-1");
        issue.category = IssueCategory::SilentDrift;
        issue.drift = Some(SilentDriftReport {
            drift_type: DriftType::CircularDep,
            file: "src/a.ts".into(),
            baseline_value: Some(0.0),
            current_value: 2.0,
            violated_rule_id: "no-new-cycles".into(),
            bisect_first_bad_commit: None,
            detail: "cycle".into(),
        });
        let candidate = CandidatePatch {
            issue_id: "drift-1".into(),
            verified_patch_diff: Some("diff".into()),
            verification_proof: Some(full_proof()),
            blocker_kind: None,
        };
        let outcome = route(&issue, Some(&candidate));
        assert_eq!(outcome.state, ResolutionState::Ready);
    }

    #[test]
    fn route_all_counts_ready_and_blocked() {
        let mut issues = vec![open_issue("open-1"), open_issue("open-2")];
        let candidates = vec![CandidatePatch {
            issue_id: "open-1".into(),
            verified_patch_diff: Some("diff".into()),
            verification_proof: Some(full_proof()),
            blocker_kind: None,
        }];
        let (ready, blocked) = route_all(&mut issues, &candidates);
        assert_eq!((ready, blocked), (1, 1));
        assert_eq!(
            issues[0].resolution.as_ref().unwrap().state,
            ResolutionState::Ready
        );
    }
}
