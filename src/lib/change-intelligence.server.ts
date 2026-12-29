/**
 * Three-Stage Change Intelligence Loop: Pre-Write, Context-Checked Generation, Post-Write Fit Scoring
 * 
 * This module provides the infrastructure for Napier's flagship change intelligence system
 * that answers "what breaks if I touch this?" before any code is written.
 */

import { createHash } from "node:crypto";
import { hashGraphSlice } from "@/lib/graph-slice-hash";
import type { BlastRadius, GraphNode } from "@/lib/graph-data";
import type { LedgerEntry, PredictionProps, OutcomeProps } from "@/lib/consequence-ledger";
import { predictedBreakOf, outcomeBreak } from "@/lib/consequence-ledger";
import type { MemoryEvidence } from "@/lib/workspace-memory.server";

/** Generate a unique ID for this pre-write session */
function generateId(prefix: string, data: unknown): string {
  const hash = createHash("sha256");
  hash.update(JSON.stringify(data));
  return `${prefix}-${hash.digest("hex").slice(0, 12)}`;
}

// ============================================================================
// PHASE 1: REUSE & GAP MATRIX
// ============================================================================

/**
 * Existing infrastructure we can reuse:
 * 
 * 1. Graph data structures: BlastRadius, GraphNode in graph-data.ts
 * 2. Consequence ledger: LedgerEntry, PredictionProps, OutcomeProps
 * 3. Memory evidence: MemoryEvidence for company context
 * 4. Artifact persistence: /api/artifact/$id for storing results
 * 5. Workspace context: loadWorkspaceContext for repository snapshots
 * 6. Scorecard: consequence-ledger.ts for prediction/outcome joins
 * 
 * New infrastructure needed:
 * 1. Pre-write analysis engine (this file)
 * 2. Fit scorer API endpoint
 * 3. Repair loop coordinator
 * 4. Artifact schema extensions for change intelligence
 */

// ============================================================================
// STAGE 1: PRE-WRITE IMPACT ANALYSIS
// ============================================================================

export type PreWriteBrief = {
  /** Unique identifier for this pre-write session */
  preWritePacketId: string;
  /** When this analysis was generated */
  createdAt: string;
  /** Repository being analyzed */
  repository: string;
  /** What changed (files, functions, modules) */
  candidateTargets: string[];
  /** Direct blast radius - what directly depends on this */
  directDependents: BlastRadius;
  /** Transitive blast radius - full downstream impact */
  transitiveBlastRadius: BlastRadius;
  /** Historical context - prior changes and outcomes */
  historicalContext: {
    /** Recent changes to these paths */
    recentChanges: Array<{
      path: string;
      when: string;
      what: string;
      who: string;
    }>;
    /** Past predictions about these areas */
    predictionHistory: LedgerEntry[];
    /** Known failure patterns */
    failurePatterns: string[];
  };
  /** Memory context from team conversations */
  memoryContext: MemoryEvidence[];
  /** Required invariants to preserve */
  requiredInvariants: string[];
  /** Risk assessment */
  riskAssessment: {
    predictedBreak: boolean;
    confidence: number;
    reasoning: string[];
  };
  /** Guardrails for the write operation */
  guardrails: {
    allowedPaths: string[];
    forbiddenPatterns: string[];
    maxBlastRadius: number;
  };
};

/**
 * Generate a pre-write brief for the given candidate targets.
 * This answers "what breaks if I touch this?"
 */
