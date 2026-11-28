"""Offline DuckDB analytics over exported Nykst ledger records.

Usage: python python/analytics/duckdb_report.py records.json
Records: [{event, repository, verdict, score, broke, severity, created_at}, ...]
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import duckdb


def report(records: list[dict]) -> list[tuple]:
    connection = duckdb.connect(":memory:")
    connection.execute(
        """
        create table records (
            event varchar, repository varchar, verdict varchar,
            score double, broke boolean, severity varchar, created_at varchar
        )
        """
    )
    connection.executemany(
        "insert into records values (?, ?, ?, ?, ?, ?, ?)",
        [
            (
                str(item.get("event", "")),
                str(item.get("repository", "")),
                str(item.get("verdict", "")),
                float(item.get("score", 0) or 0),
                bool(item.get("broke", False)),
                str(item.get("severity", "")),
                str(item.get("created_at", "")),
            )
            for item in records
        ],
    )
    return connection.execute(
        """
        select
            repository,
            count(*) filter (where event = 'change_reviewed') as reviews,
            count(*) filter (where event = 'change_outcome') as outcomes,
            count(*) filter (where coalesce(broke, false)) as breaks,
            round(avg(score), 1) as avg_score
        from records
        group by repository
        order by reviews desc
        """
    ).fetchall()


def as_dicts(rows: list[tuple]) -> list[dict]:
    keys = ["repository", "reviews", "outcomes", "breaks", "avg_score"]
    return [dict(zip(keys, row)) for row in rows]


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    raw = Path(sys.argv[1]).read_text(encoding="utf-8")
    records = json.loads(raw)
    if not isinstance(records, list):
        print("Expected a JSON array of records.", file=sys.stderr)
        return 1
    print(json.dumps(as_dicts(report(records)), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
