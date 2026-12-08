"""Audit synthetic-source PR identities against the original and independent evaluation groups."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess


def main():
    p=argparse.ArgumentParser()
    for k in ("data","frame","out"):p.add_argument(k,type=Path)
    a=p.parse_args();n=a.data/"night";cache=a.out/"identities";cache.mkdir(exist_ok=True,parents=True)
    protected={r["branch"] for r in json.loads((a.data/"resume/expanded/cohort.json").read_text())}
    protected.update(r.get("branch") for r in json.loads((n/"branch-audit.json").read_text())["details"].values())
    def fetch(row):
        number=int(row["pr"]);dest=cache/f"{number}.json"
        if not dest.exists():
            result=subprocess.run(["gh","api",f"repos/PostHog/posthog/pulls/{number}","--jq",
                "{number,branch:.head.ref,repo:.head.repo.full_name,fix:.merge_commit_sha,merged:.merged_at}"],capture_output=True,timeout=45)
            if result.returncode:return number,False
            dest.write_bytes(result.stdout)
        meta=json.loads(dest.read_text())
        return number,bool(meta["repo"]=="PostHog/posthog" and meta["branch"] not in protected and meta["fix"]==row["sha"] and meta["merged"])
    with ThreadPoolExecutor(4) as pool:out=dict(pool.map(fetch,map(json.loads,a.frame.open())))
    (a.out/"qualified.json").write_text(json.dumps(out))
    print("identities",len(out),"eligible",sum(out.values()),flush=True)
if __name__=="__main__":main()
