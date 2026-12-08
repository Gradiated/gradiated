"""Audit truncated historical check suites without revising the registered supplemental frame."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import threading

from october_checks import request
from package_panel_frame import order


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("night",type=Path)
    a=parser.parse_args();n=a.night;root=n/"package-panel";out=root/"paginated";out.mkdir(exist_ok=True)
    incomplete=[p.stem for p in (root/"checks").glob("*.json") if not json.loads(p.read_bytes())["complete"]]
    quota=1300;lock=threading.Lock()
    def resolve(s):
        nonlocal quota
        dest=out/(s+".json")
        if dest.exists():return
        names=set();cursor="";complete=False;resolved=False
        for _ in range(25):
            with lock:
                if quota<=0:break
                quota-=1
            q='query{repository(owner:"PostHog",name:"posthog"){object(oid:"'+s+'"){... on Commit{checkSuites(first:100'+cursor+'){totalCount pageInfo{endCursor hasNextPage} nodes{checkRuns(first:100,filterBy:{conclusions:[FAILURE]}){totalCount nodes{name}}}}}}}}'
            try:obj=request(q)["repository"]["object"]
            except RuntimeError:break
            if not obj:break
            resolved=True;page=obj["checkSuites"];truncated=False
            for suite in page["nodes"]:
                checks=suite["checkRuns"];names.update(v["name"] for v in checks["nodes"])
                truncated=truncated or checks["totalCount"]>len(checks["nodes"])
            if truncated:break
            info=page["pageInfo"]
            if not info["hasNextPage"]:complete=True;break
            cursor=",after:"+json.dumps(info["endCursor"])
        dest.write_text(json.dumps(dict(jest=sorted(v for v in names if re.search(r"\bjest\b",v,re.I) and not re.search(r"pass|all checks",v,re.I)),
                                        resolved=resolved,complete=complete)))
    with ThreadPoolExecutor(4) as pool:list(pool.map(resolve,sorted(incomplete,key=order)))
    rows={p.stem:json.loads(p.read_bytes()) for p in out.glob("*.json")}
    failed={s for s,v in rows.items() if v["jest"]};choices=defaultdict(list)
    existing=list(map(json.loads,(root/"states.jsonl").open()));used={r["pr"] for r in existing};branches={r["branch"] for r in existing}
    for folder in ("repair-metadata","repair-followon-metadata"):
        for p in sorted((n/folder).glob("2026-*.json")):
            for pr in json.loads(p.read_bytes())["nodes"]:
                if pr["number"] in used or pr["headRefName"] in branches:continue
                for item in pr["commits"]["nodes"]:
                    c=item["commit"];s=c["oid"]
                    if s in failed:
                        choices[s].append(dict(sid="package-check:"+s,sha=s,pr=pr["number"],branch=pr["headRefName"],
                                     created=c["committedDate"],base_tip=pr["mergeCommit"]["parents"]["nodes"][0]["oid"],src="package_ci_failure"))
    candidates=defaultdict(list)
    for s,record in choices.items():
        by_pr={r["pr"]:r for r in record}
        if len(by_pr)==1:
            r=next(iter(by_pr.values())); candidates[r["pr"]].append(r)
    final=[]
    for pr in sorted(candidates,key=order):
        r=min(candidates[pr],key=lambda v:order(v["sha"]))
        if r["branch"] in branches:continue
        final.append(r);branches.add(r["branch"])
        if len(final)==18:break
    raw="".join(json.dumps(r)+"\n" for r in final);dest=root/"ci-supplement.jsonl"
    if dest.exists():assert dest.read_text()==raw
    else:dest.write_text(raw)
    result=dict(truncated_or_unavailable=len(incomplete),resolved=sum(v["resolved"] for v in rows.values()),newly_complete=sum(v["complete"] for v in rows.values()),
                failed_jest_heads=len(failed),disjoint_ci_prs=len(final),new_requests=1300-quota)
    (root/"pagination-audit.json").write_text(json.dumps(result,indent=2));print(result,flush=True)


if __name__=="__main__":main()
