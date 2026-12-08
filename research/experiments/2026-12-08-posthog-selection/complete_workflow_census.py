"""Preserve the first cutoff and reconcile cached metadata until the extended deadline."""
import argparse
import datetime as dt
import json
from pathlib import Path
import subprocess
import time

from workflow_census import acquire, summarize, UTC


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("night", type=Path)
    args = parser.parse_args()
    folder = args.night / "workflow-census/all"
    start = json.loads((args.night / "workflow-census-first-cutoff/summary.json").read_bytes())
    assert start["unique_runs"] == 187963 and len(start["unprocessed_intervals"]) == 3
    cutoff = dt.datetime(2026, 12, 8, 6, 56, tzinfo=UTC)
    budget = 2000
    used = 0
    attempts = []
    while dt.datetime.now(UTC) < cutoff and used < budget:
        info = acquire(folder, "all", budget-used, cutoff=cutoff, workers=6, newest_first=True)
        attempts.append(info)
        used += info["requests_this_invocation"]
        if not info["stopped_on_rate_limit"]:
            break
        status = json.loads(subprocess.check_output(["gh", "api", "rate_limit"], timeout=30))["resources"]["core"]
        seconds = max(15, status["reset"] + 3 - time.time())
        if time.time() + seconds >= cutoff.timestamp():
            break
        time.sleep(seconds)
    summarize(folder, "all", dict(first_cutoff_unique=start["unique_runs"], first_cutoff_requests=start["requests_this_invocation"],
        supplemental_requests=used, supplemental_budget=budget, supplemental_attempts=attempts))
if __name__ == "__main__":
    main()
