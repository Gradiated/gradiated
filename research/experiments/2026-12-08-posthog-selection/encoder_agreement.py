"""Measure whether independent semantic encoders agree on failures overlooked by the portfolio."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata


def read(p):
    return json.loads(p.read_bytes())


def evaluate(data, original, horizon):
    n=data/"night"
    roots={"train":n/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    names=("failure-focused","qwen-retrieval","codet5-retrieval")
    dirs=[original/"remote/hard-queries"/(horizon+"-failure-focused"),
          original/"remote/alternate-encoders/qwen"/horizon, original/"remote/alternate-encoders/codet5"/horizon]
    stock_dirs=[n/"raw/nomic" if horizon=="temporal" else original/"remote/dense/rank/nomic",
                original/"remote/alternate-encoders/qwen"/(horizon+"-raw"),
                original/"remote/alternate-encoders/codet5"/(horizon+"-raw")]
    decisions=[read(n/("query-eval-"+name)/"decision.json")["standalone"] for name in names]
    folds=read(n/"choice/folds.json")
    grid=[("baseline",0)]+[(s,w) for w in (.125,.25,.375,.5) for s in ("qwen","mean","median")]
    samples={}
    for phase,root in roots.items():
        rows=[]
        for c in read(root/"cases.json"):
            sha=c["sha"]
            paths=read(n/"mix-coverage-cpu"/phase/(sha+".json"))["paths"]
            length=len(paths);k=max(1,int(.01*length))
            base=read(n/"portfolio-failure-focused"/phase/(sha+".json"))["paths"]
            index={p:i for i,p in enumerate(paths)}
            prior=np.zeros(length)
            indices=[index[p] for p in base]
            prior[indices]=1/(k+np.arange(1,len(indices)+1))
            semantic=[]
            for (epoch,view,w),source,stock in zip(decisions,dirs,stock_dirs,strict=True):
                assert w==1
                fold=folds[sha] if phase=="train" else -1
                src=source/f"fold-{fold}"/f"epoch-{epoch}" if epoch else stock/"raw"
                with np.load(src/phase/(sha+".npz")) as f:v=f["values"]
                assert v.shape==(length,3) and np.isfinite(v).all()
                dense={"global":v[:,0],"max":v[:,1],"top3":v[:,2],"global_top3":.5*(v[:,0]+v[:,2])}[view]
                semantic.append(1/(k+rankdata(-dense)))
            signals=dict(baseline=prior,qwen=semantic[1],mean=np.mean(semantic,axis=0),median=np.median(semantic,axis=0))
            tie=np.random.default_rng(zlib.crc32(sha.encode())).random(length)
            gold=np.isin(paths,c["gold"])
            cuts=np.maximum(1,(np.array([.01,.05,.1])*length).astype(int))
            results=np.stack([np.cumsum(gold[np.lexsort((tie,-((1-w)*prior+w*signals[m])))])[cuts-1] for m,w in grid])
            rows.append((sha,results))
        samples[phase]=rows
    def aggregate(rows):
        counts=np.stack([a for _,a in rows])
        return (counts>0).sum(axis=0),counts.sum(axis=0)
    def choose(rows):
        caught,files=aggregate(rows)
        return max(range(len(grid)),key=lambda i:(caught[i,0],files[i,0],caught[i,1],-grid[i][1]))
    def metrics(rows,index):
        caught,files=aggregate(rows)
        return dict(changes=len(rows),caught=caught[index].tolist(),files=files[index].tolist())
    train=samples["train"]
    selected=choose(train);oof=[]
    for fold in range(3):
        choice=choose([(s,a) for s,a in train if folds[s]!=fold])
        oof.extend([(s,a[choice:choice+1]) for s,a in train if folds[s]==fold])
    report=dict(recipes=grid,semantic_views=dict(zip(names,decisions)),selected=grid[selected],
                cross_fitted=metrics(oof,0),parameters_sum=sum(read(p/"fold--1/completed.json")["parameters"] for p in dirs))
    assert report["parameters_sum"]<1_000_000_000
    for phase in ("dev","retro"):
        report[phase]={"baseline":metrics(samples[phase],0),"selected":metrics(samples[phase],selected)}
        stored=read(n/"portfolio-failure-focused/metrics.json")["results"][phase]
        assert report[phase]["baseline"]==stored
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args();n=args.data/"night"
    result={name:evaluate(d,n,name) for name,d in (("temporal",n/"temporal"),("full",args.data))}
    sep=result["temporal"]["dev"];a=sep["selected"]["caught"];b=sep["baseline"]["caught"]
    result["fresh_advance"]=a[0]>b[0] and a[1]>=b[1]-1
    args.out.write_text(json.dumps(result,indent=2)+"\n")
    print({k:v.get("dev") if isinstance(v,dict) else v for k,v in result.items()},flush=True)


if __name__=="__main__":main()
