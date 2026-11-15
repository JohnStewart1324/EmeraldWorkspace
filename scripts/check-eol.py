"""Fail when production or build software is end-of-life (EOL).

Reads infra/runtime-inventory.json and checks each component against
https://endoflife.date. Exit code 1 if anything is past EOL or an entry has no
recorded version; warnings (not failures) for EOL within WARN_DAYS.

Usage: python scripts/check-eol.py [path/to/runtime-inventory.json]
"""

from __future__ import annotations

import json
import sys
import urllib.request
from datetime import date, timedelta
from pathlib import Path

WARN_DAYS = 120
ROOT = Path(__file__).resolve().parents[1]


def fetch_cycles(product: str) -> list[dict]:
    request = urllib.request.Request(
        f"https://endoflife.date/api/{product}.json",
        headers={"User-Agent": "eol-inventory-check", "Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)


def eol_date(cycle: dict) -> date | None | bool:
    value = cycle.get("eol")
    if isinstance(value, bool):
        return value  # True = already EOL with no date; False = not scheduled
    return date.fromisoformat(value) if value else None


def main() -> int:
    inventory_path = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "infra" / "runtime-inventory.json"
    inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
    today = date.today()
    failures: list[str] = []
    warnings: list[str] = []
    cache: dict[str, list[dict]] = {}

    for component in inventory["components"]:
        name, product, version = component["name"], component["product"], str(component["cycle"])
        if not version or version.upper().startswith("PENDING"):
            failures.append(f"{name}: version not recorded ({component.get('source', 'unknown source')}).")
            continue
        cycles = cache.setdefault(product, fetch_cycles(product))
        match = next((c for c in cycles if str(c.get("cycle")) == version), None)
        if match is None:
            failures.append(f"{name}: endoflife.date has no {product} cycle '{version}'.")
            continue
        ends = eol_date(match)
        if ends is True or (isinstance(ends, date) and ends <= today):
            failures.append(f"{name}: {product} {version} is END-OF-LIFE (since {match.get('eol')}).")
        elif isinstance(ends, date) and ends <= today + timedelta(days=WARN_DAYS):
            warnings.append(f"{name}: {product} {version} reaches end-of-life on {ends}; plan the upgrade.")
        else:
            print(f"OK   {name}: {product} {version} (EOL {match.get('eol')})")

    for line in warnings:
        print(f"WARN {line}")
    for line in failures:
        print(f"FAIL {line}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
