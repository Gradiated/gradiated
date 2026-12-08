"""Draw one early PR revision per recent merged frontend PR without using its CI status."""
import argparse
import hashlib
import json
from pathlib import Path
import re


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("--limit",type=int,default=32)
    args = parser.parse_args()
    night = args.data/"night"
    prior = json.loads((args.data/"resume/expanded/cohort.json").read_text())
    seen = {r["branch"] for r in prior}
    frame = {}
    cutoff = "2026-12-04T17:06:07Z"
    end = "2026-12-07T23:25:00Z"
    for file in sorted((night/"fresh-fixup-metadata").glob("page-*.json")):
        for pr in json.loads(file.read_text())["data"]["search"]["nodes"]:
            if pr["headRefName"] in seen or not (cutoff < pr["mergedAt"] <= end):
                continue
            if (pr.get("headRepository") or {}).get("nameWithOwner") != "PostHog/posthog" or not pr.get("mergeCommit"):
                continue
            frontend = [f["path"] for f in pr["files"]["nodes"] if
                        (f["path"].startswith(("frontend/","common/")) or "/frontend/" in f["path"]) and
                        re.search(r"\.[jt]sx?$",f["path"]) and not re.search(r"\.(test|spec)\.[jt]sx?$",f["path"])]
            if not frontend or not 1 <= pr["commits"]["totalCount"] <= 40:
                continue
            candidates=[c["commit"] for c in pr["commits"]["nodes"] if cutoff < c["commit"]["committedDate"] <= end]
            if not candidates:
                continue
            c=min(candidates,key=lambda x:(x["committedDate"],x["oid"]))
            frame[pr["number"]]=dict(sha=c["oid"],created=c["committedDate"],pr=pr["number"],branch=pr["headRefName"],
                                    base_tip=pr["mergeCommit"]["parents"]["nodes"][0]["oid"],sid="sample:"+c["oid"],
                                    src="random_recent_frontend",sampled_tests=[])
    ordered=sorted(frame.values(),key=lambda r:hashlib.sha256(("recent-unconditioned-v1:"+str(r["pr"])).encode()).digest())
    chosen=ordered[:args.limit]
    (night/"random-recent.jsonl").write_text("".join(json.dumps(r)+"\n" for r in chosen))
    (night/"random-frame.json").write_text(json.dumps(dict(frame_prs=len(frame),sample_size=len(chosen),
                       eligible_prs=sorted(frame),sampled_prs=[r["pr"] for r in chosen]),indent=2))
    print("eligible merged frontend PRs",len(frame),"selected",len(chosen),flush=True)


if __name__=="__main__":
    main()
