"""Resolve historical PR bases and exclude PR/branch overlap before running replay."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import urlencode

parser = argparse.ArgumentParser()
parser.add_argument("data", type=Path)
args = parser.parse_args()
root = args.data
night = root / "night"
cache = night / "run-metadata"
cache.mkdir(exist_ok=True)
def metadata(run):
    assert str(run).isdigit()
    path = cache / f"{run}.json"
    if path.exists():
        return json.loads(path.read_text())
    for attempt in range(3):
        try:
            raw = subprocess.check_output(["gh", "api", f"repos/PostHog/posthog/actions/runs/{run}"], timeout=45)
            result = json.loads(raw)
            row = {"branch":result["head_branch"], "sha":result["head_sha"], "repository":result["head_repository"]["full_name"],
                   "prs":[{"number":p["number"], "base":p["base"]["sha"]} for p in result["pull_requests"]]}
            path.write_text(json.dumps(row))
            return row
        except (TypeError, KeyError, subprocess.SubprocessError):
            time.sleep(2**attempt)
    return {}
def associated(row):
    if row.get("prs") or not row.get("sha"):
        return row.get("prs", [])
    sha = row["sha"]
    path = cache / f"associated-{sha}.json"
    try:
        if not path.exists():
            raw = subprocess.check_output(["gh","api",f"repos/PostHog/posthog/commits/{sha}/pulls"],timeout=35)
            matches = [{"number":p["number"]} for p in json.loads(raw) if p["head"]["ref"] == row["branch"]]
            path.write_text(json.dumps(matches))
        return json.loads(path.read_text())
    except subprocess.SubprocessError:
        return []
prior = json.loads((root / "resume/expanded/cohort.json").read_text())
branches = {r["branch"] for r in prior}
ids = {int(r["branch"][2:]) for r in prior if re.fullmatch(r"pr[0-9]+",r["branch"])}
historical = sorted({r["sid"].split(":")[1] for r in prior if r["sid"].startswith("ci:")})
with ThreadPoolExecutor(8) as pool:
    old = list(pool.map(metadata,historical))
with ThreadPoolExecutor(8) as pool:
    for prs in pool.map(associated,old):
        ids.update(p["number"] for p in prs)
print("historical metadata",sum(bool(r) for r in old),len(old),"PR IDs",len(ids),flush=True)
rows = []
for r in map(json.loads,(night/"new_fe.jsonl").open()):
    if r["created"] <= "2026-12-04T17:06:07Z" or r["branch"] in branches or not any(j.startswith("Jest test") for j in r["failed_jobs"]):
        continue
    info=metadata(r["run"])
    if info.get("repository") != "PostHog/posthog" or not associated(info) or info["sha"] != r["sha"]:
        print("unresolved",r["run"],flush=True)
        continue
    pr=associated(info)[0].copy()
    if "base" not in pr:
        # Associated PR metadata describes its current base. Recover master at run creation.
        query=urlencode({"sha":"master","until":r["created"],"per_page":1})
        tip=json.loads(subprocess.check_output(["gh","api","repos/PostHog/posthog/commits?"+query],timeout=45))[0]
        pr["base"]=tip["sha"]
    if pr["number"] not in ids:
        rows.append(dict(sid=f"ci:{r['run']}",sha=r["sha"],base_tip=pr["base"],branch=r["branch"],
                         pr=pr["number"],created=r["created"],src="ci_jest_fail"))
newest = {}
for r in sorted(rows,key=lambda r:r["created"],reverse=True):
    newest.setdefault(r["pr"],r["sha"])
rows.sort(key=lambda r:r["sha"] != newest[r["pr"]])
(night/"fresh-states.jsonl").write_text("".join(json.dumps(r)+"\n" for r in rows))
print("eligible",len(rows),len(newest),"distinct PRs",flush=True)
