"""Fit an extra history expert against the complete existing portfolio ranking."""
import argparse
import json
from pathlib import Path
import zlib
import numpy as np
from scipy.stats import rankdata
from portfolio import nested

WEIGHTS=(0.,.0625,.125,.25,.375,.5,.75,1.)


def make(row,baseline,extra):
    sha=row["sha"];first=json.loads((baseline/(sha+".json")).read_text());second=json.loads((extra/(sha+".json")).read_text())
    assert first["paths"]==second["paths"] and len(first["paths"])==row["n_universe_run"]
    paths=np.asarray(first["paths"]);n=len(paths);k=max(1,int(n*.01));tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n)
    a=1/(k+rankdata(-np.asarray(first["scores"])));b=1/(k+rankdata(-np.asarray(second["scores"])))
    order=[np.lexsort((tie,-((1-w)*a+w*b))) for w in WEIGHTS]
    return dict(c=row,paths=paths,order=order,y=np.isin(paths,row.get("gold",[])),ks=[max(1,int(n*f)) for f in (.01,.05,.10)])


def select(row,config):
    return nested(row["order"][config[0]],row["order"][config[1]],row["ks"][0])


def fit(rows):
    scores=np.zeros((len(WEIGHTS),3),dtype=int)
    for r in rows:
        k=r["ks"][0]
        for j,o in enumerate(r["order"]):
            y=r["y"][o];s=y[:k].sum();scores[j]+=(s>0,s,y[:r["ks"][1]].any())
    prefix=max(range(len(WEIGHTS)),key=lambda i:tuple(scores[i]))
    tail=np.zeros((len(WEIGHTS),4),dtype=int)
    for r in rows:
        for i in range(len(WEIGHTS)):
            y=r["y"][select(r,(prefix,i))]
            vals=[y[:k].sum() for k in r["ks"][1:]]
            tail[i]+=(vals[0]>0,vals[0],vals[1]>0,vals[1])
    return prefix,max(range(len(WEIGHTS)),key=lambda i:tuple(tail[i]))


def report(rows,setup,dest):
    dest.mkdir(exist_ok=True,parents=True);counts=[]
    for r in rows:
        sha=r["c"]["sha"];order=select(r,setup(sha));selected=r["y"][order]
        counts.append([int(selected[:k].sum()) for k in r["ks"]])
        tmp=dest/(sha+".tmp");tmp.write_text(json.dumps(dict(sha=sha,n=len(order),paths=r["paths"][order[:r["ks"][-1]]].tolist(),seconds=0,latency_measured=False)));tmp.replace(dest/(sha+".json"))
    a=np.asarray(counts)
    return dict(changes=len(rows),caught=(a>0).sum(axis=0).tolist(),files=a.sum(axis=0).tolist()) if len(rows) else dict(changes=0)


def main():
    parser=argparse.ArgumentParser()
    for arg in ("data","out"):parser.add_argument(arg,type=Path)
    parser.add_argument("--fresh",type=Path);args=parser.parse_args();n=args.data/"night";out=args.out;out.mkdir(exist_ok=True,parents=True)
    if args.fresh:
        stable=json.loads((out/"decision.json").read_text())["weight_indices"]
        baseline=args.fresh/"portfolio-replay-only-full/fresh";extra=args.fresh/"bag-cochange"
        dest=args.fresh/"cochange-portfolio";cases=json.loads((args.fresh/"blind-cases.json").read_text())
        rows=[make(r,baseline,extra) for r in cases if not (dest/(r["sha"]+".json")).exists() and all((f/(r["sha"]+".json")).exists() for f in (baseline,extra))]
        report(rows,lambda _:stable,dest);return
    stages=dict(train=n/"mining",dev=args.data/"resume/qwen-ft/dev",retro=args.data/"resume/allfiles")
    groups={k:[make(r,n/"portfolio-replay-only-full"/k,n/"bag-cochange"/k) for r in json.loads((f/"cases.json").read_text())] for k,f in stages.items()}
    mapping=json.loads((n/"choice/folds.json").read_text());train=groups["train"]
    folds={i:fit([r for r in train if mapping[r["c"]["sha"]]!=i]) for i in range(3)};stable=fit(train)
    d=dict(weight_indices=stable,prefix=WEIGHTS[stable[0]],continuation=WEIGHTS[stable[1]])
    (out/"decision.json").write_text(json.dumps(d,indent=2))
    results={k:report(rows,(lambda s:folds[mapping[s]]) if k=="train" else (lambda _:stable),out/k) for k,rows in groups.items()}
    (out/"metrics.json").write_text(json.dumps(dict(**d,results=results),indent=2));print(d,results,flush=True)
if __name__=="__main__":main()
