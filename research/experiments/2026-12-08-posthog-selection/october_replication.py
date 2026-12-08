"""Find independent post-training CI failures from a fixed, previously undercollected date range."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
import datetime as dt
import hashlib
import json
from pathlib import Path
import subprocess
import time
from urllib.parse import urlencode

from weak_dense_corpus import historical_prs


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("--limit",type=int,default=128)
    args=parser.parse_args()
    night=args.data/"night"
    cache=night/"october-metadata"
    cache.mkdir(exist_ok=True,parents=True)
    def fetch(key,cmd):
        dest=cache/(key+".json")
        if dest.exists():
            return json.loads(dest.read_text())
        for attempt in range(4):
            p=subprocess.run(["gh","api",*cmd],capture_output=True,timeout=75)
            if p.returncode==0:
                value=json.loads(p.stdout)
                temp=dest.with_suffix(".tmp")
                temp.write_text(json.dumps(value))
                temp.replace(dest)
                return value
            if b"HTTP 404" in p.stderr:
                return None
            time.sleep(2**attempt)
        raise RuntimeError("unavailable metadata "+key)
    def api(key,endpoint):
        return fetch(key,["repos/PostHog/posthog/"+endpoint])
    def day(d):
        runs=[]
        page=1
        while True:
            result=api(f"day-{d}-{page}",f"actions/workflows/ci-frontend.yml/runs?per_page=100&page={page}&created={d}&event=pull_request&status=failure")
            for r in result["workflow_runs"]:
                if (r.get("head_repository") or {}).get("full_name")=="PostHog/posthog":
                    runs.append(dict(sid="ci:"+str(r["id"]),sha=r["head_sha"],created=r["created_at"],branch=r["head_branch"],
                                     suite=r["check_suite_node_id"],prs=r["pull_requests"]))
            if len(result["workflow_runs"])<100:
                return runs
            if page>=10:
                raise RuntimeError("saturated daily failure frame")
            page+=1
    dates=[str(dt.date(2026,10,2)+dt.timedelta(days=i)) for i in range(20)]
    with ThreadPoolExecutor(4) as pool:
        runs=[r for group in pool.map(day,dates) for r in group]
    print("workflow failures",len(runs),flush=True)
    historical=json.loads((args.data/"resume/expanded/cohort.json").read_text())
    forbidden={r["branch"] for r in historical}
    excluded=historical_prs(night,include_fresh=False)
    excluded.update(r["pr"] for r in json.loads((night/"weak/cases.json").read_text()) if r.get("pr"))
    for name in ("fresh-states","fresh-rollup","fixup-states","forward-reserve","random-recent","training-expansion/states"):
        for r in map(json.loads,(night/(name+".jsonl")).open()):
            forbidden.add(r["branch"]); excluded.add(r["pr"])
    known={r["sha"] for f in [args.data/"js_states.jsonl",*args.data.glob("exec_v2*jsonl"),
                              *args.data.glob("resume/latest-*jsonl"),args.data/"resume/expanded/js6.jsonl"] for r in map(json.loads,f.open())}
    todo=[r for r in runs if r["branch"] not in forbidden and r["sha"] not in known]
    def get_jobs(rows):
        ids=[r["suite"] for r in rows]
        query="query { nodes(ids:%s) { ... on CheckSuite { id checkRuns(first:60,filterBy:{conclusions:[FAILURE]}) { totalCount nodes { name } } } } }"%json.dumps(ids)
        key="jobs-"+hashlib.sha256(query.encode()).hexdigest()[:20]
        result=fetch(key,["graphql","-f","query="+query])
        by={}
        for node in result["data"]["nodes"]:
            if node:
                c=node["checkRuns"]
                assert c["totalCount"]==len(c["nodes"])
                by[node["id"]]=[j["name"] for j in c["nodes"] if j["name"].startswith("Jest test (")]
        return [r for r in rows if by.get(r["suite"])]
    with ThreadPoolExecutor(3) as pool:
        jest=[r for group in pool.map(get_jobs,[todo[i:i+36] for i in range(0,len(todo),36)]) for r in group]
    print("new failed Jest heads",len(jest),"distinct branches",len({r["branch"] for r in jest}),flush=True)
    def resolve(r):
        refs=r["prs"]
        if len(refs)==1:
            pr,base=refs[0]["number"],refs[0]["base"]["sha"]
        else:
            prs=api("assoc-"+r["sha"],"commits/"+r["sha"]+"/pulls") or []
            same=[p for p in prs if p["head"]["ref"]==r["branch"]]
            if not same:
                key=hashlib.sha256(r["branch"].encode()).hexdigest()[:20]
                # Use SHA in the key because two non-overlapping PRs can reuse a branch name.
                same=api("ref-"+key+"-"+r["sha"],"pulls?"+urlencode(dict(state="all",head="PostHog:"+r["branch"],per_page=100))) or []
            same=[p for p in same if p["created_at"]<=r["created"] and (not p["closed_at"] or p["closed_at"]>=r["created"])]
            if len(same)!=1: return None
            pr=same[0]["number"]
            if pr in excluded: return None
            before=api("base-"+r["sha"],"commits?"+urlencode(dict(sha="master",until=r["created"],per_page=1))) or []
            if not before: return None
            base=before[0]["sha"]
        if pr in excluded: return None
        return dict(sid=r["sid"],sha=r["sha"],base_tip=base,pr=pr,branch=r["branch"],created=r["created"],src="october_unseen_ci_jest_fail")
    unique={r["sha"]:r for r in jest}
    with ThreadPoolExecutor(5) as pool:
        resolved=[r for r in pool.map(resolve,unique.values()) if r]
    by_pr={}
    for r in sorted(resolved,key=lambda x:(x["created"],x["sha"])):
        by_pr.setdefault(r["pr"],r)
    ordered=sorted(by_pr.values(),key=lambda x:hashlib.sha256(("october-ci-replication/"+str(x["pr"])).encode()).digest())
    chosen=ordered[:args.limit]
    dest=night/"october-replication.jsonl"
    raw="".join(json.dumps(r)+"\n" for r in chosen)
    if dest.exists(): assert dest.read_text()==raw
    else: dest.write_text(raw)
    frame=dict(days=dates,workflow_runs=len(runs),after_exclusions=len(todo),jest_failed_heads=len(unique),resolved_heads=len(resolved),
               resolved_distinct_prs=len(by_pr),sampled=len(chosen),states_sha256=hashlib.sha256(raw.encode()).hexdigest())
    (night/"october-frame.json").write_text(json.dumps(frame,indent=2))
    print(frame,flush=True)


if __name__=="__main__":
    main()
