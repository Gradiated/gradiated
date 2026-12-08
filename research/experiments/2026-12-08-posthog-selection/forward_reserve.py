"""Resolve a previously unreplayed October–December CI reserve, separate from the newly dated cohort."""
from concurrent.futures import ThreadPoolExecutor
import glob
import json
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import urlencode

data=Path(sys.argv[1])
night=data/"night"
cache=night/"reserve-metadata"
cache.mkdir(exist_ok=True)
prior=json.loads((data/"resume/expanded/cohort.json").read_text())
branches={r["branch"] for r in prior}
ids={int(b[2:]) for b in branches if re.fullmatch("pr[0-9]+",b)}
for path in (night/"run-metadata").glob("*.json"):
    r=json.loads(path.read_text())
    if not isinstance(r,dict) or r.get("branch") not in branches: continue
    assoc=path.parent/("associated-"+r["sha"]+".json")
    ids.update(p["number"] for p in r["prs"]+(json.loads(assoc.read_text()) if assoc.exists() else []))
ids.update(r["pr"] for r in json.loads((night/"weak/cases.json").read_text()) if r.get("pr"))
for fn in ("fresh-states.jsonl","fixup-states.jsonl","fresh-rollup.jsonl"):
    path=night/fn
    if path.exists():
        for r in map(json.loads,path.open()):
            ids.add(r["pr"]); branches.add(r["branch"])
attempted=set()
for f in sorted(data.glob("exec_v2_tsel*.jsonl"))+sorted((data/"resume").glob("latest-*.jsonl"))+[data/"resume/expanded/js6.jsonl"]:
    attempted.update(r["sha"] for r in map(json.loads,f.open()))
candidates=[r for r in map(json.loads,(data/"js_states.jsonl").open()) if r["src"]=="ci_jest_fail"
            and r["sha"] not in attempted and r["branch"] not in branches and "2026-10-01"<=r["created"]<="2026-12-04T17:06:07Z"]
def gh(key,endpoint):
    dest=cache/(key+".json")
    if dest.exists(): return json.loads(dest.read_text())
    raw=subprocess.run(["gh","api",endpoint],capture_output=True,timeout=60)
    if raw.returncode: return None
    d=json.loads(raw.stdout)
    dest.write_text(json.dumps(d))
    return d
def resolve(r):
    s=r["sha"]
    run=gh("run-"+s,"repos/PostHog/posthog/actions/runs/"+r["sid"].split(":")[1])
    if not run or run.get("head_sha")!=s or (run.get("head_repository") or {}).get("full_name")!="PostHog/posthog": return None
    prs=run["pull_requests"]
    if prs:
        pr=prs[0]["number"]; base=prs[0]["base"]["sha"]
    else:
        matches=gh("assoc-"+s,"repos/PostHog/posthog/commits/"+s+"/pulls") or []
        matches=[p for p in matches if p["head"]["ref"]==r["branch"]]
        if not matches:
            matches=gh("headpr-"+s,"repos/PostHog/posthog/pulls?"+urlencode({"state":"all","head":"PostHog:"+r["branch"],"per_page":20})) or []
            matches=[p for p in matches if p["created_at"]<=r["created"] and (not p["closed_at"] or p["closed_at"]>=r["created"])]
        if len(matches)!=1: return None
        pr=matches[0]["number"]
        tip=gh("master-"+s,"repos/PostHog/posthog/commits?"+urlencode({"sha":"master","until":r["created"],"per_page":1})) or []
        if not tip: return None
        base=tip[0]["sha"]
    if pr in ids: return None
    info=gh("commit-"+s,"repos/PostHog/posthog/git/commits/"+s)
    if not info or info.get("sha")!=s: return None
    return dict(sid=r["sid"],sha=s,base_tip=base,pr=pr,branch=r["branch"],created=r["created"],src="reserved_ci_jest_fail")
with ThreadPoolExecutor(5) as pool:
    resolved=[v for v in pool.map(resolve,candidates) if v]
seen=set(); first=[]; remaining=[]
for r in sorted(resolved,key=lambda c:c["created"],reverse=True):
    (remaining if r["pr"] in seen else first).append(r)
    seen.add(r["pr"])
(night/"forward-reserve.jsonl").write_text("".join(json.dumps(r)+"\n" for r in first+remaining))
print("untouched post-training CI states",len(candidates),"resolved",len(resolved),"independent PRs",len(seen),flush=True)
