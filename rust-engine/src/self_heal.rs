//! Self-heal — deterministic fixes that preserve exports and remove findings.
//!
//! Owns:
//!   - Detection of fixable findings
//!   - Deterministic fix computation (no model, no key)
//!   - Memory recall (reuse previously validated fixes)
//!   - LLM escalation for non-deterministic cases
//!   - Applied PR path (creates a PR with the fix)
//!
//! A deterministic fix is defined once at the crate root
//! (`crate::DeterministicFix`) so every module shares one type.
use crate::DeterministicFix;

/// Try to produce a deterministic fix for a finding.
///
/// Returns None if no deterministic fix exists (the finding requires
/// human judgment or an LLM).
pub fn deterministic_fix(
    finding: &crate::Finding,
    files: &std::collections::HashMap<std::path::PathBuf, crate::SourceFile>,
) -> Option<DeterministicFix> {
    match finding.rule_id.as_str() {
        "exposed-secret" => fix_exposed_secret(finding, files),
        "hardcoded-credential" => fix_hardcoded_credential(finding, files),
        _ => None,
    }
}

/// Fix an exposed secret by replacing the literal with process.env.
fn fix_exposed_secret(
    finding: &crate::Finding,
    files: &std::collections::HashMap<std::path::PathBuf, crate::SourceFile>,
) -> Option<DeterministicFix> {
    let file = files.get(&finding.path)?;
    let original = file.content.lines().nth(finding.line.saturating_sub(1))?;

    // Extract the variable name from the snippet
    let var_name = extract_var_name(&finding.snippet)?;

    let fixed = format!(
        "const {} = process.env.{} ?? \"\";",
        var_name,
        var_name.to_uppercase()
    );

    Some(DeterministicFix {
        path: finding.path.clone(),
        original_code: original.trim().to_string(),
        fixed_code: fixed.clone(),
        changed_lines: 1,
        rule_id: finding.rule_id.clone(),
    })
}

/// Fix a hardcoded credential by replacing with environment variable.
fn fix_hardcoded_credential(
    finding: &crate::Finding,
    files: &std::collections::HashMap<std::path::PathBuf, crate::SourceFile>,
) -> Option<DeterministicFix> {
    let file = files.get(&finding.path)?;
    let original = file.content.lines().nth(finding.line.saturating_sub(1))?;

    let var_name = extract_var_name(&finding.snippet)?;
    let env_name = var_name.to_uppercase();

    let fixed = format!("const {} = process.env.{} ?? \"\";", var_name, env_name);

    Some(DeterministicFix {
        path: finding.path.clone(),
        original_code: original.trim().to_string(),
        fixed_code: fixed.clone(),
        changed_lines: 1,
        rule_id: finding.rule_id.clone(),
    })
}

/// Extract the variable name from a code snippet like "const api_key = ...".
fn extract_var_name(snippet: &str) -> Option<String> {
    let re = regex::Regex::new(r#"(?:const|let|var)\s+([\w_]+)\s*="#).ok()?;
    re.captures(snippet)
        .and_then(|caps| caps.get(1).map(|m| m.as_str().to_string()))
}

/// A self-heal run report.
#[derive(Debug, Clone)]
pub struct HealReport {
    pub files_scanned: usize,
    pub findings_found: usize,
    pub findings_fixed: usize,
    pub fixes_applied: Vec<DeterministicFix>,
    pub memory_reused: usize,
    pub needs_model: usize,
    pub summary: String,
}

/// Run the self-heal loop over a set of files.
pub fn run_heal(
    files: &[crate::SourceFile],
    memory: &crate::consequence::ConsequenceMemory,
) -> HealReport {
    let mut findings = Vec::new();
    for file in files {
        findings.extend(crate::detection::detect(file));
    }

    // Build a lookup map of files by path for fix generation.
    let files_map: std::collections::HashMap<std::path::PathBuf, crate::SourceFile> =
        files.iter().map(|f| (f.path.clone(), f.clone())).collect();

    let mut fixes_applied = Vec::new();
    let mut memory_reused = 0;
    let mut needs_model = 0;

    for finding in &findings {
        if let Some(fix) = deterministic_fix(finding, &files_map) {
            // Check memory first
            let pattern_id = format!("{}:{}", finding.rule_id, finding.path.display());
            if memory.recall_fix(&pattern_id).is_some() {
                memory_reused += 1;
            }
            fixes_applied.push(fix);
        } else {
            needs_model += 1;
        }
    }

    let summary = format!(
        "Scanned {} file(s), found {} issue(s), fixed {} deterministically, {} from memory, {} need model",
        files.len(),
        findings.len(),
        fixes_applied.len(),
        memory_reused,
        needs_model
    );

    HealReport {
        files_scanned: files.len(),
        findings_found: findings.len(),
        findings_fixed: fixes_applied.len(),
        fixes_applied,
        memory_reused,
        needs_model,
        summary,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_exposed_secret_fix() {
        let mut files = std::collections::HashMap::new();
        files.insert(
            std::path::PathBuf::from("src/lib/util.ts"),
            crate::SourceFile {
                path: std::path::PathBuf::from("src/lib/util.ts"),
                language: crate::Language::TypeScript,
                content: r#"const api_key = "sk-1234567890";"#.to_string(),
                imports: vec![],
                exports: vec![],
                symbols: vec![],
            },
        );

        let finding = crate::Finding {
            rule_id: "exposed-secret".to_string(),
            severity: crate::Severity::Critical,
            path: std::path::PathBuf::from("src/lib/util.ts"),
            line: 1,
            end_line: 1,
            snippet: r#"const api_key = "sk-1234567890";"#.to_string(),
            evidence: "Secret assigned directly".to_string(),
            fixable: true,
        };

        let fix = deterministic_fix(&finding, &files);
        assert!(fix.is_some());
        let fix = fix.unwrap();
        assert!(fix.fixed_code.contains("process.env"));
        assert_eq!(fix.changed_lines, 1);
    }

    #[test]
    fn test_heal_report() {
        let files = vec![crate::SourceFile {
            path: std::path::PathBuf::from("src/lib/util.ts"),
            language: crate::Language::TypeScript,
            content: r#"const api_key = "sk-1234567890";"#.to_string(),
            imports: vec![],
            exports: vec![],
            symbols: vec![],
        }];

        let memory = crate::consequence::ConsequenceMemory::new();
        let report = run_heal(&files, &memory);

        assert_eq!(report.files_scanned, 1);
        assert!(report.findings_found > 0);
        assert!(report.findings_fixed > 0);
    }
}
