"""Reconcile PR-workflow census IDs with the previous archives and exact supervised evaluation heads."""
import argparse
from collections import defaultdict
import gzip
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    d = args.data
    n = d / "night"
    src = n / "workflow-census"
    old = set()
    for name in ("runs_frontend","ci_frontend","failed_frontend_runs","failed_harvest"):
        with (d/(name+".jsonl")).open() as fp:
            old.update(r["run"] for r in map(json.loads,fp) if r.get("wf","frontend")=="frontend")
    for p in (n/"archived-shards/days").glob("*.json"):
        old.update(r["run"] for r in json.loads(p.read_bytes()))
    assert len(old)==43958
    shas = defaultdict(set)
    ids = set()
    failed = set()
    details = {}
    for mode in ("all","failed"):
        details[mode] = json.loads((src/mode/"summary.json").read_bytes())
        with gzip.open(src/mode/"workflow-runs.jsonl.gz","rt") as fp:
            for r in map(json.loads,fp):
                ids.add(r["id"])
                shas[r["sha"]].add(r["conclusion"])
                if mode=="failed":
                    failed.add(r["id"])
    by_label = {}
    for label, path in (("june_september",n/"mining/cases.json"),("october",d/"resume/qwen-ft/dev/cases.json"),("november_december",d/"resume/allfiles/cases.json")):
        cohort = json.loads(path.read_bytes())
        by_label[label] = dict(confirmed_changes=len(cohort),exact_head_with_workflow=sum(c["sha"] in shas for c in cohort),
                               exact_head_with_failed_workflow=sum("failure" in shas.get(c["sha"],()) for c in cohort))
    result=dict(repository="PostHog/posthog",workflow_id=2111770,workflow_path=".github/workflows/ci-frontend.yml",
                workflow_creation_date="2020-08-05",endpoint_cutoff_utc="2026-12-08T04:00:00Z",event="pull_request",
                public_query_results=details,census_distinct_ids=len(ids),failed_pr_run_ids=len(failed),
                previous_five_archives=len(old),intersection_with_previous=len(old & ids),union_including_previous=len(old | ids),
                linked_by_exact_sha=by_label,
                scope="One frontend workflow. The census includes public PR run metadata across all returned conclusions. Its oldest returned rows are constrained by GitHub availability. Each returned record captures the reported attempt number. File outcomes require separate replay.")
    args.out.write_text(json.dumps(result,indent=2)+"\n")


if __name__=="__main__":
    main()
