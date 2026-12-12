"""Measure explicit failed test annotation coverage in a date-stratified public workflow sample."""
import argparse
from collections import defaultdict, Counter
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import threading


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("failed_census", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    grouped = defaultdict(list)
    with gzip.open(args.failed_census, "rt") as fp:
        for r in map(json.loads, fp):
            assert r["conclusion"] == "failure"
            grouped[r["created"][:7]].append(r)
    calls = 0
    lock = threading.Lock()
    def fetch(uri):
        nonlocal calls
        with lock:
            if calls >= 360:
                return None
            calls += 1
        raw = subprocess.run(["gh", "api", "repos/PostHog/posthog/" + uri], capture_output=True, timeout=40)
        return json.loads(raw.stdout) if not raw.returncode else None
    def audit(row):
        r = row
        p = fetch(f"actions/runs/{r['id']}/attempts/{r['attempt']}/jobs?per_page=100")
        ans = dict(run=r["id"], attempt=r["attempt"], sha=r["sha"], prs=r["prs"], month=r["created"][:7], failed_jobs=[], paths=[])
        if p is None or p["total_count"] != len(p["jobs"]):
            ans["status"] = "unavailable_or_partial_jobs"
            return ans
        if not p["jobs"]:
            ans["status"] = "empty_jobs"
            return ans
        jobs = [v for v in p["jobs"] if v["conclusion"] == "failure" and v["head_sha"] == r["sha"] and re.match(r"Jest test\s*\(", v["name"], re.I)]
        if not jobs:
            ans["status"] = "no_failed_jest_job"
            return ans
        names = set()
        complete = True
        for j in jobs:
            annotations = fetch(f"check-runs/{j['id']}/annotations?per_page=100")
            if annotations is None or len(annotations) == 100:
                complete = False
            observed = sorted({a["path"] for a in (annotations or []) if a["annotation_level"] == "failure"
                               and re.search(r"\.(?:test|spec)\.[jt]sx?$", a["path"])})
            ans["failed_jobs"].append(dict(id=j["id"], name=j["name"], test_paths=observed))
            names.update(observed)
        ans["paths"] = sorted(names)
        ans["status"] = "named_test" if names else "no_named_test" if complete else "incomplete_annotations"
        return ans
    sample = []
    for month in sorted(grouped):
        sample.extend(sorted(grouped[month], key=lambda r: hashlib.sha256(f"annotation-census-20261208/{r['id']}".encode()).digest())[:8])
    with ThreadPoolExecutor(5) as pool:
        rows = list(pool.map(audit, sample))
    by_month = {}
    for month in sorted(grouped):
        part = [r for r in rows if r["month"] == month]
        by_month[month] = dict(frame=len(grouped[month]), sampled=len(part), status=Counter(r["status"] for r in part))
    args.out.write_text(json.dumps(dict(frame_runs=sum(map(len, grouped.values())), sampled=len(sample), public_requests=calls,
        total=Counter(r["status"] for r in rows), months=by_month, rows=rows,
        scope="Stratified sample with eight failed workflow IDs per month. A named annotation is a path-level lead; the exact file and change causality still need replay."), indent=2) + "\n")


if __name__ == "__main__":
    main()
