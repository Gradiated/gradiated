"""Audit supplemental PRs against every earlier profile, supervised cohort and co-edit identity."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
from pathlib import Path
import subprocess

from weak_dense_corpus import historical_prs


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("panel",type=Path)
    a=parser.parse_args();n=a.data/"night";f=a.panel
    rd=lambda p:json.loads(p.read_bytes())
    rows=list(map(json.loads,(f/"states.jsonl").open()))
    if (f/"ci-supplement.jsonl").is_file():rows.extend(map(json.loads,(f/"ci-supplement.jsonl").open()))
    known=historical_prs(n);historical=rd(a.data/"resume/expanded/cohort.json")
    branches={r["branch"] for r in historical};heads={r["sha"] for r in historical}
    branches.update(r["branch"] for r in rd(n/"branch-audit.json")["details"].values())
    with gzip.open(n/"profile-history.jsonl.gz","rt") as fp:
        for r in map(json.loads,fp):branches.add(r["branch"]);heads.add(r["sha"])
    with gzip.open(n/"coedit-history.jsonl.gz","rt") as fp:known.update(r["pr"] for r in map(json.loads,fp))
    for path in ("weak/cases.json","weak-query/planned.json","weak-large/planned.json","weak-shards/cases.json"):
        for r in rd(n/path):
            if r.get("pr"):known.add(int(r["pr"]))
            if r.get("branch"):branches.add(r["branch"])
            heads.add(r["sha"])
    for path in ("inverse-stress/states.jsonl","reverse-fixes/states.jsonl","training-expansion/states.jsonl","archived-shards/states.jsonl"):
        for r in map(json.loads,(n/path).open()):
            known.add(int(r["pr"]))
            if r.get("branch"):branches.add(r["branch"])
            for key in ("sha","fixed","head"):
                if isinstance(r.get(key),str):heads.add(r[key])
    def check(r):
        pr=int(r["pr"]);s=r["sha"];dest=f/"identities"/(str(pr)+".json");dest.parent.mkdir(exist_ok=True)
        if not dest.is_file():
            q="""{repository(owner:"PostHog",name:"posthog"){pullRequest(number:%d){number headRefName
            headRepository{nameWithOwner} commits(first:100){totalCount nodes{commit{oid}}}}}}"""%pr
            resp=subprocess.run(["gh","api","graphql","-f","query="+q],capture_output=True,timeout=60)
            if resp.returncode:return s,dict(pr=pr,issues=["missing PR identity"])
            dest.write_text(json.dumps(json.loads(resp.stdout)["data"]["repository"]["pullRequest"]))
        meta=rd(dest);issues=[]
        if not meta:return s,dict(pr=pr,issues=["missing PR identity"])
        commit_list=meta["commits"];chain={v["commit"]["oid"] for v in commit_list["nodes"]}
        if len(chain)!=commit_list["totalCount"]:issues.append("incomplete PR commit chain")
        if (meta["headRepository"] or {}).get("nameWithOwner")!="PostHog/posthog":issues.append("unknown repository")
        if r["branch"]!=meta["headRefName"]:issues.append("branch alias changed")
        if pr in known:issues.append("historical PR")
        if {r["branch"],meta["headRefName"]}&branches:issues.append("historical branch")
        if (chain|{s})&heads:issues.append("historical commit")
        return s,dict(pr=pr,branch=r["branch"],head_currently_listed=s in chain,listed_commits=len(chain),issues=issues)
    with ThreadPoolExecutor(4) as pool:audit=dict(pool.map(check,rows))
    assert len(audit)==len(rows)
    out=dict(registered=len(rows),eligible=sum(not r["issues"] for r in audit.values()),details=audit)
    (f/"identity-audit.json").write_text(json.dumps(out,indent=2)+"\n")
    print(out["eligible"],"of",len(rows),"independent PRs",flush=True)


if __name__=="__main__":main()
