//! Native-only sandbox execution (feature `sandbox`).
//!
//! Candidate patches are evaluated in an isolated `git worktree` so the
//! main working tree is never touched. Each gate command runs there via
//! `tokio::process::Command`; the worktree is always removed afterwards.
//! This module cannot exist in the wasm worker build — Cloudflare Workers
//! have no filesystem, git, or processes. There, proofs arrive as data.

use napier_core::VerificationProof;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, thiserror::Error)]
pub enum SandboxError {
    #[error("git worktree add failed: {0}")]
    WorktreeAdd(String),
    #[error("gate command `{program}` could not be started: {detail}")]
    Spawn { program: String, detail: String },
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

pub type SandboxResult<T> = Result<T, SandboxError>;

#[derive(Debug, Clone)]
pub struct GateCommand {
    /// One of `typecheck`, `build`, `tests`, `blast`, `drift`.
    pub label: String,
    pub program: String,
    pub args: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct GateResult {
    pub label: String,
    pub passed: bool,
    /// Tail of stdout+stderr, capped — evidence, not a dump.
    pub output_tail: String,
}

fn tail(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let skip = text.chars().count() - max_chars;
    text.chars().skip(skip).collect()
}

fn unique_worktree_path(parent: &Path) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    parent.join(format!("napier-gate-{}-{nanos}", std::process::id()))
}

/// Map gate results to the four-gate proof. A gate with no result does not
/// pass — missing evidence is never treated as success.
pub fn proof_from_results(results: &[GateResult]) -> VerificationProof {
    let passed = |labels: &[&str]| -> bool {
        let mut found = false;
        for result in results {
            if labels.contains(&result.label.as_str()) {
                found = true;
                if !result.passed {
                    return false;
                }
            }
        }
        found
    };
    VerificationProof {
        typecheck_or_build_passed: passed(&["typecheck", "build"]),
        tests_passed: passed(&["tests", "test"]),
        downstream_blast_clear: passed(&["blast", "downstream-blast"]),
        zero_new_drift: passed(&["drift", "zero-new-drift"]),
    }
}

/// Directories on PATH, for shim resolution.
pub fn path_dirs_from_env() -> Vec<PathBuf> {
    std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect())
        .unwrap_or_default()
}

/// Windows only: does bare `program` resolve to a `.cmd`/`.bat` shim on
/// PATH? CreateProcess cannot launch batch shims directly ("program not
/// found"), yet npm-installed tools (npm, npx, and the agent CLIs) are
/// exactly those shims on Windows. Always false on other platforms.
pub fn program_needs_cmd_shim(program: &str, path_dirs: &[PathBuf]) -> bool {
    if !cfg!(windows) {
        return false;
    }
    if program.is_empty()
        || program.contains('/')
        || program.contains('\\')
        || program.contains('.')
    {
        return false;
    }
    path_dirs.iter().any(|dir| {
        dir.join(format!("{program}.cmd")).exists() || dir.join(format!("{program}.bat")).exists()
    })
}

/// Spawn command for `program`, transparently wrapping Windows batch
/// shims through `cmd /C` so npm/agent-CLI gates work natively on
/// Windows (local-PC hosting), not only in the Linux container.
pub fn tokio_command(program: &str) -> tokio::process::Command {
    if program_needs_cmd_shim(program, &path_dirs_from_env()) {
        let mut command = tokio::process::Command::new("cmd");
        command.arg("/C").arg(program);
        command
    } else {
        tokio::process::Command::new(program)
    }
}

