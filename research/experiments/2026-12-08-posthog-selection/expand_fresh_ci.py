"""Audit failed Jest checks across all workflows on recent merged PR commits."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
import sys
import time

data=Path(sys.argv[1])
night=data/"night"
cache=night/"rollup-cache"
cache.mkdir(exist_ok=True)
excluded={r["branch"] for r in json.loads((data/"resume/expanded/cohort.json").read_text())}
excluded_pr=set()
for path in (night/"run-metadata").glob("*.json"):
    r=json.loads(path.read_text())
    if not isinstance(r,dict) or r.get("branch") not in excluded: continue
    a=path.parent/("associated-"+r["sha"]+".json")
    excluded_pr.update(p["number"] for p in r["prs"]+(json.loads(a.read_text()) if a.exists() else []))
old={r["sha"] for r in map(json.loads,(night/"fresh-states.jsonl").open())}
states={}
for file in sorted((night/"fresh-fixup-metadata").glob("page-*.json")):
    for p in json.loads(file.read_text())["data"]["search"]["nodes"]:
        if p["number"] in excluded_pr or p["headRefName"] in excluded or not p.get("headRepository") or p["headRepository"]["nameWithOwner"]!="PostHog/posthog" or not p.get("mergeCommit"): continue
        if not any(f["path"].endswith((".ts",".tsx",".js",".jsx")) and ("frontend/" in f["path"] or f["path"].startswith("common/")) for f in p["files"]["nodes"]): continue
        for c in p["commits"]["nodes"]:
            sha=c["commit"]["oid"]
            day=c["commit"]["committedDate"]
            if "2026-12-04T17:06:07Z"<day<="2026-12-07T23:25:00Z":
                states[sha]=dict(sid="check:"+sha,sha=sha,base_tip=p["mergeCommit"]["parents"]["nodes"][0]["oid"],
                                 branch=p["headRefName"],pr=p["number"],created=day,src="ci_jest_fail",discovery="check_rollup")
def check_batch(batch):
    todo=[sha for sha in batch if not (cache/(sha+".json")).exists()]
    if not todo: return
    assert all(re.fullmatch("[0-9a-f]{40}",s) for s in todo)
    fields=" ".join('c%d:object(expression:"%s"){... on Commit {checkSuites(last:100){totalCount nodes{checkRuns(first:30,filterBy:{conclusions:[FAILURE]}){nodes{name}}}}}}'%(i,s) for i,s in enumerate(todo))
    query='query{repository(owner:"PostHog",name:"posthog"){'+fields+'}}'
    for attempt in range(3):
        try:
            raw=subprocess.check_output(["gh","api","graphql","-f","query="+query],timeout=90,stderr=subprocess.DEVNULL)
            data=json.loads(raw)["data"]["repository"]
            for i,sha in enumerate(todo):
                item=data["c"+str(i)]
                if not item: continue
                suites=item["checkSuites"]
                names=[c["name"] for s in suites["nodes"] for c in s["checkRuns"]["nodes"]]
                (cache/(sha+".json")).write_text(json.dumps({"suites":suites["totalCount"],"all_suites":suites["totalCount"]<=100,
                                                             "jest":[s for s in names if s.startswith("Jest test")]}))
            return
        except (subprocess.SubprocessError,KeyError,ValueError,TypeError):
            time.sleep(2**attempt)
    print("unresolved batch",todo[0][:10],len(todo),flush=True)
seq=sorted(states)
with ThreadPoolExecutor(3) as pool:
    list(pool.map(check_batch,[seq[i:i+5] for i in range(0,len(seq),5)]))
def complete_suites(sha):
    path=cache/(sha+".json")
    before=json.loads(path.read_text()) if path.exists() else {}
    if before.get("all_suites"): return
    names=set(before.get("jest",[]))
    cursor=None
    for page in range(50):
        after=",after:"+json.dumps(cursor) if cursor else ""
        query=('query{repository(owner:"PostHog",name:"posthog"){object(expression:"'+sha+
               '"){... on Commit{checkSuites(first:25'+after+
               '){totalCount pageInfo{hasNextPage endCursor} nodes{checkRuns(first:50,filterBy:{conclusions:[FAILURE]}){nodes{name}}}}}}}}')
        for attempt in range(3):
            try:
                raw=subprocess.check_output(["gh","api","graphql","-f","query="+query],timeout=45,stderr=subprocess.DEVNULL)
                suites=json.loads(raw)["data"]["repository"]["object"]["checkSuites"]
                break
            except (subprocess.SubprocessError,KeyError,ValueError,TypeError):
                if attempt==2: return
                time.sleep(2**attempt)
        for suite in suites["nodes"]:
            names.update(c["name"] for c in suite["checkRuns"]["nodes"] if c["name"].startswith("Jest test"))
        if not suites["pageInfo"]["hasNextPage"]:
            path.write_text(json.dumps({"suites":suites["totalCount"],"all_suites":True,"jest":sorted(names)}))
            return
        cursor=suites["pageInfo"]["endCursor"]
with ThreadPoolExecutor(4) as pool:
    list(pool.map(complete_suites,seq))
eligible=[]
for s,r in states.items():
    f=cache/(s+".json")
    if f.exists() and json.loads(f.read_text())["jest"]: eligible.append(r)
seen_pr=set()
new=[]
for row in sorted(eligible,key=lambda r:r["created"],reverse=True):
    if row["sha"] in old: continue
    new.append(row)
    seen_pr.add(row["pr"])
(night/"fresh-rollup.jsonl").write_text("".join(json.dumps(r)+"\n" for r in new))
print("PR commits",len(states),"retrieved",len(list(cache.glob("*.json"))),"CI Jest failures",len(eligible),
      "new states",len(new),"new states' PRs",len(seen_pr),flush=True)
