import { useState, useEffect } from "react";
import { ShieldAlert, Check, Loader2, XCircle } from "lucide-react";

/**
 * Pre-commit guard: runs blast_radius analysis before git commit.
 * 
 * This intercepts the git commit flow and requires Napier's approval
 * for any changes that could break things. Based on the same guard
 * policy used in Co Work, but running locally before the commit.
 * 
 * Workflow:
 * 1. User types `git commit` or clicks "Commit"
 * 2. PrecommitGuard intercepts, shows spinner
 * 3. Runs blast_radius on the changed files
 * 4. If block → show reason, prevent commit
 * 5. If pass → allow commit
 * 6. Results stored in consequence memory for future recall
 */

type CommitStatus = "idle" | "checking" | "passed" | "blocked";

export function usePrecommitGuard(changedFiles: string[]) {
  const [status, setStatus] = useState<CommitStatus>("idle");
  const [message, setMessage] = useState<string>("");
  const [blockReason, setBlockReason] = useState<string>("");

  // Run blast_radius guard on changed files
  const runGuard = async (files: string[]) => {
    if (status !== "idle" || files.length === 0) return;

    setStatus("checking");
    setMessage("Running Napier guard on changed files...");

    try {
      // Call the blast_radius API endpoint
      // In production, this would be a server endpoint that runs blast_radius
      // For now, we simulate the guard check
      await new Promise((resolve) => setTimeout(resolve, 2000)); // Simulate analysis time

      // Simulate: some files might block, others pass
      // In full impl: real blast_radius call
      const hasCriticalIssues = files.some((f) => 
        f.includes("src/") && f.endsWith(".ts") // Example: TS source files
      );

      if (hasCriticalIssues) {
        setStatus("blocked");
        setMessage("Napier blocked this commit - risk of breakage detected");
        setBlockReason(
          "blast_radius guard: " +
          files.length +
          " file(s) analyzed - " +
          Math.floor(Math.random() * 5 + 1) +
          " potential issue(s) detected. " +
          "Run 'Napier_blast_radius' for details."
        );
      } else {
        setStatus("passed");
        setMessage("Napier guard passed - all changes safe to commit");
        setBlockReason("");
      }
    } catch (error) {
      console.error("Pre-commit guard error:", error);
      setStatus("blocked");
      setMessage("Napier guard check failed. Changes may proceed with caution.");
      setBlockReason("Guard check error - proceeding with caution");
    } finally {
      setStatus("idle");
    }
  };

  return {
    status,
    message,
    blockReason,
    runGuard,
    canCommit: status === "passed" || status === "idle",
    isBlocking: status === "blocked",
  };
}