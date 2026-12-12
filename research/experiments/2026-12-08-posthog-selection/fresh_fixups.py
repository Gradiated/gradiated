"""Find new pre-fix commits using later test-only edits as a sampling signal."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
import sys
import time

root=Path(sys.argv[1])
night=root/"night"
cache=night/"fresh-fixup-metadata"
cache.mkdir(exist_ok=True)
start="2026-12-04T17:06:07Z"
end="2026-12-07T23:25:00Z"
suite=re.compile(r"\.(?:test|spec)\.[jt]sx?$")
def github(args):
    for attempt in range(4):
        try:
            return json.loads(subprocess.check_output(["gh","api",*args],stderr=subprocess.DEVNULL,timeout=60))
        except subprocess.SubprocessError:
            time.sleep(2**attempt)
    raise RuntimeError("GitHub metadata unavailable")
def call(key,args):
    file=cache/(key+".json")
    if not file.exists():
        file.write_text(json.dumps(github(args)))
    return json.loads(file.read_text())
prior=json.loads((root/"resume/expanded/cohort.json").read_text())
branches={r["branch"] for r in prior}
ids={int(b[2:]) for b in branches if re.fullmatch(r"pr\d+",b)}
for path in (night/"run-metadata").glob("*.json"):
    row=json.loads(path.read_text())
    ids.update(p["number"] for p in (row if isinstance(row,list) else row.get("prs",[])))
# Do not exclude CI-collected fresh PRs from the training decontamination set.
new_ci={r["pr"] for r in map(json.loads,(night/"fresh-states.jsonl").open())}
cursor=None
prs=[]
for page in range(20):
    after=(",after:"+json.dumps(cursor)) if cursor else ""
    query='''query { search(type:ISSUE,query:"repo:PostHog/posthog is:pr is:merged merged:2026-12-04..2026-12-07",first:50 AFTER) {
      pageInfo { endCursor hasNextPage } nodes { ... on PullRequest {
      number mergedAt headRefName headRepository { nameWithOwner } mergeCommit { parents(first:1) { nodes { oid } } }
      files(first:100) { nodes { path } } commits(first:40) { totalCount nodes { commit { oid committedDate parents(first:1) { nodes { oid } } } } }
    } } } }'''.replace(" AFTER",after)
    data=call(f"page-{page}",["graphql","-f","query="+query])
    found=data["data"]["search"]
    prs.extend(found["nodes"])
    if not found["pageInfo"]["hasNextPage"]: break
    cursor=found["pageInfo"]["endCursor"]
def discover(pr):
    if (pr["number"] in ids|new_ci or pr["headRefName"] in branches
            or not start<pr["mergedAt"]<=end or not pr.get("headRepository")
            or pr["headRepository"]["nameWithOwner"]!="PostHog/posthog" or not pr.get("mergeCommit")): return []
    commits=pr["commits"]
    if not 2<=commits["totalCount"]<=40: return []
    paths=[item["path"] for item in pr["files"]["nodes"]]
    if not any(suite.search(s) for s in paths) or not any(s.endswith((".ts",".tsx",".js",".jsx")) and not suite.search(s) for s in paths): return []
    by_sha={item["commit"]["oid"]:item["commit"] for item in commits["nodes"]}
    output=[]
    for item in reversed(commits["nodes"][1:]):
        c=item["commit"]
        before=c["parents"]["nodes"][0]["oid"]
        if before not in by_sha or not start<by_sha[before]["committedDate"]<=end: continue
        meta=call("commit-"+c["oid"],["repos/PostHog/posthog/commits/"+c["oid"]])
        files=meta["files"]
        tests=[f["filename"] for f in files if f["status"]=="modified" and f["deletions"]>0 and suite.search(f["filename"])]
        if not tests: continue
        pure=not any(f["filename"].endswith((".ts",".tsx",".js",".jsx",".py",".rs")) and not suite.search(f["filename"]) for f in files)
        output.append(dict(sid=f"prefixedit:{before}",sha=before,base_tip=pr["mergeCommit"]["parents"]["nodes"][0]["oid"],
                           branch=pr["headRefName"],pr=pr["number"],created=by_sha[before]["committedDate"],src="subsequent_test_edit",
                           sampled_tests=tests,pure=pure))
    return output
with ThreadPoolExecutor(7) as pool:
    rows=[row for seq in pool.map(discover,prs) for row in seq]
rows.sort(key=lambda r:(not r["pure"],r["created"],r["sha"]))
seen=set()
distinct=[]
for row in rows:
    if row["pr"] not in seen:
        seen.add(row["pr"])
        distinct.append(row)
(night/"fixup-states.jsonl").write_text("".join(json.dumps(r)+"\n" for r in distinct))
print("PRs queried",len(prs),"eligible pre-edit states",len(rows),"distinct PRs",len(seen),flush=True)
