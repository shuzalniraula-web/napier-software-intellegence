import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from engine.risk_model import RiskModel, sigmoid, train  # noqa: E402


class RiskModelTests(unittest.TestCase):
    def test_sigmoid_bounds(self):
        self.assertAlmostEqual(sigmoid(0), 0.5)
        self.assertGreater(sigmoid(5), 0.99)
        self.assertLess(sigmoid(-5), 0.01)

    def test_training_orders_risk(self):
        records = [
            {"score": 90, "signals": 0, "breaks": 0, "predictedRisk": "safe", "broke": False},
            {"score": 90, "signals": 0, "breaks": 0, "predictedRisk": "safe", "broke": False},
            {"score": 30, "signals": 8, "breaks": 3, "predictedRisk": "risk", "broke": True},
            {"score": 30, "signals": 8, "breaks": 3, "predictedRisk": "risk", "broke": True},
        ]
        model = train(records)
        safe = model.probability(records[0])
        risky = model.probability(records[2])
        self.assertGreater(risky, safe)

    def test_model_round_trip(self):
        model = train([{"score": 40, "broke": True}])
        restored = RiskModel.from_json(model.to_json())
        self.assertEqual(restored.weights, model.weights)

    def test_empty_training_is_safe(self):
        model = train([])
        self.assertEqual(model.epochs, 0)
        self.assertIsInstance(model.probability({"score": 50}), float)


if __name__ == "__main__":
    unittest.main()