export async function generatePreWriteBrief(
  tenantId: string,
  repoFullName: string,
  graphNodes: GraphNode[],
  ledgerEntries: LedgerEntry[],
  preCommitData: {
    file: string;
    added: number;
    deleted: number;
  }[],
  memoryEvidence: MemoryEvidence[],
  options?: {
    includeTransitive?: boolean;
    depthLimit?: number;
  }
): Promise<PreWriteBrief> {
  const packetId = generateId("prewrite", { tenantId, repoFullName, timestamp: Date.now() });
  
  // Calculate direct and transitive blast radius
  const directDependents = calculateDirectBlastRadius(graphNodes);
  const transitiveBlastRadius = options?.includeTransitive
    ? calculateTransitiveBlastRadius(graphNodes)
    : directDependents;
  
  // Aggregate historical context
  const historicalContext = aggregateHistoricalContext(ledgerEntries, preCommitData);
  
  // Generate risk assessment
  const riskAssessment = generateRiskAssessment(ledgerEntries, preCommitData);
  
  // Derive guardrails
  const guardrails = deriveGuardrails(
    graphNodes,
    riskAssessment.predictedBreak,
    options?.maxBlastRadius ?? 50
  );
  
  return {
    preWritePacketId: packetId,
    createdAt: new Date().toISOString(),
    repository: repoFullName,
    candidateTargets: preCommitData.map(d => d.file),
    directDependents,
    transitiveBlastRadius,
    historicalContext,
    memoryContext: memoryEvidence.slice(0, 10), // Top 10 most relevant
    requiredInvariants: [], // Will be populated by specific use cases
    riskAssessment,
    guardrails,
  };
}

/**
 * Calculate direct dependents (immediate blast radius)
 */
function calculateDirectBlastRadius(nodes: GraphNode[]): BlastRadius {
  let services = 0;
  let modules = 0;
  let files = 0;
  let teams = 0;
  
  for (const node of nodes) {
    if (node.kind === "service") services++;
    if (node.kind === "module") modules++;
    if (node.kind === "file") files++;
    if (node.owners) teams += Math.min(node.owners.length, 3); // Cap team count
  }
  
  const level: "Low" | "Moderate" | "High" | "Critical" =
    files > 100 || modules > 20 || services > 5
      ? "Critical"
      : files > 50 || modules > 10 || services > 2
      ? "High"
      : files > 10 || modules > 5 || services > 1
      ? "Moderate"
      : "Low";
  
  return {
    services,
    modules,
    files,
    teams,
    level,
  };
}

/**
 * Calculate transitive (full) blast radius
 */
function calculateTransitiveBlastRadius(nodes: GraphNode[]): BlastRadius {
  let services = 0;
  let modules = 0;
  let files = 0;
  let teams = 0;
  const seen = new Set<string>();
  
  function traverse(node: GraphNode) {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    
    if (node.kind === "service") services++;
    if (node.kind === "module") modules++;
    if (node.kind === "file") files++;
    if (node.owners) teams += Math.min(node.owners.length, 3);
    
    // Traverse dependents
    if (node.dependents) {
      for (const depId of node.dependents) {
        const depNode = nodes.find(n => n.id === depId);
        if (depNode) traverse(depNode);
      }
    }
  }
  
  for (const node of nodes) {
    traverse(node);
  }
  
  const level: "Low" | "Moderate" | "High" | "Critical" =
    files > 500 || modules > 50 || services > 10
      ? "Critical"
      : files > 100 || modules > 20 || services > 5
      ? "High"
      : files > 25 || modules > 10 || services > 2
      ? "Moderate"
      : "Low";
  
  return {
    services,
    modules,
    files,
    teams,
    level,
  };
}

/**
 * Aggregate historical context from ledger and pre-commit data
 */
function aggregateHistoricalContext(
  ledgerEntries: LedgerEntry[],
  preCommitData: { file: string; added: number; deleted: number }[],
) {
  const recentChanges = preCommitData
    .map(d => ({
      path: d.file,
      when: d.file, // Will be populated from actual git data
      what: `${d.added} added, ${d.deleted} deleted`,
      who: "developer", // Will be populated from git blame
    }))
    .slice(0, 5);
  
  const predictionHistory = ledgerEntries.slice(0, 10);
  
  const failurePatterns = ledgerEntries
    .filter(e => outcomeBreak(e.outcome))
    .map(e => e.prediction.path ?? e.prediction.repository ?? "change")
    .slice(0, 5);
  
  return {
    recentChanges,
    predictionHistory,
    failurePatterns,
  };
}

/**
 * Generate risk assessment based on ledger history
 */
