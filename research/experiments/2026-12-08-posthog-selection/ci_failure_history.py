"""Measure point-in-time previous failed-Jest annotations on the initial CI sample."""
import argparse
from collections import Counter
import datetime as dt
import gzip
import json
from pathlib import Path
import re
import subprocess

from first_failure_rank import ranking
from stack_failure_history import resolved


def read(path):
    return json.loads(path.read_bytes())


def moment(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("night", "initial", "out"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    n = args.night
    fresh = n / "fresh-v2"
    registry = read(n / "finalist-lock/initial.json")["cohorts"]
    eligible = read(args.initial / "primary.json")
    groups = ("ci_full", "ci_forward_reserve", "october_checks", "october_replication")
    targets = {r["sha"]: r for g in groups for r in eligible[g].get("per_change", [])}
    meta = {r["sha"]: r for g in groups for r in registry.get(g, [])}
    with gzip.open(n / "workflow-census/failed/workflow-runs.jsonl.gz", "rt") as fp:
        runs = list(map(json.loads, fp))
    cache, stats = {}, Counter()
    def fetch(uri):
        if uri not in cache:
            assert len(cache) < 220
            response = subprocess.run(["gh", "api", "repos/PostHog/posthog/" + uri], capture_output=True, timeout=45)
            cache[uri] = json.loads(response.stdout) if not response.returncode else None
        return cache[uri]
    rows = []
    for sha in sorted(targets):
        c = meta[sha]
        target = moment(c["created"])
        earlier = sorted((r for r in runs if r["head_repo"] == "PostHog/posthog" and r["branch"] == c["branch"]
                        and r["prs"] == [c["pr"]] and r["sha"] != sha
                        and target - dt.timedelta(days=7) <= moment(r["created"]) < target),
                        key=lambda r: (r["created"], r["id"]), reverse=True)[:3]
        with gzip.open(fresh / "inputs" / (sha + ".json.gz"), "rt") as fp:
            paths = json.load(fp)["paths"]
        jobs = []
        for r in earlier:
            page = fetch(f"actions/runs/{r['id']}/attempts/{r['attempt']}/jobs?per_page=100")
            if page is None or page["total_count"] != len(page["jobs"]):
                stats["unavailable_or_incomplete_job_lists"] += 1
                continue
            for j in page["jobs"]:
                if not (j["head_sha"] == r["sha"] and j["conclusion"] == "failure" and j["name"].startswith("Jest test (")
                        and j["completed_at"] and moment(j["completed_at"]) < target):
                    continue
                annotations = fetch(f"check-runs/{j['id']}/annotations?per_page=100")
                if annotations is None or len(annotations) == 100:
                    stats["unavailable_or_incomplete_annotation_lists"] += 1
                    continue
                names = {a["path"] for a in annotations if a["annotation_level"] == "failure" and re.search(r"\.(?:test|spec)\.[jt]sx?$", a["path"])}
                found = sorted({p for v in names if (p := resolved(v, paths))})
                jobs.append(dict(run=r["id"], attempt=r["attempt"], job=j["id"], completed=j["completed_at"], paths=found))
        jobs.sort(key=lambda j: (j["completed"], j["job"]), reverse=True)
        priority = list(dict.fromkeys(p for j in jobs for p in j["paths"]))
        result = {}
        for m, root in (("focused", fresh / "portfolio-failure-focused/fresh"), ("astra", fresh / "astra-shard-module")):
            order = ranking(root / (sha + ".json"))
            adjusted = list(dict.fromkeys(priority + order))
            gold = targets[sha]["gold"]
            cuts = [max(1, int(len(paths) * v)) for v in (.01, .05, .1)]
            for name, sequence in ((m, order), (m + "_history", adjusted)):
                result[name] = [len(set(gold).intersection(sequence[:k])) for k in cuts]
        rows.append(dict(sha=sha, pr=c["pr"], as_of=c["created"], candidate_earlier_runs=[r["id"] for r in earlier],
                         prior_jobs=jobs, prior_paths=priority, known=targets[sha]["gold"], files=result))
    totals = {m: dict(caught=[sum(r["files"][m][j] > 0 for r in rows) for j in range(3)],
                      files=[sum(r["files"][m][j] for r in rows) for j in range(3)]) for m in rows[0]["files"]}
    assert totals["focused"]["caught"] == [17, 17, 17] and totals["astra"]["caught"] == [18, 18, 18]
    args.out.write_text(json.dumps(dict(changes=len(rows), public_requests=len(cache), coverage=stats,
        with_earlier_run=sum(bool(r["candidate_earlier_runs"]) for r in rows),
        with_named_test=sum(bool(r["prior_paths"]) for r in rows), metrics=totals, rows=rows,
        design="After-opening diagnostic. Up to three previous verified same-PR, same-branch runs within seven days; only completed earlier failed jobs and uniquely resolved public annotations supply paths."), indent=2) + "\n")


if __name__ == "__main__":
    main()
