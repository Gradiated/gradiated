"""Prespecify historical pre-repair heads from later commits that only amend existing Jest tests."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
from weak_dense_corpus import historical_prs,TEST

MENTION=re.compile(r"\b(?:tests?|specs?|jest|snapshots?|assertions?)\b",re.I)
ACTION=re.compile(r"\b(?:fix(?:es|ed|ing)?|adjust(?:ed)?|correct(?:ed)?|updat(?:e|ed|ing)|repair(?:ed)?|amend|stabili[sz]e|unbreak|handle|address)\b",re.I)


def frontend(path):
    return path.startswith("frontend/") or (path.startswith("products/") and "/frontend/" in path)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.data/"night";a.out.mkdir(exist_ok=True,parents=True)
    protected=historical_prs(n)|{int(v) for v in json.loads((n/"branch-audit.json").read_text())["details"]}
    branches={r["branch"] for r in json.loads((a.data/"resume/expanded/cohort.json").read_text())}
    branches.update(r.get("branch") for r in json.loads((n/"branch-audit.json").read_text())["details"].values())
    for name in ("training-expansion/states.jsonl","inverse-stress/qualified-states.jsonl","reverse-fixes/states.jsonl"):
        for r in map(json.loads,(n/name).open()):
            protected.add(r["pr"])
            if "branch" in r:branches.add(r["branch"])
    with gzip.open(n/"profile-history.jsonl.gz","rt") as fp:branches.update(r["branch"] for r in map(json.loads,fp))
    with gzip.open(n/"coedit-history.jsonl.gz","rt") as fp:protected.update(r["pr"] for r in map(json.loads,fp))
    frame={}
    for folder in ("repair-metadata","repair-followon-metadata"):
        for page in sorted((n/folder).glob("*.json")):
            for pr in json.loads(page.read_text())["nodes"]:
                frame[pr["number"]]=pr
    candidates={}
    for num,pr in frame.items():
        branch=pr["headRefName"]
        if num in protected or branch in branches or (pr.get("headRepository") or {}).get("nameWithOwner")!="PostHog/posthog" or pr["baseRefName"]!="master":continue
        if pr["commits"]["totalCount"]!=len(pr["commits"]["nodes"]) or not pr.get("mergeCommit") or not pr["mergeCommit"]["parents"]["nodes"]:continue
        paths=[f["path"] for f in pr["files"]["nodes"]]
        if not any(frontend(p) and re.search(r"\.[jt]sx?$",p) and not TEST.search(p) for p in paths):continue
        earlier={}
        for node in pr["commits"]["nodes"]:
            c=node["commit"];parent=c["parents"]["nodes"][0]["oid"] if c["parents"]["nodes"] else None
            if parent in earlier and ACTION.search(c["messageHeadline"]) and MENTION.search(c["messageHeadline"]) and earlier[parent]["committedDate"]>="2026-10-01":
                candidates.setdefault(num,[]).append((c["oid"],parent,earlier[parent]["committedDate"]))
            earlier[c["oid"]]=c
    ordered=sorted(candidates,key=lambda num:hashlib.sha256(("frontend-test-only-repairs/"+str(num)).encode()).digest())
    chosen=[];seen=set();summary=Counter();cached=a.out/"commit-files";cached.mkdir(exist_ok=True)
    for num in ordered:
        pr=frame[num]
        for fix,parent,day in candidates[num]:
            path=cached/(fix+".json")
            if not path.exists():
                raw=subprocess.run(["gh","api",f"repos/PostHog/posthog/commits/{fix}","--jq","[.files[]|{filename,status}]"],capture_output=True,timeout=60)
                if raw.returncode:raise RuntimeError("Historical commit-file metadata unavailable for "+fix)
                temp=path.with_suffix(".tmp");temp.write_bytes(raw.stdout);temp.replace(path)
            files=json.loads(path.read_text());summary["later_commits_checked"]+=1
            if not 1<=len(files)<=4 or not all(f["status"]=="modified" and frontend(f["filename"]) and TEST.search(f["filename"]) for f in files):continue
            if parent in seen:summary["ambiguous_parent"]+=1;continue
            seen.add(parent);chosen.append(dict(sid=f"frontend-repair:{num}:{parent}",sha=parent,pr=num,branch=pr["headRefName"],
                 base_tip=pr["mergeCommit"]["parents"]["nodes"][0]["oid"],created=day,src="frontend_test_only_repair_parent",sampled_tests=sorted(f["filename"] for f in files)))
            break
        if len(chosen)==48:break
    raw="".join(json.dumps(r)+"\n" for r in chosen);dest=n/"frontend-repair-parents.jsonl"
    if dest.exists():assert dest.read_text()==raw
    else:dest.write_text(raw)
    result=dict(merged_prs=len(frame),message_eligible_prs=len(ordered),chosen=len(chosen),states_sha256=hashlib.sha256(raw.encode()).hexdigest(),**summary)
    (a.out/"frame.json").write_text(json.dumps(result,indent=2));print(result,flush=True)

if __name__=="__main__":main()
