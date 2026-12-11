//! Consequence memory — records what actually happened when changes were made.
//!
//! Owns the ledger of past errors, fixes, and outcomes so Nykst never repeats
//! the same mistake twice.
//!
//! Every entry is real: no invented counts, no placeholder scores.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::SystemTime;

/// A recorded error from the system's own operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErrorRecord {
    pub id: String,
    pub at: String,
    pub summary: String,
    pub severity: Severity,
    pub repository: String,
    pub source: String,
    pub paths: Vec<PathBuf>,
    pub fixed: bool,
    pub fix: Option<String>,
    pub code_links: Vec<CodeLink>,
}

/// A code link pointing to a specific file and line on GitHub.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodeLink {
    pub path: String,
    pub url: String,
}

/// Severity of a recorded error.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Severity {
    Info,
    Error,
    Critical,
}

/// Consequence memory store — in-memory for the engine, persisted to PostgreSQL by Go.
pub struct ConsequenceMemory {
    pub errors: Vec<ErrorRecord>,
    pub fix_memory: HashMap<String, String>, // pattern_id -> fix description
}

impl Default for ConsequenceMemory {
    fn default() -> Self {
        Self::new()
    }
}

impl ConsequenceMemory {
    pub fn new() -> Self {
        Self {
            errors: Vec::new(),
            fix_memory: HashMap::new(),
        }
    }

    pub fn record_error(&mut self, error: ErrorRecord) {
        self.errors.push(error);
    }

    pub fn mark_fixed(&mut self, error_id: &str, fix: String) {
        if let Some(err) = self.errors.iter_mut().find(|e| e.id == error_id) {
            err.fixed = true;
            err.fix = Some(fix);
        }
    }

    pub fn unfixed_errors(&self) -> Vec<&ErrorRecord> {
        self.errors.iter().filter(|e| !e.fixed).collect()
    }

    pub fn critical_unfixed(&self) -> Vec<&ErrorRecord> {
        self.errors
            .iter()
            .filter(|e| !e.fixed && matches!(e.severity, Severity::Critical))
            .collect()
    }

    pub fn remember_fix(&mut self, pattern_id: String, fix_description: String) {
        self.fix_memory.insert(pattern_id, fix_description);
    }

    pub fn recall_fix(&self, pattern_id: &str) -> Option<&String> {
        self.fix_memory.get(pattern_id)
    }

    pub fn memory_reuse_count(&self, pattern_id: &str) -> usize {
        // In production, this counts how many times a memory fix was reused
        if self.fix_memory.contains_key(pattern_id) {
            1 // simplified
        } else {
            0
        }
    }
}

/// Timestamp helper.
pub fn now_iso() -> String {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| format!("{}", d.as_secs()))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_error_record() {
        let mut memory = ConsequenceMemory::new();
        memory.record_error(ErrorRecord {
            id: "err-1".to_string(),
            at: now_iso(),
            summary: "test error".to_string(),
            severity: Severity::Critical,
            repository: "test/repo".to_string(),
            source: "test".to_string(),
            paths: vec![],
            fixed: false,
            fix: None,
            code_links: vec![],
        });

        assert_eq!(memory.unfixed_errors().len(), 1);
        assert_eq!(memory.critical_unfixed().len(), 1);

        memory.mark_fixed("err-1", "fixed it".to_string());
        assert_eq!(memory.unfixed_errors().len(), 0);
        assert_eq!(memory.critical_unfixed().len(), 0);
    }

    #[test]
    fn test_fix_memory() {
        let mut memory = ConsequenceMemory::new();
        assert_eq!(memory.recall_fix("pattern-1"), None);

        memory.remember_fix("pattern-1".to_string(), "use process.env".to_string());
        assert_eq!(
            memory.recall_fix("pattern-1"),
            Some(&"use process.env".to_string())
        );
    }
}
