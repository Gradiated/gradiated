"""Reconcile outstanding frontend PR workflow counts in bounded public API windows."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode

from workflow_census import iso


def count_window(span):
    lo, hi = span
    query = urlencode(dict(event="pull_request", created=iso(lo) + ".." + iso(hi), per_page=1))
    response = subprocess.run(
        ["gh", "api", "repos/PostHog/posthog/actions/workflows/2111770/runs?" + query, "--jq", ".total_count"],
        capture_output=True, timeout=30, check=True,
    )
    count = int(response.stdout)
    if count > 900 and lo < hi:
        mid = (lo + hi) // 2
        return count_window((lo, mid)) + count_window((mid + 1, hi))
    return [dict(start=iso(lo), end=iso(hi), reported=count)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    data = json.loads(args.report.read_bytes())
    summary = data["public_query_results"]["all"]
    gaps = []
    for lo, hi in summary["unprocessed_intervals"]:
        first, last = (int(datetime.fromisoformat(x).timestamp()) for x in (lo, hi))
        spans = [(i, min(i + 43199, last)) for i in range(first, last + 1, 43200)]
        with ThreadPoolExecutor(max_workers=8) as pool:
            leaves = [row for result in pool.map(count_window, spans) for row in result]
        gaps.append(dict(start=lo, end=hi, reported=sum(row["reported"] for row in leaves), windows=leaves))
    unmatched = sum(x["reported"] - x["returned"] for x in summary["unresolved_reported_counts"])
    denominator = summary["unique_runs"] + unmatched + sum(x["reported"] for x in gaps)
    data["all_conclusion_count_check"] = dict(
        observed=summary["unique_runs"], reported_in_unprocessed_intervals=gaps,
        unmatched_in_processed_windows=unmatched, combined_reported=denominator,
        returned_fraction=summary["unique_runs"] / denominator,
        scope="Denominator combines retrieved IDs, unmatched counts in processed windows, and API totals in disjoint remaining windows of at most 900 runs. This estimates publicly reported PR metadata coverage.",
    )
    args.report.write_text(json.dumps(data, indent=2) + "\n")


if __name__ == "__main__":
    main()
