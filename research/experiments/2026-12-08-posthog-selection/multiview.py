"""Combine two presentations of the same 596M checkpoint and an independently fit lexical tree."""
import argparse
import gzip
import json
from pathlib import Path
import time

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata
from portable import rank_counts,features

def main():
    p=argparse.ArgumentParser()
    p.add_argument("cases",type=Path)
    p.add_argument("standard",type=Path)
    p.add_argument("retrieved",type=Path)
    p.add_argument("tree",type=Path)
    p.add_argument("cache",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--config",type=Path,help="Use a frozen development decision and write blind ranks")
    p.add_argument("--inputs",type=Path,help="Build missing lexical features from these compact inputs")
    args=p.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    records=json.loads(args.cases.read_text())
    model=lgb.Booster(model_file=str(args.tree))
    configs=[(v,w) for v in (0.,.33,.67,1.) for w in (0.,.125,.25)]
    if args.config:
        configs=[tuple(json.loads(args.config.read_text())["chosen"])]
    found={c:[] for c in configs}
    for r in sorted(records,key=lambda e:e["sha"]):
        s=r["sha"]
        a,b=[json.loads((folder/(s+".json")).read_text()) for folder in (args.standard,args.retrieved)]
        assert a["paths"]==b["paths"] and len(a["paths"])==r["n_universe_run"]
        n=len(a["paths"])
        start=time.monotonic()
        q1,q2=(rankdata(record["scores"])/n for record in (a,b))
        cache=args.cache/(s+".npz")
        if cache.exists():
            with np.load(cache) as saved:
                x=saved["x"]
                assert saved["paths"].tolist()==a["paths"]
        else:
            with gzip.open(args.inputs/(s+".json.gz"),"rt") as fp: inp=json.load(fp)
            assert inp["paths"]==a["paths"]
            x=features(inp)
        tree=rankdata(model.predict(x,num_threads=2))/n
        for v,w in configs:
            score=(1-w)*((1-v)*q1+v*q2)+w*tree
            if args.config:
                seconds=(a["seconds"] if v<1 else 0)+(b["seconds"] if v>0 else 0)+time.monotonic()-start
                dst=args.out/(s+".json")
                dst.write_text(json.dumps(dict(sha=s,paths=a["paths"],scores=score.tolist(),seconds=seconds)))
            else:
                found[(v,w)].append(rank_counts(score,a["paths"],r["gold"],s))
    if not args.config:
        caught={c:(np.array(v)>0).sum(axis=0).tolist() for c,v in found.items()}
        selected=max(configs,key=lambda c:(caught[c][0],sum(caught[c][1:]),int(c[0] in (0.,1.)),-c[1],-c[0]))
        result=dict(chosen=selected,dev={str(k):v for k,v in caught.items()})
        (args.out/"selection.json").write_text(json.dumps(result,indent=2))
        print(json.dumps(result))
if __name__=="__main__":
    main()
