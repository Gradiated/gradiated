"""Find new branch-disjoint historical manifest PRs and previously reported Jest check failures."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re

from october_checks import request
from weak_dense_corpus import historical_prs


def order(value):
    return hashlib.sha256(("external-dependency-panel-v1/"+str(value)).encode()).digest()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.data/"night";out=a.out;cache=out/"checks";cache.mkdir(parents=True,exist_ok=True)
    protected=historical_prs(n);branches={v["branch"] for v in json.loads((n/"branch-audit.json").read_text())["details"].values()}
    branches.update(r["branch"] for r in json.loads((a.data/"resume/expanded/cohort.json").read_text()))
    for file in ("inverse-stress/states.jsonl","reverse-fixes/states.jsonl","training-expansion/states.jsonl","archived-shards/states.jsonl"):
        for r in map(json.loads,(n/file).open()):
            protected.add(int(r["pr"]))
            if r.get("branch"):branches.add(r["branch"])
    for file in ("weak/cases.json","weak-shards/cases.json","weak-large/cases.json"):
        if (n/file).is_file():
            for r in json.loads((n/file).read_text()):
                if r.get("pr"):protected.add(int(r["pr"]))
                if r.get("branch"):branches.add(r["branch"])
    prs={}
    for folder in ("repair-metadata","repair-followon-metadata"):
        for file in sorted((n/folder).glob("2026-*.json")):
            for pr in json.loads(file.read_text())["nodes"]:
                if pr["number"] in protected or pr["headRefName"] in branches or pr["baseRefName"]!="master":continue
                if (pr.get("headRepository") or {}).get("nameWithOwner")!="PostHog/posthog" or not pr.get("mergeCommit"):continue
                if pr["commits"]["totalCount"]!=len(pr["commits"]["nodes"]) or not pr["mergeCommit"]["parents"]["nodes"]:continue
                if not any(Path(v["path"]).name in {"package.json","pnpm-workspace.yaml","pnpm-lock.yaml"} for v in pr["files"]["nodes"]):continue
                prs[pr["number"]]=pr
    candidates=defaultdict(list)
    for num in sorted(prs,key=order):
        p=prs[num]
        for c in p["commits"]["nodes"]:
            sha=c["commit"]["oid"];date=c["commit"]["committedDate"]
            if not "2026-10-01"<=date<"2026-12-05":continue
            candidates[sha].append(dict(sha=sha,pr=num,branch=p["headRefName"],base_tip=p["mergeCommit"]["parents"]["nodes"][0]["oid"],
                                        created=date,sid="external-package:"+sha))
    heads={k:v[0] for k,v in candidates.items() if len(v)==1}
    selected=list(heads)[:1600]
    def batch(shas):
        pending=[s for s in shas if not (cache/(s+".json")).is_file()]
        if not pending:return
        assert all(re.fullmatch(r"[a-f0-9]{40}",s) for s in pending)
        fields=" ".join('c%d:object(oid:"%s"){... on Commit{checkSuites(last:24){totalCount nodes{checkRuns(first:50,filterBy:{conclusions:[FAILURE]}){totalCount nodes{name}}}}}}'%(i,s) for i,s in enumerate(pending))
        try:
            response=request('query{repository(owner:"PostHog",name:"posthog"){'+fields+'}}')["repository"]
        except RuntimeError:
            if len(pending)>1:
                middle=len(pending)//2
                batch(pending[:middle]);batch(pending[middle:])
                return
            (cache/(pending[0]+".json")).write_text(json.dumps(dict(jest=[],complete=False,unavailable=True)))
            return
        for i,s in enumerate(pending):
            row=(response["c"+str(i)] or {}).get("checkSuites",{})
            suites=row.get("nodes",[])
            checks=[v["name"] for t in suites for v in t["checkRuns"]["nodes"]]
            complete=bool(row and len(suites)==row["totalCount"] and all(len(t["checkRuns"]["nodes"])==t["checkRuns"]["totalCount"] for t in suites))
            jest=[v for v in checks if re.search(r"\bjest\b",v,re.I) and not re.search(r"pass|all checks",v,re.I)]
            (cache/(s+".json")).write_text(json.dumps(dict(jest=jest,complete=complete)))
    with ThreadPoolExecutor(3) as pool:list(pool.map(batch,[selected[i:i+10] for i in range(0,len(selected),10)]))
    states=[];seen=set();used_branches=set();positive=Counter();complete=0
    by=defaultdict(list);unavailable=0
    for s in selected:
        row=json.loads((cache/(s+".json")).read_text());complete+=row["complete"];unavailable+=row.get("unavailable",False)
        if row["jest"]:by[heads[s]["pr"]].append(heads[s]);positive["heads"]+=1
    for num in sorted(by,key=order):
        r=min(by[num],key=lambda v:order(v["sha"]))
        if r["branch"] in used_branches:continue
        states.append(dict(r,src="package_ci_failure"));seen.add(num);used_branches.add(r["branch"])
        if len(states)==18:break
    ci=len(states)
    if ci<12:
        for num in sorted({heads[s]["pr"] for s in selected}-seen,key=lambda k:order("supplement/"+str(k))):
            cand=[heads[s] for s in selected if heads[s]["pr"]==num]
            r=min(cand,key=lambda v:order(v["sha"]))
            if r["branch"] in used_branches:continue
            states.append(dict(r,src="package_uncertain_check"));seen.add(num);used_branches.add(r["branch"])
            if len(states)==ci+12:break
    assert not protected.intersection(seen) and not branches.intersection(used_branches)
    outfile=out/"states.jsonl";raw="".join(json.dumps(r)+"\n" for r in states)
    if outfile.exists():assert outfile.read_text()==raw
    else:outfile.write_text(raw)
    result=dict(metadata_prs=len(prs),unique_heads=len(heads),screened=len(selected),complete_check_metadata=complete,unavailable_check_metadata=unavailable,
                observed_failed_jest_heads=positive["heads"],observed_failed_jest_prs=len(by),ci_registered=ci,
                supplemental_registered=len(states)-ci,protected_prs=len(protected),protected_branches=len(branches),
                frame_sha256=hashlib.sha256(raw.encode()).hexdigest())
    (out/"frame.json").write_text(json.dumps(result,indent=2));print(result,flush=True)


if __name__=="__main__":main()