/// Run every gate command inside a fresh detached git worktree of `repo`.
/// The worktree is removed on every exit path.
pub async fn run_gates_in_worktree(
    repo: &Path,
    worktree_parent: &Path,
    commands: &[GateCommand],
) -> SandboxResult<Vec<GateResult>> {
    tokio::fs::create_dir_all(worktree_parent).await?;
    let worktree = unique_worktree_path(worktree_parent);

    let add = tokio::process::Command::new("git")
        .current_dir(repo)
        .args(["worktree", "add", "--detach"])
        .arg(&worktree)
        .arg("HEAD")
        .output()
        .await
        .map_err(|e| SandboxError::Spawn {
            program: "git".to_string(),
            detail: e.to_string(),
        })?;
    if !add.status.success() {
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&add.stdout),
            String::from_utf8_lossy(&add.stderr)
        );
        return Err(SandboxError::WorktreeAdd(tail(&text, 2000)));
    }

    let mut results = Vec::new();
    for command in commands {
        // A hung gate must fail closed, never hang the caller forever.
        let output = tokio::time::timeout(
            std::time::Duration::from_secs(600),
            tokio_command(&command.program)
                .current_dir(&worktree)
                .args(&command.args)
                .output(),
        )
        .await;
        let output = match output {
            Ok(result) => result,
            Err(_) => {
                results.push(GateResult {
                    label: command.label.clone(),
                    passed: false,
                    output_tail: format!("{} timed out after 600s", command.program),
                });
                continue;
            }
        };
        match output {
            Ok(out) => {
                let combined = format!(
                    "{}{}",
                    String::from_utf8_lossy(&out.stdout),
                    String::from_utf8_lossy(&out.stderr)
                );
                results.push(GateResult {
                    label: command.label.clone(),
                    passed: out.status.success(),
                    output_tail: tail(&combined, 2000),
                });
            }
            Err(e) => results.push(GateResult {
                label: command.label.clone(),
                passed: false,
                output_tail: format!("could not start {}: {e}", command.program),
            }),
        }
    }

    // Always clean up, even when gates failed.
    let _ = tokio::process::Command::new("git")
        .current_dir(repo)
        .args(["worktree", "remove", "--force"])
        .arg(&worktree)
        .output()
        .await;
    if worktree.exists() {
        let _ = tokio::fs::remove_dir_all(&worktree).await;
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result(label: &str, passed: bool) -> GateResult {
        GateResult {
            label: label.to_string(),
            passed,
            output_tail: String::new(),
        }
    }

    #[test]
    fn proof_requires_a_result_for_every_gate() {
        let partial = vec![result("typecheck", true), result("tests", true)];
        let proof = proof_from_results(&partial);
        assert!(proof.typecheck_or_build_passed);
        assert!(proof.tests_passed);
        assert!(!proof.downstream_blast_clear);
        assert!(!proof.zero_new_drift);

        let full = vec![
            result("build", true),
            result("tests", true),
            result("blast", true),
            result("drift", true),
        ];
        assert!(proof_from_results(&full).all_passed());

        let failing = vec![
            result("typecheck", true),
            result("tests", false),
            result("blast", true),
            result("drift", true),
        ];
        assert!(!proof_from_results(&failing).all_passed());
    }

    fn run_git(repo: &Path, args: &[&str]) {
        let status = std::process::Command::new("git")
            .current_dir(repo)
            .args(args)
            .output()
            .expect("git must be available for the sandbox test");
        assert!(
            status.status.success(),
            "git {args:?} failed: {}",
            String::from_utf8_lossy(&status.stderr)
        );
    }

    #[tokio::test]
    async fn sandbox_runs_gates_in_isolated_worktree_and_cleans_up() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let root = std::env::temp_dir().join(format!(
            "napier-sandbox-test-{}-{nanos}",
            std::process::id()
        ));
        let repo = root.join("repo");
        let parent = root.join("worktrees");
        std::fs::create_dir_all(&repo).expect("create repo dir");
        run_git(&repo, &["init", "--quiet"]);
        run_git(&repo, &["config", "user.email", "test@napier.local"]);
        run_git(&repo, &["config", "user.name", "Napier Test"]);
        std::fs::write(repo.join("hello.txt"), "hello\n").expect("write file");
        run_git(&repo, &["add", "."]);
        run_git(&repo, &["commit", "--quiet", "-m", "initial"]);

        let (program, args): (&str, Vec<String>) = if cfg!(windows) {
            ("cmd", vec!["/C".into(), "exit 0".into()])
        } else {
            ("true", Vec::new())
        };
        let commands = ["typecheck", "tests", "blast", "drift"]
            .iter()
            .map(|label| GateCommand {
                label: (*label).to_string(),
                program: program.to_string(),
                args: args.clone(),
            })
            .collect::<Vec<_>>();

        let results = run_gates_in_worktree(&repo, &parent, &commands)
            .await
            .expect("sandbox run");
        assert_eq!(results.len(), 4);
        assert!(results.iter().all(|r| r.passed), "results: {results:?}");
        assert!(proof_from_results(&results).all_passed());

        let leftovers: usize = std::fs::read_dir(&parent)
            .map(|entries| entries.filter_map(|e| e.ok()).count())
            .unwrap_or(0);
        assert_eq!(leftovers, 0, "worktree must be removed after the run");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn windows_cmd_shim_detection() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("napier-shim-test-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("create shim dir");
        std::fs::write(dir.join("npm.cmd"), "@echo off\r\n").expect("write npm.cmd");
        std::fs::write(dir.join("otherthing.bat"), "@echo off\r\n").expect("write otherthing.bat");
        let dirs = vec![dir.clone()];

        #[cfg(windows)]
        {
            assert!(
                program_needs_cmd_shim("npm", &dirs),
                "npm.cmd shim must wrap"
            );
            assert!(
                program_needs_cmd_shim("otherthing", &dirs),
                ".bat shim must wrap"
            );
            assert!(!program_needs_cmd_shim("cargo", &dirs), "no shim, no wrap");
            assert!(
                !program_needs_cmd_shim("npm.cmd", &dirs),
                "explicit .cmd runs directly"
            );
            assert!(
                !program_needs_cmd_shim("npm.exe", &dirs),
                ".exe runs directly"
            );
            assert!(
                !program_needs_cmd_shim("a/npm", &dirs),
                "paths are never shim-wrapped"
            );
            assert!(!program_needs_cmd_shim("", &dirs));
        }
        #[cfg(not(windows))]
        {
            assert!(
                !program_needs_cmd_shim("npm", &dirs),
                "never wraps off Windows"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