function generateRiskAssessment(
  ledgerEntries: LedgerEntry[],
  preCommitData: { file: string; added: number; deleted: number }[],
) {
  // Count predictions about breaking vs outcomes
  const predictedBreakCount = ledgerEntries.filter(e => predictedBreakOf(e.prediction)).length;
  const brokeCount = ledgerEntries.filter(e => outcomeBreak(e.outcome)).length;
  
  const predictedBreak = predictedBreakCount > 0 || brokeCount > 0;
  
  // Calculate confidence based on prediction/accuracy ratio
  const totalCount = ledgerEntries.length;
  const confidence = totalCount > 0
    ? Math.min(100, Math.round((predictedBreakCount / totalCount) * 100))
    : 50;
  
  const reasoning = [
    predictedBreak
      ? `Predicted break in ${predictedBreakCount} of ${totalCount} historical cases`
      : "No historical break predictions for this area",
    brokeCount > 0
      ? `Actually broke in ${brokeCount} cases`
      : "No confirmed breaks in historical data",
  ];
  
  return {
    predictedBreak,
    confidence,
    reasoning,
  };
}

/**
 * Derive guardrails based on risk assessment
 */
function deriveGuardrails(
  nodes: GraphNode[],
  predictedBreak: boolean,
  maxBlastRadius: number,
) {
  const allowedPaths = nodes.map(n => n.id);
  const forbiddenPatterns: string[] = [];
  
  // If high risk, add stricter patterns
  if (predictedBreak) {
    forbiddenPatterns.push("delete", "remove");
  }
  
  return {
    allowedPaths,
    forbiddenPatterns,
    maxBlastRadius,
  };
}

// ============================================================================
// STAGE 3: POST-WRITE FIT SCORING
// ============================================================================

export type FitScore = {
  /** Overall score 0-100 */
  overall: number;
  /** Sub-scores */
  dependencyFit: number;
  memoryAlignment: number;
  invariantCompliance: number;
  blastRadiusContainment: number;
  /** Detailed breakdown */
  breakdown: {
    /** Broken dependencies or contracts */
    brokenContracts: Array<{
      type: "import" | "export" | "api" | "db" | "config";
      from: string;
      to: string;
      severity: "error" | "warning";
    }>;
    /** Memory misalignments */
    memoryConflicts: Array<{
      pattern: string;
      suggestion: string;
    }>;
    /** Invariant violations */
    invariantViolations: string[];
    /** Blast radius exceeded */
    unexpectedChanges: Array<{
      path: string;
      expectedInGuardrail: boolean;
    }>;
  };
  /** Repair suggestions */
  repairSuggestions: string[];
  /** Whether repair is possible automatically */
  canAutoRepair: boolean;
};

/**
 * Verify and score a diff against the pre-write brief's guardrails
 */
