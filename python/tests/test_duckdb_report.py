import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    from analytics.duckdb_report import as_dicts, report
except ImportError:
    report = None  # type: ignore[assignment]


@unittest.skipIf(report is None, "duckdb is not installed")
class DuckDbReportTests(unittest.TestCase):
    def test_aggregates_by_repository(self):
        rows = report(
            [
                {"event": "change_reviewed", "repository": "a/b", "score": 80, "broke": False},
                {"event": "change_outcome", "repository": "a/b", "score": 40, "broke": True},
                {"event": "change_reviewed", "repository": "c/d", "score": 90, "broke": False},
            ]
        )
        data = as_dicts(rows)
        first = next(row for row in data if row["repository"] == "a/b")
        self.assertEqual(first["reviews"], 1)
        self.assertEqual(first["outcomes"], 1)
        self.assertEqual(first["breaks"], 1)


if __name__ == "__main__":
    unittest.main()
