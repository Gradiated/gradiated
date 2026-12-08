"""Freeze historical observations on August 31 and reserve all September and October PRs."""
import argparse
import datetime as dt
import gzip
import json
from pathlib import Path

from temporal_split import link
from retrieve_history import references


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    args=parser.parse_args()
    n=args.data/"night"; temporal=n/"temporal"; dst=temporal/"night"
    sep=json.loads((temporal/"resume/qwen-ft/dev/cases.json").read_text())
    octs=json.loads((temporal/"resume/allfiles/cases.json").read_text())
    before=dt.datetime(2026,9,1,tzinfo=dt.timezone.utc).timestamp()
    branches={r["branch"] for r in sep+octs}
    banned=set()
    for f in (n/"run-metadata").glob("*.json"):
        row=json.loads(f.read_text())
        if not isinstance(row,dict) or row.get("branch") not in branches: continue
        mentions=list(row["prs"])
        hits=f.parent/("associated-"+row["sha"]+".json")
        if hits.exists(): mentions+=json.loads(hits.read_text())
        banned.update(r["number"] for r in mentions)
    coedit,confirmed=references(args.data)
    coedit=[r for r in coedit if r["ts"]<before and r["pr"] not in banned]
    confirmed=[r for r in confirmed if r["ts"]<before and r["branch"] not in branches]
    with gzip.open(dst/"references.json.gz","wt") as fp: json.dump([coedit,confirmed],fp)
    with gzip.open(n/"profile-history.jsonl.gz","rt") as fp:
        history=[r for r in map(json.loads,fp) if r["day"]<"2026-09-01" and r["branch"] not in branches]
    with gzip.open(dst/"history.jsonl.gz","wt") as fp:
        fp.writelines(json.dumps(r)+"\n" for r in history)
    print("coedits",len(coedit),"confirmed",len(confirmed),"history",len(history),"excluded PR identities",len(banned),flush=True)
    spec=json.loads((temporal/"gpu-input.json").read_text())
    for phase,shas in spec["shas"].items():
        for sha in shas:
            link(n/"slate"/spec["sources"][phase]/(sha+".npz"),dst/"slate"/phase/(sha+".npz"))
    link(dst/"choice/folds.json",dst/"slate/folds.json")


if __name__=="__main__":
    main()
