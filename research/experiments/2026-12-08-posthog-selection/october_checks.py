"""Look for check-run evidence of failed Jest jobs across providers in an independent PR frame."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

from dependency import CODE
from weak_dense_corpus import TEST, historical_prs


def order(value):
    return hashlib.sha256(("october-provider-checks/"+str(value)).encode()).digest()


def request(query):
    for attempt in range(4):
        proc=subprocess.run(["gh","api","graphql","-f","query="+query],capture_output=True,timeout=90)
        if proc.returncode==0: return json.loads(proc.stdout)["data"]
        time.sleep(2**attempt)
    raise RuntimeError("Could not retrieve GitHub check metadata")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("--prs",type=int,default=950)
    parser.add_argument("--limit",type=int,default=60)
    args=parser.parse_args()
    n=args.data/"night"; cache=n/"october-checks";cache.mkdir(exist_ok=True)
    branches={r["branch"] for r in json.loads((args.data/"resume/expanded/cohort.json").read_text())}
    excluded=historical_prs(n,include_fresh=False)
    excluded.update(r["pr"] for r in json.loads((n/"weak/cases.json").read_text()) if r.get("pr"))
    for name in ("fresh-states","fresh-rollup","fixup-states","forward-reserve","random-recent",
                 "repair-parents","october-replication","training-expansion/states"):
        for r in map(json.loads,(n/(name+".jsonl")).open()): branches.add(r["branch"]);excluded.add(r["pr"])
    frame=[]
    for f in sorted((n/"repair-metadata").glob("*.json")):
        for p in json.loads(f.read_text())["nodes"]:
            if p["number"] in excluded or p["headRefName"] in branches or p["baseRefName"]!="master": continue
            if (p["headRepository"] or {}).get("nameWithOwner")!="PostHog/posthog" or not p["mergeCommit"]: continue
            if p["commits"]["totalCount"]>len(p["commits"]["nodes"]): continue
            if not any(v["path"].startswith(("frontend/","products/")) and CODE.search(v["path"]) and not TEST.search(v["path"]) for v in p["files"]["nodes"]): continue
            frame.append(p)
    sample=sorted(frame,key=lambda p: order(p["number"]))[:args.prs]
    candidates={}
    for p in sample:
        for node in p["commits"]["nodes"]:
            sha=node["commit"]["oid"];date=node["commit"]["committedDate"]
            if not "2026-10-01"<=date<"2026-10-22": continue
            candidates.setdefault(sha,[]).append(dict(sha=sha,pr=p["number"],branch=p["headRefName"],
                base_tip=p["mergeCommit"]["parents"]["nodes"][0]["oid"],created=date,src="october_check_run"))
    candidates={s:rows[0] for s,rows in candidates.items() if len(rows)==1}
    def batch(shas):
        pending=[s for s in shas if not (cache/(s+".json")).is_file()]
        if not pending: return
        assert all(re.fullmatch(r"[a-f0-9]{40}",s) for s in pending)
        fields=" ".join('c%d:object(oid:"%s"){... on Commit{checkSuites(last:24){totalCount nodes{app{name} checkRuns(first:50,filterBy:{conclusions:[FAILURE]}){totalCount nodes{name}}}}}}'%(i,s) for i,s in enumerate(pending))
        result=request('query{repository(owner:"PostHog",name:"posthog"){'+fields+'}}')["repository"]
        for i,s in enumerate(pending):
            obj=result["c"+str(i)]
            suites=(obj or {}).get("checkSuites") or {}
            items=suites.get("nodes",[])
            checks=[v["name"] for suite in items for v in suite["checkRuns"]["nodes"]]
            known=bool(obj and len(items)==suites["totalCount"] and all(len(a["checkRuns"]["nodes"])==a["checkRuns"]["totalCount"] for a in items))
            row=dict(resolved=bool(obj),complete=known,suites=len(items),apps=sorted({(v["app"] or {}).get("name","unknown") for v in items}),
                     failing_names=checks,jest=[v for v in checks if re.search(r"\bjest\b",v,re.I)])
            tmp=cache/(s+".tmp");tmp.write_text(json.dumps(row));tmp.replace(cache/(s+".json"))
    ids=sorted(candidates)
    print("PR frame",len(frame),"sample",len(sample),"unique commits",len(ids),flush=True)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(batch,[ids[i:i+10] for i in range(0,len(ids),10)]))
    def complete(s):
        dest=cache/(s+".json"); old=json.loads(dest.read_text())
        if old["complete"] or not old["resolved"]: return
        apps=set(); names=set(); total=0; cursor=""
        for _ in range(50):
            fragment='checkSuites(first:100'+cursor+'){totalCount pageInfo{endCursor hasNextPage} nodes{id app{name} checkRuns(first:100,filterBy:{conclusions:[FAILURE]}){totalCount nodes{name}}}}'
            q='query{repository(owner:"PostHog",name:"posthog"){object(oid:"'+s+'"){... on Commit{'+fragment+'}}}}'
            suites=request(q)["repository"]["object"]["checkSuites"]
            for suite in suites["nodes"]:
                apps.add((suite["app"] or {}).get("name","unknown"))
                checks=suite["checkRuns"]; names.update(c["name"] for c in checks["nodes"])
                if checks["totalCount"]>len(checks["nodes"]): return
            total+=len(suites["nodes"])
            if not suites["pageInfo"]["hasNextPage"]:
                if total!=suites["totalCount"]: return
                result=dict(resolved=True,complete=True,suites=total,apps=sorted(apps),
                            failing_names=sorted(names),jest=sorted(v for v in names if re.search(r"\bjest\b",v,re.I)))
                tmp=dest.with_suffix(".tmp");tmp.write_text(json.dumps(result));tmp.replace(dest)
                return
            cursor=",after:"+json.dumps(suites["pageInfo"]["endCursor"])
    with ThreadPoolExecutor(4) as pool: list(pool.map(complete,ids))
    stats=Counter();apps=Counter();heads={}
    for sha,c in candidates.items():
        row=json.loads((cache/(sha+".json")).read_text())
        stats["objects"]+=int(row["resolved"]);stats["complete"]+=int(row["complete"]);stats["with_suites"]+=bool(row["suites"])
        apps.update(row["apps"])
        if row["jest"]:
            stats["jest_failed_heads"]+=1
            heads.setdefault(c["pr"],[]).append(c)
    chosen=[min(heads[p],key=lambda r:(r["created"],r["sha"])) for p in sorted(heads,key=order)[:args.limit]]
    raw="".join(json.dumps(dict(r,sid="check:"+r["sha"]))+"\n" for r in chosen)
    path=n/"october-check-states.jsonl"
    if path.exists(): assert path.read_text()==raw
    else: path.write_text(raw)
    result=dict(eligible_prs=len(frame),sampled_prs=len(sample),commits=len(ids),counts=dict(stats),
                commits_by_app=dict(apps),positive_check_prs=len(heads),sampled_heads=len(chosen),states_sha256=hashlib.sha256(raw.encode()).hexdigest())
    (n/"october-check-frame.json").write_text(json.dumps(result,indent=2))
    print(result,flush=True)


if __name__=="__main__":
    main()
