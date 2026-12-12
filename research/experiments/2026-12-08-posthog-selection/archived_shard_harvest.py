"""Harvest bounded pre-June PR workflow runs with verified contrasting EE shard outcomes."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlencode

from weak_dense_corpus import historical_prs


def gh(args):
    p=subprocess.run(["gh","api",*args],capture_output=True,timeout=75)
    if p.returncode:raise RuntimeError("public metadata request failed: "+p.stderr.decode(errors="replace")[:200])
    return json.loads(p.stdout)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();d=a.data;n=d/"night";out=a.out;out.mkdir(exist_ok=True,parents=True)
    cache=out/"days";cache.mkdir(exist_ok=True);identity=out/"identities";identity.mkdir(exist_ok=True)
    first,last=dt.date(2026,4,1),dt.date(2026,5,31)
    days=[(first+dt.timedelta(days=i)).isoformat() for i in range((last-first).days+1)]
    def runs(day):
        dest=cache/(day+".json")
        if dest.exists():return json.loads(dest.read_text())
        rows=[]
        for page in range(1,5):
            query=urlencode(dict(event="pull_request",status="failure",created=day,per_page=100,page=page))
            new=gh(["repos/PostHog/posthog/actions/workflows/ci-frontend.yml/runs?"+query,"--jq",
                    '[.workflow_runs[] | {run:.id,sha:.head_sha,branch:.head_branch,suite:.check_suite_node_id,created:.created_at,repo:.head_repository.full_name,prs:[.pull_requests[]|.number]}]'])
            rows+=new
            if len(new)<100:break
        dest.write_text(json.dumps(rows));return rows
    with ThreadPoolExecutor(4) as exe:raw=[r for rows in exe.map(runs,days) for r in rows]
    blocked=historical_prs(n)
    branches={r["branch"] for r in json.loads((d/"resume/expanded/cohort.json").read_text())}
    branches.update(r["branch"] for r in json.loads((n/"branch-audit.json").read_text())["details"].values())
    for file in (n/"inverse-stress/states.jsonl",n/"reverse-fixes/states.jsonl",n/"training-expansion/states.jsonl"):
        for r in map(json.loads,file.open()):
            blocked.add(r["pr"])
            if r.get("branch"):branches.add(r["branch"])
    for r in json.loads((n/"weak-shards/cases.json").read_text()):
        blocked.add(r["pr"]);branches.add(r["branch"])
    candidates=[r for r in raw if r["repo"]=="PostHog/posthog" and r["branch"] not in branches and r["suite"] and not set(r["prs"])&blocked]
    stats=Counter(searched_days=len(days),failed_workflows=len(raw),identity_screened_runs=len(candidates))
    suites=out/"suites";suites.mkdir(exist_ok=True)
    def batch(rows):
        ids=[r["suite"] for r in rows]
        dest=suites/(hashlib.sha256(json.dumps(ids).encode()).hexdigest()+".json")
        if dest.exists():return json.loads(dest.read_text())
        query='query{nodes(ids:'+json.dumps(ids)+'){...on CheckSuite{id checkRuns(first:40){nodes{name conclusion}}}}}'
        nodes=gh(["graphql","-f","query="+query])["data"]["nodes"]
        ans={s["id"]:s["checkRuns"]["nodes"] for s in nodes if s}
        dest.write_text(json.dumps(ans));return ans
    jobs={}
    with ThreadPoolExecutor(3) as exe:
        for response in exe.map(batch,[candidates[k:k+45] for k in range(0,len(candidates),45)]):jobs.update(response)
    rows=[]
    for r in candidates:
        by={}
        for job in jobs.get(r["suite"],[]):
            m=re.fullmatch(r"Jest test \(EE - (\d+)\)",job["name"])
            if m:
                idx=int(m[1])
                by[idx]=job["conclusion"] if idx not in by else "DUPLICATE"
        if len(by)<2 or set(by)!=set(range(1,len(by)+1)) or set(by.values())!={"SUCCESS","FAILURE"}:continue
        row=dict(r,shard_count=len(by),failed=sorted(i for i,s in by.items() if s=="FAILURE"))
        rows.append(row)
    stats["unambiguous_shard_runs"]=len(rows)
    # Choose one run per branch before looking up its PR or trying to obtain its commit.
    bybranch={}
    for r in sorted(rows,key=lambda r:hashlib.sha256(("archived-shard-1/"+r["sha"]).encode()).digest()):bybranch.setdefault(r["branch"],r)
    stats["distinct_candidate_branches"]=len(bybranch)
    limited=list(bybranch.values())[:190]
    def identify(r):
        if len(r["prs"])==1:return r["prs"][0]
        dest=identity/(r["sha"]+".json")
        if dest.exists():return json.loads(dest.read_text())
        q=urlencode({"state":"all","head":"PostHog:"+r["branch"],"per_page":100})
        vals=gh(["repos/PostHog/posthog/pulls?"+q,"--jq","[.[]|{number,head:.head.ref,repo:.head.repo.full_name,created:.created_at,closed:.closed_at}]"])
        hits=[p for p in vals if p["repo"]=="PostHog/posthog" and p["head"]==r["branch"] and p["created"]<=r["created"] and (not p["closed"] or p["closed"]>=r["created"])]
        pr=hits[0]["number"] if len(hits)==1 else None
        dest.write_text(json.dumps(pr));return pr
    selected=[];seen=set()
    with ThreadPoolExecutor(4) as exe:
        for r,pr in zip(limited,exe.map(identify,limited),strict=True):
            if not pr or pr in blocked or pr in seen:continue
            seen.add(pr)
            if len(selected)<128:selected.append(dict(r,pr=pr))
    stats["registered_extra_prs"]=len(selected)
    (out/"states.jsonl").write_text("".join(json.dumps(r)+"\n" for r in selected))
    (out/"frame.json").write_text(json.dumps(dict(stats),indent=2))
    print(dict(stats),flush=True)


if __name__=="__main__":main()
