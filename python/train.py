"""Train a Nykst risk model from exported consequence-ledger records.

Usage:
  python python/train.py records.json model.json
  cat records.json | python python/train.py - model.json
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from engine.risk_model import train  # noqa: E402


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    source, destination = sys.argv[1], sys.argv[2]
    raw = sys.stdin.read() if source == "-" else Path(source).read_text(encoding="utf-8")
    records = json.loads(raw)
    if not isinstance(records, list):
        print("Expected a JSON array of change_reviewed/change_outcome records.", file=sys.stderr)
        return 1
    model = train(records)
    output = model.to_json()
    if destination == "-":
        print(output)
    else:
        Path(destination).write_text(output, encoding="utf-8")
        print(f"Wrote {destination} ({model.epochs} epochs, {len(records)} records)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
