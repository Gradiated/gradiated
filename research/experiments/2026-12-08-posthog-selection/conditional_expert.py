"""Route one whole PR to a fixed ranking with a regularized one-split policy."""
import argparse
import itertools
import json
from pathlib import Path
import zlib

import numpy as np

EXPERTS=("portfolio-failure-focused","portfolio-initialized","portfolio-replay-only","mix-coverage-cpu")


def inputs(data,phase):
    n=data/"night"
    roots={"train":n/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    rows=[]
    for c in json.loads((roots[phase]/"cases.json").read_text()):
        sha=c["sha"];size=c["n_universe_run"]
        ks=np.maximum(1,(size*np.array([.01,.05,.10])).astype(int))
        ties=np.random.default_rng(zlib.crc32(sha.encode())).random(size)
        ranks=[]
        for m in EXPERTS:
            record=json.loads((n/m/phase/(sha+".json")).read_text())
            if "scores" in record:
                paths=np.array(record["paths"])[np.lexsort((ties,-np.asarray(record["scores"])))]
            else:paths=record["paths"]
            assert len(paths)>=ks[-1]
            ranks.append(paths[:ks[-1]])
        x=[np.log1p(len(c["src"])),np.log(size),np.log1p(len({str(Path(p).parent) for p in c["src"]}))]
        names=["log_source_paths","log_inventory","log_source_directories"]
        for i,j in itertools.combinations(range(len(ranks)),2):
            for k in (3,ks[0]):
                x.append(len(set(ranks[i][:k])&set(ranks[j][:k]))/k)
                names.append(f"{EXPERTS[i]}/{EXPERTS[j]} agreement at "+("3" if k==3 else "1%"))
        gold=set(c["gold"])
        ys=np.array([[len(set(order[:k])&gold) for k in ks] for order in ranks])
        first=np.array([next((i+1 for i,p in enumerate(order) if p in gold),size) for order in ranks])
        rr=1/(1+first/ks[0])
        rows.append(dict(sha=sha,branch=c["branch"],x=x,y=ys,u=(ys[:,0]>0)+.20*rr+.08*(ys[:,1]>0)))
    return rows,names


def fit(rows,shrink):
    x=np.array([r["x"] for r in rows]);u=np.array([r["u"] for r in rows])
    best=int(np.argmax(u.mean(0)))
    best_gain=0.;rule=dict(constant=best)
    for col in range(x.shape[1]):
        for threshold in np.unique(np.quantile(x[:,col],[.25,.5,.75])):
            left=x[:,col]<=threshold;right=~left
            if min(left.sum(),right.sum())<15:continue
            idx=[]
            for group in (left,right):
                advantage=(u[group]-u[group,best,None]).sum(0)
                advantage-=shrink*(np.arange(len(EXPERTS))!=best)
                idx.append(int(np.argmax(advantage)))
            gain=sum((u[sel,k]-u[sel,best]).sum()-shrink*(k!=best) for sel,k in zip((left,right),idx,strict=True))
            if gain>best_gain+1e-8:
                best_gain=gain
                rule=dict(feature=col,threshold=float(threshold),left=idx[0],right=idx[1],constant=best)
    return rule


def evaluate(rows,rules):
    chosen=[];constant=[]
    for r,rule in zip(rows,rules,strict=True):
        base=rule["constant"]
        k=rule["left" if r["x"][rule["feature"]] <= rule["threshold"] else "right"] if "feature" in rule else base
        chosen.append((k,r["y"][k]));constant.append((base,r["y"][base]))
    def stats(x):
        y=np.stack([r[1] for r in x])
        return dict(caught=(y>0).sum(0).tolist(),files=y.sum(0).tolist(),routed_to={m:sum(i==j for i,_ in x) for j,m in enumerate(EXPERTS)})
    return dict(changes=len(rows),chosen=stats(chosen),constant=stats(constant))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args()
    train,names=inputs(args.data,"train")
    folds=json.loads((args.data/"night/choice/folds.json").read_text())
    grid={}
    for shrink in (0.,.5,1.5,3.,1000.):
        rules={i:fit([r for r in train if folds[r["sha"]]!=i],shrink) for i in set(folds.values())}
        grid[shrink]=evaluate(train,[rules[folds[r["sha"]]] for r in train])
    select=max(grid,key=lambda x:(grid[x]["chosen"]["caught"][0],grid[x]["chosen"]["files"][0],grid[x]["chosen"]["caught"][1],x))
    rule=fit(train,select)
    result=dict(experts=EXPERTS,features=names,regularization=select,rule=rule,grid=grid,results={})
    for phase in ("dev","retro"):
        rows,_=inputs(args.data,phase)
        assert not {r["branch"] for r in train}&{r["branch"] for r in rows}
        result["results"][phase]=evaluate(rows,[rule]*len(rows))
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps(result,indent=2)+"\n")
    print(rule,result["results"],flush=True)


if __name__=="__main__":main()
