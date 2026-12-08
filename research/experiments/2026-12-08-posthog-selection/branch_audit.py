"""Audit fresh PR identities without opening outcomes or model predictions."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
import sys
import time

root=Path(sys.argv[1])
night=root/"night"
prior=json.loads((root/"resume/expanded/cohort.json").read_text())
historic_shas={r["sha"] for r in prior}
historic_branches={r["branch"] for r in prior}
historic_ids={int(b[2:]) for b in historic_branches if re.fullmatch("pr[0-9]+",b)}
for path in (night/"run-metadata").glob("*.json"):
    row=json.loads(path.read_text())
    if not isinstance(row,dict) or row.get("branch") not in historic_branches: continue
    assoc=path.parent/("associated-"+row["sha"]+".json")
    historic_ids.update(p["number"] for p in row["prs"]+(json.loads(assoc.read_text()) if assoc.exists() else []))
states={}
for file in ("fresh-states.jsonl","fixup-states.jsonl","fresh-rollup.jsonl","forward-reserve.jsonl","random-recent.jsonl","october-replication.jsonl","repair-parents.jsonl","october-check-states.jsonl"):
    path=night/file
    if path.exists():
        for r in map(json.loads,path.open()):
            states.setdefault(r["pr"],[]).append(r)
cache=night/"pr-identity"
cache.mkdir(exist_ok=True)
def get(pr):
    dest=cache/f"{pr}.json"
    if not dest.exists():
        q="""query { repository(owner:"PostHog",name:"posthog") { pullRequest(number:%d) {
               number createdAt headRefName headRepository { nameWithOwner }
               commits(first:100) { totalCount nodes { commit { oid } } } } } }"""%pr
        for attempt in range(3):
            try:
                raw=subprocess.check_output(["gh","api","graphql","-f","query="+q],timeout=45,stderr=subprocess.DEVNULL)
                item=json.loads(raw)["data"]["repository"]["pullRequest"]
                if item: dest.write_text(json.dumps(item)); break
            except (subprocess.SubprocessError,ValueError,TypeError,KeyError):
                time.sleep(2**attempt)
    if not dest.exists(): return pr,dict(eligible=False,reason="unresolved PR identity")
    meta=json.loads(dest.read_text())
    commits={r["commit"]["oid"] for r in meta["commits"]["nodes"]}
    refs={r["branch"] for r in states[pr]}
    all_heads={r["sha"] for r in states[pr]}
    issue=[]
    if pr in historic_ids: issue.append("historical PR ID")
    if (refs|{meta["headRefName"]}) & historic_branches: issue.append("historical branch")
    if (commits|all_heads) & historic_shas: issue.append("shared training or evaluation commit")
    if refs!={meta["headRefName"]}: issue.append("branch identity changed")
    if not meta["headRepository"] or meta["headRepository"]["nameWithOwner"]!="PostHog/posthog": issue.append("uncertain head repository")
    return pr,dict(eligible=not issue,reasons=issue,created=meta["createdAt"],branch=meta["headRefName"],
                   created_after_previous_holdout=meta["createdAt"]>"2026-12-04T17:06:07Z",
                   all_current_commits_inspected=len(commits)==meta["commits"]["totalCount"],
                   manifest_heads_in_current_pr=len(all_heads & commits),manifest_heads=len(all_heads))
with ThreadPoolExecutor(5) as pool:
    records=dict(pool.map(get,sorted(states)))
report=dict(prs=len(records),historical_commits=len(historic_shas),historical_branch_names=len(historic_branches),
            verified_historical_pr_ids=len(historic_ids),eligible=sum(r["eligible"] for r in records.values()),
            created_after_cutoff=sum(r.get("created_after_previous_holdout",False) for r in records.values()),details=records)
(night/"branch-audit.json").write_text(json.dumps(report,indent=2))
print({k:v for k,v in report.items() if k!="details"},flush=True)
