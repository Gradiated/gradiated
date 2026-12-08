"""Select unattempted pre-October failed Jest runs for additional fully replayed training labels."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode

from dependency import git


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("data", type=Path)
    parser.add_argument("repo", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--limit", type=int, default=128)
    args = parser.parse_args()
    data = args.data
    night = data / "night"
    args.out.mkdir(exist_ok=True, parents=True)
    cache = args.out / "metadata"
    cache.mkdir(exist_ok=True)
    def rows(path):
        return [json.loads(line) for line in path.read_text().splitlines()]
    history = json.loads((data / "resume/expanded/cohort.json").read_text())
    excluded = {r["branch"] for r in history}
    audit = json.loads((night / "branch-audit.json").read_text())["details"]
    excluded_prs = set(map(int, audit))
    for filename in ("forward-reserve.jsonl", "fixup-states.jsonl", "fresh-states.jsonl", "fresh-rollup.jsonl"):
        items = rows(night / filename)
        excluded.update(r["branch"] for r in items)
        excluded_prs.update(r["pr"] for r in items)
    attempted = set()
    for path in [*data.glob("exec_v2*jsonl"), *data.glob("resume/latest-*jsonl"), data / "resume/expanded/js6.jsonl"]:
        attempted.update(r["sha"] for r in rows(path))
    candidates = [r for r in rows(data / "js_states.jsonl") if r["src"] == "ci_jest_fail"
                  and r["sha"] not in attempted and r["branch"] not in excluded
                  and "2026-06-01" <= r["created"] < "2026-10-01"]
    candidates.sort(key=lambda r: hashlib.sha256(("training-expansion:" + r["sha"]).encode()).digest())
    distinct = {}
    for c in candidates:
        distinct.setdefault(c["branch"], c)
    def api(key, endpoint):
        filename = cache / (key + ".json")
        if filename.exists():
            return json.loads(filename.read_text())
        result = subprocess.run(["gh", "api", "repos/PostHog/posthog/" + endpoint], capture_output=True, timeout=60)
        if result.returncode:
            return None
        value = json.loads(result.stdout)
        filename.write_text(json.dumps(value))
        return value
    def resolve(r):
        sha = r["sha"]
        run = api("run-" + sha, "actions/runs/" + r["sid"].split(":")[1])
        if not run or run["head_sha"] != sha or (run.get("head_repository") or {}).get("full_name") != "PostHog/posthog":
            return
        prs = run["pull_requests"]
        if len(prs) == 1:
            pr, tip = prs[0]["number"], prs[0]["base"]["sha"]
        else:
            prs = api("pr-" + sha, "pulls?" + urlencode(dict(state="all", head="PostHog:" + r["branch"], per_page=60))) or []
            prs = [p for p in prs if p["created_at"] <= r["created"] and (not p["closed_at"] or p["closed_at"] >= r["created"])]
            if len(prs) != 1 or prs[0]["base"]["ref"] != "master":
                return
            pr = prs[0]["number"]
            tip = git(args.repo, "rev-list", "-1", "--first-parent", "--before=" + r["created"], "origin/master").decode().strip()
        if pr in excluded_prs or len(tip) != 40:
            return
        return dict(sha=sha, pr=pr, branch=r["branch"], created=r["created"], sid=r["sid"],
                    base_tip=tip, src="additional_training_ci")
    selected = {}
    with ThreadPoolExecutor(5) as pool:
        for record in pool.map(resolve, list(distinct.values())[:args.limit * 2]):
            if record:
                selected.setdefault(record["pr"], record)
    records = list(selected.values())[:args.limit]
    (args.out / "states.jsonl").write_text("".join(json.dumps(r) + "\n" for r in records))
    print("unattempted branches", len(distinct), "resolved distinct PRs", len(records), flush=True)


if __name__ == "__main__":
    main()
