"""Enumerate the public PostHog frontend PR workflow, reconciling filtered API pages by time."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import gzip
import json
from pathlib import Path
import subprocess
import threading
import time
from urllib.parse import urlencode

from confirmation_archive import write_jsonl

UTC = dt.timezone.utc
START = dt.datetime(2020, 8, 5, tzinfo=UTC)
END = dt.datetime(2026, 12, 8, 4, tzinfo=UTC)
CUT = dt.datetime(2026, 12, 8, 6, 43, tzinfo=UTC)
WORKFLOW = 2111770
FILTER = "{total:.total_count,runs:[.workflow_runs[]|{id,attempt:.run_attempt,sha:.head_sha,branch:.head_branch,created:.created_at,updated:.updated_at,event,conclusion,head_repo:.head_repository.full_name,prs:[.pull_requests[].number]}]}"


def iso(stamp):
    return dt.datetime.fromtimestamp(stamp, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def months():
    a = START
    while a <= END:
        b = a.replace(year=a.year + int(a.month == 12), month=a.month % 12 + 1, day=1)
        yield int(a.timestamp()), min(int(END.timestamp()), int(b.timestamp()) - 1)
        a = b


def load(path):
    with gzip.open(path, "rt") as fp:
        return json.load(fp)


def save(path, data):
    tmp = path.with_suffix(".tmp")
    with gzip.open(tmp, "wt", compresslevel=2) as fp:
        json.dump(data, fp, separators=(",", ":"))
    tmp.replace(path)


def acquire(folder, mode, budget, *, cutoff=CUT, workers=3, newest_first=False):
    folder.mkdir(parents=True, exist_ok=True)
    leaves = folder / "leaves"
    leaves.mkdir(exist_ok=True)
    pages = folder / "pages"
    pages.mkdir(exist_ok=True)
    requests, pauses = 0, 0
    lock = threading.Lock()
    halted = threading.Event()

    def page(first, last, index):
        nonlocal requests, pauses
        dest = pages / f"{first}-{last}-{index}.json.gz"
        if dest.exists():
            return load(dest)
        query = dict(event="pull_request", created=iso(first) + ".." + iso(last), per_page=100, page=index)
        if mode == "failed":
            query["status"] = "failure"
        endpoint = f"repos/PostHog/posthog/actions/workflows/{WORKFLOW}/runs?" + urlencode(query)
        for wait in (0, 5, 20):
            if halted.is_set():
                return None
            if wait:
                time.sleep(wait)
            with lock:
                if requests >= budget or dt.datetime.now(UTC) >= cutoff:
                    halted.set()
                    return None
                requests += 1
            try:
                result = subprocess.run(["gh", "api", endpoint, "--jq", FILTER], capture_output=True, timeout=75)
            except subprocess.TimeoutExpired:
                continue
            if result.returncode == 0:
                data = json.loads(result.stdout)
                assert all(r["event"] == "pull_request" and first <= int(dt.datetime.fromisoformat(r["created"]).timestamp()) <= last for r in data["runs"])
                save(dest, data)
                return data
            if b"rate limit" in result.stderr.lower():
                with lock:
                    pauses += 1
                halted.set()
                return None
        return None

    def visit(span):
        first, last = span
        dest = leaves / f"{first}-{last}.json.gz"
        if dest.exists() or halted.is_set():
            return
        data = page(first, last, 1)
        if data is None:
            return
        total = data["total"]
        rows = data["runs"]
        def split():
            mid = (first + last) // 2
            visit((first, mid))
            visit((mid + 1, last))
        if total > 900 and first < last:
            split()
            return
        ids = {int(r["id"]): r for r in rows}
        if rows:
            for i in range(2, (total + 99) // 100 + 1):
                data = page(first, last, i)
                if data is None:
                    return
                ids.update({int(r["id"]): r for r in data["runs"]})
                if len(data["runs"]) < 100:
                    break
        if len(ids) != total and last - first >= 86400:
            split()
            return
        save(dest, dict(start=first, end=last, total=total, returned=len(ids), rows=list(ids.values())))

    # Spread the first requests across months so unbacked historical counts and recent rows are both visible.
    spans = list(months())
    if newest_first:
        spans.reverse()
    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(visit, spans))
    return dict(requests_this_invocation=requests, stopped_on_rate_limit=bool(pauses), budget=budget)


def summarize(folder, mode, stats):
    records, spans, mismatches = {}, [], []
    for path in sorted((folder / "leaves").glob("*.json.gz")):
        leaf = load(path)
        spans.append((leaf["start"], leaf["end"]))
        if leaf["returned"] != leaf["total"]:
            mismatches.append(dict(start=iso(leaf["start"]), end=iso(leaf["end"]), reported=leaf["total"], returned=leaf["returned"]))
        for row in leaf["rows"]:
            assert row["id"] not in records
            records[row["id"]] = row
    cursor = int(START.timestamp())
    missing = []
    for lo, hi in sorted(spans):
        assert lo >= cursor
        if lo > cursor:
            missing.append([iso(cursor), iso(lo - 1)])
        cursor = hi + 1
    if cursor <= int(END.timestamp()):
        missing.append([iso(cursor), iso(int(END.timestamp()))])
    rows = sorted(records.values(), key=lambda r: (r["created"], r["id"]))
    write_jsonl(folder / "workflow-runs.jsonl.gz", rows)
    result = dict(scope=mode, **stats, unique_runs=len(rows), unique_head_shas=len({r["sha"] for r in rows}), leaves=len(spans),
                  first_returned=rows[0]["created"] if rows else None, last_returned=rows[-1]["created"] if rows else None,
                  months=dict(sorted(Counter(r["created"][:7] for r in rows).items())),
                  conclusions=dict(Counter(r["conclusion"] or "unfinished" for r in rows)),
                  reconciled_all_windows=not mismatches and not missing,
                  unresolved_reported_counts=mismatches, unprocessed_intervals=missing)
    (folder / "summary.json").write_text(json.dumps(result, indent=2) + "\n")
    print(mode, len(rows), len(missing), len(mismatches), stats, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("mode", choices=("failed", "all"))
    parser.add_argument("--summarize", action="store_true")
    args = parser.parse_args()
    folder = args.out / args.mode
    stats = {} if args.summarize else acquire(folder, args.mode, 750 if args.mode == "failed" else 3500)
    summarize(folder, args.mode, stats)


if __name__ == "__main__":
    main()
