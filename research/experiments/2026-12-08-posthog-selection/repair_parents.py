"""Sample pre-repair PR commits independently of test failures found by the replay harness."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

from weak_dense_corpus import historical_prs, TEST
from dependency import CODE


REPAIR=re.compile(r"\b(?:fix(?:es|ed|ing)?|repair|stabiliz\w*|unbreak|resolve|address|make)\b.{0,65}\b(?:tests?|jest|failing ci|ci failures?)\b|\b(?:jest|tests?)\b.{0,40}\b(?:failures?|fix(?:es)?|flak(?:y|iness))\b",re.I)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("--limit",type=int,default=128)
    parser.add_argument("--follow-on",action="store_true",help="Reserve the later October 22 through December 3 panel")
    parser.add_argument("--batch",choices=("complete","remaining"),help="Partition follow-on dates using the frozen first frame")
    args=parser.parse_args()
    night=args.data/"night"
    stem="repair-followon" if args.follow_on else "repair"
    cache=night/(stem+"-metadata"); cache.mkdir(exist_ok=True,parents=True)
    forbidden=historical_prs(night,include_fresh=False)
    forbidden.update(r["pr"] for r in json.loads((night/"weak/cases.json").read_text()) if r.get("pr"))
    forbidden.update(r["pr"] for r in map(json.loads,(night/"training-expansion/states.jsonl").open()))
    branches={r["branch"] for r in json.loads((args.data/"resume/expanded/cohort.json").read_text())}
    for name in ("fresh-states","fresh-rollup","fixup-states","forward-reserve","random-recent","october-replication","training-expansion/states"):
        for r in map(json.loads,(night/(name+".jsonl")).open()):
            branches.add(r["branch"]); forbidden.add(r["pr"])
    if args.follow_on:
        for name in ("repair-parents","october-check-states"):
            for r in map(json.loads,(night/(name+".jsonl")).open()): branches.add(r["branch"]);forbidden.add(r["pr"])
    def day(date):
        rows=[]; after=""
        for page in range(25):
            dest=cache/f"{date}-{page}.json"
            if dest.exists():
                result=json.loads(dest.read_text())
            else:
                q='''query { search(type:ISSUE, query:"repo:PostHog/posthog is:pr is:merged merged:DATE", first:25 AFTER) {
                     issueCount pageInfo { endCursor hasNextPage } nodes { ... on PullRequest {
                     number mergedAt headRefName baseRefName headRepository { nameWithOwner }
                     mergeCommit { parents(first:1) { nodes { oid } } } files(first:100) { nodes { path } }
                     commits(first:40) { totalCount nodes { commit { oid committedDate messageHeadline parents(first:1) { nodes { oid } } } } }
                     } } } }'''.replace("DATE",date).replace(" AFTER",after)
                for attempt in range(5):
                    p=subprocess.run(["gh","api","graphql","-f","query="+q],capture_output=True,timeout=85)
                    if p.returncode==0:
                        result=json.loads(p.stdout)["data"]["search"]
                        if len(result["nodes"]) or not result["issueCount"]: break
                    time.sleep(2**attempt)
                else: raise RuntimeError("unavailable PR page "+str(dest.name))
                tmp=dest.with_suffix(".tmp"); tmp.write_text(json.dumps(result)); tmp.replace(dest)
            rows.extend(result["nodes"])
            if not result["pageInfo"]["hasNextPage"]:
                assert len(rows)==result["issueCount"]
                return rows
            after=",after:"+json.dumps(result["pageInfo"]["endCursor"])
        raise ValueError("sampling day exceeds search budget")
    start=dt.date(2026,10,22) if args.follow_on else dt.date(2026,10,2)
    days=43 if args.follow_on else 20
    dates=[str(start+dt.timedelta(days=i)) for i in range(days)]
    if args.batch:
        assert args.follow_on
        first=night/"repair-followon-first-frame.json"
        if args.batch=="complete":
            if first.exists(): dates=json.loads(first.read_text())["days"]
            else:
                materialized=[]
                for date in dates:
                    items=[json.loads(f.read_text()) for f in cache.glob(date+"-*.json")]
                    if items and any(not p["pageInfo"]["hasNextPage"] for p in items) and sum(len(p["nodes"]) for p in items)==items[0]["issueCount"]:
                        materialized.append(date)
                dates=materialized
        else:
            dates=[d for d in dates if d not in set(json.loads(first.read_text())["days"])]
            for r in map(json.loads,(night/"repair-followon-first-parents.jsonl").open()):
                branches.add(r["branch"]);forbidden.add(r["pr"])
        stem+="-first" if args.batch=="complete" else "-rest"
    with ThreadPoolExecutor(4) as pool:
        frame=[r for group in pool.map(day,dates) for r in group]
    seen=set(); eligible=[]
    for pr in frame:
        number=pr["number"]
        if number in seen: raise ValueError("duplicate PR across daily frames")
        seen.add(number)
        if number in forbidden or pr["headRefName"] in branches or pr["baseRefName"]!="master": continue
        if not pr["mergeCommit"] or (pr["headRepository"] or {}).get("nameWithOwner")!="PostHog/posthog": continue
        if not 2<=pr["commits"]["totalCount"]<=40: continue
        paths=[v["path"] for v in pr["files"]["nodes"]]
        if not any(p.startswith(("products/","frontend/")) and CODE.search(p) and not TEST.search(p) for p in paths): continue
        commits=[v["commit"] for v in pr["commits"]["nodes"]]
        earlier={}
        for c in commits:
            ps=c["parents"]["nodes"]
            parent=ps[0]["oid"] if ps else None
            if (parent in earlier and earlier[parent]["committedDate"]>="2026-10-01" and REPAIR.search(c["messageHeadline"])):
                eligible.append(dict(sid=f"repair:{number}:{parent}",sha=parent,base_tip=pr["mergeCommit"]["parents"]["nodes"][0]["oid"],
                                     branch=pr["headRefName"],pr=number,created=earlier[parent]["committedDate"],src="later_test_repair_parent" if args.follow_on else "october_test_repair_parent"))
                break
            earlier[c["oid"]]=c
    ordered=sorted(eligible,key=lambda v:hashlib.sha256((("repair-followon/" if args.follow_on else "repair-october/")+str(v["pr"])).encode()).digest())
    multiplicity=Counter(r["sha"] for r in eligible)
    # A shared parent cannot be attributed independently to either PR.
    ambiguous=sum(v for v in multiplicity.values() if v>1)
    chosen=[r for r in ordered if multiplicity[r["sha"]]==1][:args.limit]
    assert len({r["sha"] for r in chosen})==len(chosen)
    raw="".join(json.dumps(r)+"\n" for r in chosen)
    dest=night/(stem+"-parents.jsonl")
    if dest.exists(): assert dest.read_text()==raw
    else: dest.write_text(raw)
    result=dict(days=dates,merged=len(frame),eligible=len(eligible),ambiguous_parent_prs=ambiguous,chosen=len(chosen),states_sha256=hashlib.sha256(raw.encode()).hexdigest())
    (night/(stem+"-frame.json")).write_text(json.dumps(result,indent=2))
    print(result,flush=True)


if __name__=="__main__":
    main()
