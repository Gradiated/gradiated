"""Combine complete-file embedding scores and graph ranks using an earlier frozen decision."""
import argparse
import gzip
import json
from pathlib import Path
import numpy as np
from scipy.stats import rankdata


def main():
    parser=argparse.ArgumentParser()
    for arg in ("corpus","decision","scores","graph","out"):
        parser.add_argument(arg,type=Path)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    epoch,view,w=json.loads(args.decision.read_text())["selected"]
    base=args.scores/(f"fold--1/epoch-{epoch}" if epoch else "raw")/"fresh"
    for f in sorted(base.glob("*.npz")):
        sha=f.stem
        dest=args.out/(sha+".json")
        if dest.exists() or not (args.graph/dest.name).exists():
            continue
        with gzip.open(args.corpus/"fresh"/(sha+".json.gz"),"rt") as fp:
            paths=json.load(fp)["paths"]
        graph=json.loads((args.graph/dest.name).read_text())
        assert graph["paths"]==paths and graph["sha"]==sha
        with np.load(f) as raw:
            v=raw["values"]
        assert v.shape==(len(paths),3) and np.isfinite(v).all()
        dense={"global":v[:,0],"max":v[:,1],"top3":v[:,2],"global_top3":.5*(v[:,0]+v[:,2])}[view]
        k=max(1,int(.01*len(paths)))
        rank=(1-w)/(k+rankdata(-np.asarray(graph["scores"])))+w/(k+rankdata(-dense))
        tmp=dest.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(sha=sha,paths=paths,scores=rank.tolist(),seconds=0,latency_measured=False)))
        tmp.replace(dest)


if __name__=="__main__":
    main()
