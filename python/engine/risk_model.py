"""Tiny dependency-free logistic model for calibration.

Runs offline over exported consequence-ledger records. The TypeScript product
can consume the exported model; it never needs Python in the request path.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, asdict
from typing import Iterable


def sigmoid(value: float) -> float:
    if value >= 0:
        z = math.exp(-value)
        return 1.0 / (1.0 + z)
    z = math.exp(value)
    return z / (1.0 + z)


def features(record: dict) -> list[float]:
    score = float(record.get("score", 50))
    signals = float(record.get("signals", 0))
    breaks = float(record.get("breaks", 0))
    predicted_high = 1.0 if record.get("predictedRisk") in ("risk", "breaking") else 0.0
    return [1.0, score / 100.0, min(signals, 20) / 20.0, min(breaks, 10) / 10.0, predicted_high]


@dataclass
class RiskModel:
    weights: list[float]
    epochs: int
    version: int = 1

    def probability(self, record: dict) -> float:
        vector = features(record)
        total = sum(weight * value for weight, value in zip(self.weights, vector))
        return round(sigmoid(total), 4)

    def to_json(self) -> str:
        return json.dumps(asdict(self), separators=(",", ":"))

    @staticmethod
    def from_json(raw: str) -> "RiskModel":
        data = json.loads(raw)
        return RiskModel(weights=data["weights"], epochs=data.get("epochs", 0), version=data.get("version", 1))


def train(records: Iterable[dict], epochs: int = 400, learning_rate: float = 0.08) -> RiskModel:
    rows = list(records)
    if not rows:
        return RiskModel(weights=[0.0] * 5, epochs=0)
    weights = [0.0] * 5
    for _ in range(epochs):
        gradients = [0.0] * 5
        for record in rows:
            vector = features(record)
            label = 1.0 if record.get("broke") else 0.0
            error = sigmoid(sum(w * v for w, v in zip(weights, vector))) - label
            for index, value in enumerate(vector):
                gradients[index] += error * value
        count = len(rows)
        weights = [w - learning_rate * gradient / count for w, gradient in zip(weights, gradients)]
    return RiskModel(weights=weights, epochs=epochs)