export async function verifyAndScoreDiff(
  preWritePacketId: string,
  repoFullName: string,
  graphNodes: GraphNode[],
  ledgerEntries: LedgerEntry[],
  diff: {
    file: string;
    added: number;
    deleted: number;
    insertedLines: Array<{ line: number; code: string }>;
    deletedLines: Array<{ line: number; code: string }>;
  },
  guardrails: {
    allowedPaths: string[];
    forbiddenPatterns: string[];
    maxBlastRadius: number;
  },
  memoryEvidence: MemoryEvidence[],
): Promise<{
  fitScore: FitScore;
  canRepair: boolean;
  repairInstructions?: string[];
}> {
  // Check forbidden patterns
  const forbiddenMatches = guardrails.forbiddenPatterns.some(pattern =>
    diff.insertedLines.some(line => 
      line.code.toLowerCase().includes(pattern)
    )
  );
  
  // Check blast radius
  const changeSize = Math.abs(diff.added) + Math.abs(diff.deleted);
  const blastRadiusExceeded = changeSize > guardrails.maxBlastRadius;
  
  // Check path compliance
  const pathAllowed = guardrails.allowedPaths.some(path =>
    diff.file.includes(path) || path.includes(diff.file)
  );
  
  // Analyze broken contracts
  const brokenContracts = detectBrokenContracts(diff, graphNodes);
  
  // Check memory alignment
  const memoryConflicts = detectMemoryConflicts(diff, memoryEvidence);
  
  // Calculate scores
  const dependencyFit = brokenContracts.length === 0
    ? 100
    : Math.max(0, 100 - (brokenContracts.length * 25));
  
  const memoryAlignment = memoryConflicts.length === 0
    ? 100
    : Math.max(0, 100 - (memoryConflicts.length * 15));
  
  const invariantCompliance = forbiddenMatches ? 30 : 100;
  
  const blastRadiusContainment = blastRadiusExceeded ? 20 : 100;
  
  const overall = Math.round(
    (dependencyFit * 0.4) +
    (memoryAlignment * 0.25) +
    (invariantCompliance * 0.2) +
    (blastRadiusContainment * 0.15)
  );
  
  // Generate repair suggestions
  const repairSuggestions: string[] = [];
  if (forbiddenMatches) {
    repairSuggestions.push("Remove forbidden patterns from the change");
  }
  if (blastRadiusExceeded) {
    repairSuggestions.push("Reduce change size to stay within blast radius limit");
  }
  if (!pathAllowed) {
    repairSuggestions.push("Limit changes to paths within the approved guardrail");
  }
  brokenContracts.forEach(c => {
    repairSuggestions.push(`Fix ${c.type} contract: ${c.from} → ${c.to}`);
  });
  
  const canRepair = !forbiddenMatches && repairSuggestions.length < 5;
  
  return {
    fitScore: {
      overall,
      dependencyFit,
      memoryAlignment,
      invariantCompliance,
      blastRadiusContainment,
      breakdown: {
        brokenContracts,
        memoryConflicts,
        invariantViolations: forbiddenMatches ? ["Forbidden pattern in change"] : [],
        unexpectedChanges: blastRadiusExceeded
          ? [{ path: diff.file, expectedInGuardrail: false }]
          : [],
      },
      repairSuggestions,
      canAutoRepair,
    },
    canRepair,
    repairInstructions: canRepair ? repairSuggestions : undefined,
  };
}

/**
 * Detect broken contracts in the diff
 */
function detectBrokenContracts(
  diff: {
    file: string;
    added: number;
    deleted: number;
    insertedLines: Array<{ line: number; code: string }>;
    deletedLines: Array<{ line: number; code: string }>;
  },
  graphNodes: GraphNode[],
): FitScore["breakdown"]["brokenContracts"] {
  const brokenContracts: FitScore["breakdown"]["brokenContracts"] = [];
  
  // Simple heuristic: check for import/export changes
  const importChanges = diff.insertedLines.filter(l => l.code.trim().startsWith("import "));
  const exportChanges = diff.insertedLines.filter(l => l.code.trim().startsWith("export "));
  
  for (const line of importChanges) {
    const match = line.code.match(/import\s+.*from\s+["']([^"']+)["']/);
    if (match) {
      // Check if this import path exists in our graph
      const path = match[1];
      const exists = graphNodes.some(n => 
        n.id === path || n.summary.includes(path)
      );
      if (!exists) {
        brokenContracts.push({
          type: "import",
          from: diff.file,
          to: path,
          severity: "warning",
        });
      }
    }
  }
  
  return brokenContracts;
}

/**
 * Detect memory conflicts in the diff
 */
function detectMemoryConflicts(
  diff: {
    file: string;
    added: number;
    deleted: number;
    insertedLines: Array<{ line: number; code: string }>;
    deletedLines: Array<{ line: number; code: string }>;
  },
  memoryEvidence: MemoryEvidence[],
): FitScore["breakdown"]["memoryConflicts"] {
  const conflicts: FitScore["breakdown"]["memoryConflicts"] = [];
  
  // Check if we're changing code related to known failure patterns
  const failurePatterns = memoryEvidence
    .filter(e => e.source === "decision")
    .map(e => e.title.toLowerCase());
  
  const codeChanged = [...diff.insertedLines, ...diff.deletedLines]
    .map(l => l.code.toLowerCase())
    .join("\n");
  
  for (const pattern of failurePatterns) {
    if (codeChanged.includes(pattern)) {
      conflicts.push({
        pattern,
        suggestion: "Review decision context before making this change",
      });
    }
  }
  
  return conflicts;
}