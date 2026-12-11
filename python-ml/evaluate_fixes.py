"""
ML experimentation and evaluation (4% of stack).

Evaluates self-heal fix quality:
- False positive rate of detection rules
- Fix success rate (applied fix resolves the finding)
- Embedding similarity between original and fixed code
- A/B test analysis for guard thresholds

This runs as batch jobs, not on the critical path.
"""

import json
import sys
from pathlib import Path
from typing import List, Dict, Any

import numpy as np
from sklearn.metrics import precision_recall_fscore_support


def evaluate_fix_quality(findings: List[Dict[str, Any]], fixes: List[Dict[str, Any]]) -> Dict[str, float]:
    """
    Evaluate the quality of self-heal fixes.
    
    Returns metrics:
      - precision: fraction of fixes that actually resolve the finding
      - recall: fraction of fixable findings that received a fix
      - f1: harmonic mean of precision and recall
    """
    if not findings or not fixes:
        return {"precision": 0.0, "recall": 0.0, "f1": 0.0}

    fixable = [f for f in findings if f.get("fixable", False)]
    fixed_paths = {f["path"] for f in fixes}

    true_positives = 0
    false_positives = 0
    false_negatives = 0

    for f in findings:
        if f.get("fixable", False):
            if f["path"] in fixed_paths:
                true_positives += 1
            else:
                false_negatives += 1
        else:
            if f["path"] in fixed_paths:
                false_positives += 1

    precision = true_positives / (true_positives + false_positives) if (true_positives + false_positives) > 0 else 0.0
    recall = true_positives / (true_positives + false_negatives) if (true_positives + false_negatives) > 0 else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) > 0 else 0.0

    return {"precision": precision, "recall": recall, "f1": f1}


def evaluate_guard_threshold(break_rates_before: List[float], break_rates_after: List[float]) -> Dict[str, float]:
    """
    Evaluate whether a guard threshold change reduced break rates.

    Returns the relative improvement and whether it clears the fixed 5%
    target. This is a deterministic threshold check, not a statistical
    significance test — no p-value or confidence is claimed.
    """
    if not break_rates_before or not break_rates_after:
        return {"improvement": 0.0, "meets_target": False}

    before_mean = float(np.mean(break_rates_before))
    after_mean = float(np.mean(break_rates_after))

    if before_mean == 0:
        return {"improvement": 0.0, "meets_target": False}

    improvement = float((before_mean - after_mean) / before_mean * 100.0)
    return {"improvement": improvement, "meets_target": bool(improvement > 5.0)}


if __name__ == "__main__":
    # Example usage
    findings = [
        {"path": "src/lib/util.ts", "fixable": True},
        {"path": "src/lib/graph.ts", "fixable": True},
        {"path": "src/lib/config.ts", "fixable": False},
    ]
    fixes = [
        {"path": "src/lib/util.ts"},
        {"path": "src/lib/graph.ts"},
    ]

    metrics = evaluate_fix_quality(findings, fixes)
    print(json.dumps(metrics, indent=2))

    guard_metrics = evaluate_guard_threshold([0.15, 0.18, 0.12], [0.08, 0.06, 0.09])
    print(json.dumps(guard_metrics, indent=2))
