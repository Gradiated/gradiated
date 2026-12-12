"""Cross-fit shallow trees on file-level expert disagreements and PR-level agreement."""
import argparse
import json
from pathlib import Path
import zlib

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata

from graph_heuristic import score
from portable import rank_counts


def features(values):
    n=len(values)
    ranks=rankdata(-values,axis=0)
    k=max(1,int(.01*n))
    log_ranks=np.log1p(ranks/k)
    scale=np.maximum(1e-10,np.ptp(values,axis=0))
    relative=(values-values.max(axis=0))/scale
    boundary=np.sort(values,axis=0)[-k]
    gaps=(values-boundary)/scale
    columns=[log_ranks,relative,gaps]
    constants=[np.log(n)]
    for i,j in [(0,1),(0,2),(1,2)]:
        columns.append((log_ranks[:,i]-log_ranks[:,j])[:,None])
        for frac in (.01,.05):
            limit=max(1,int(frac*n))
            a,b=ranks[:,i]<=limit,ranks[:,j]<=limit
            constants.append(np.count_nonzero(a&b)/limit)
    columns.append(np.broadcast_to(constants,(n,len(constants))))
    return np.ascontiguousarray(np.column_stack(columns),dtype=np.float32)


def expert_score(model,x,prior,weight):
    n=len(x);k=max(1,int(.01*n))
    learned=model.predict(x,raw_score=True,num_threads=2)
    return (1-weight)/(k+rankdata(-prior))+weight/(k+rankdata(-learned))


def load_row(n,phase,c,variant,fresh=None):
    sha=c["sha"]
    if fresh:
        dirs=[fresh/"mix-coverage-cpu",fresh/("nomic-"+variant),fresh/("portfolio-"+variant+"-full")/"fresh"]
        deps=fresh/"dependencies"
    else:
        dirs=[n/"mix-coverage-cpu"/phase,n/("query-eval-"+variant)/phase,n/("portfolio-"+variant+"-full")/phase]
        deps=n/"dependencies"
    fs=[d/(sha+".json") for d in dirs]
    if fresh and not all(f.is_file() for f in fs): return None
    cpu,enc,prior=[json.loads(f.read_text()) for f in fs]
    with np.load(deps/(sha+".npz")) as graph:
        paths=graph["paths"]; diffusion=score(graph["x"])["symbol_diffusion"]
    assert paths.tolist()==cpu["paths"]==enc["paths"]==prior["paths"]
    x=features(np.column_stack((cpu["scores"],enc["scores"],diffusion)))
    y=np.isin(paths,c.get("gold",[]))
    return dict(x=x,y=y,prior=np.asarray(prior["scores"]),paths=paths,c=c)


def fit(rows,objective):
    X=np.concatenate([r["x"] for r in rows])
    y=np.concatenate([r["y"] for r in rows])
    group=[len(r["y"]) for r in rows]
    if objective=="binary":
        groups=[np.where(r["y"],.25/sum(r["y"]),.75/sum(~r["y"])) for r in rows]
        weight=np.concatenate(groups);weight*=len(weight)/weight.sum()
        ds=lgb.Dataset(X,y,weight=weight)
    else:
        ds=lgb.Dataset(X,y.astype("int32"),group=group)
    return lgb.train(dict(objective=objective,num_leaves=7,min_data_in_leaf=100,
                          learning_rate=.055,lambda_l2=2,lambdarank_truncation_level=40,
                          num_threads=3,force_col_wise=True,deterministic=True,verbosity=-1,seed=392),
                     ds,num_boost_round=65)


def summary(rows,vals):
    counts=np.array([rank_counts(v,r["paths"],r["c"]["gold"],r["c"]["sha"]) for r,v in zip(rows,vals,strict=True)])
    return dict(changes=len(rows),caught=(counts>0).sum(axis=0).tolist(),files=counts.sum(axis=0).tolist())


def write(directory,r,values):
    directory.mkdir(exist_ok=True,parents=True)
    name=directory/(r["c"]["sha"]+".json")
    tmp=name.with_suffix(".tmp")
    tmp.write_text(json.dumps(dict(sha=r["c"]["sha"],paths=r["paths"].tolist(),scores=values.tolist(),seconds=0,latency_measured=False)))
    tmp.replace(name)


def main():
    p=argparse.ArgumentParser()
    for arg in ("data","out"):p.add_argument(arg,type=Path)
    p.add_argument("--variant",choices=("initialized","replay-only"),default="replay-only")
    p.add_argument("--fresh",type=Path)
    a=p.parse_args();n=a.data/"night";out=a.out;out.mkdir(exist_ok=True,parents=True)
    if a.fresh:
        d=json.loads((out/"decision.json").read_text())
        model=lgb.Booster(model_file=str(out/"model.txt"))
        for c in json.loads((a.fresh/"blind-cases.json").read_text()):
            dest=a.fresh/("expert-"+a.variant)
            if (dest/(c["sha"]+".json")).is_file(): continue
            r=load_row(n,"fresh",c,a.variant,fresh=a.fresh)
            if r: write(dest,r,expert_score(model,r["x"],r["prior"],d["weight"]))
        return
    root=dict(train=n/"mining",dev=a.data/"resume/qwen-ft/dev",retro=a.data/"resume/allfiles")
    groups={phase:[load_row(n,phase,c,a.variant) for c in json.loads((d/"cases.json").read_text())] for phase,d in root.items()}
    parts=json.loads((n/"choice/folds.json").read_text())
    rows=groups["train"]
    folds=np.asarray([parts[r["c"]["sha"]] for r in rows])
    for fold in sorted(set(folds)):
        assert {r["c"]["branch"] for r,part in zip(rows,folds) if part==fold}.isdisjoint(
            r["c"]["branch"] for r,part in zip(rows,folds) if part!=fold)
    weights=(0.,.125,.25,.5,.75,1.)
    grid={}; predictions={}
    for objective in ("binary","lambdarank"):
        learned=[None]*len(rows)
        for fold in sorted(set(folds)):
            model=fit([r for r,g in zip(rows,folds) if g!=fold],objective)
            for i in np.flatnonzero(folds==fold):
                learned[i]=model.predict(rows[i]["x"],raw_score=True,num_threads=2)
        for w in weights:
            key=objective,w
            pred=[]
            for r,s in zip(rows,learned):
                k=max(1,int(.01*len(s)))
                pred.append((1-w)/(k+rankdata(-r["prior"]))+w/(k+rankdata(-s)))
            predictions[key]=pred;grid[key]=summary(rows,pred)
    best=max(grid,key=lambda key:(grid[key]["caught"][0],grid[key]["files"][0],grid[key]["caught"][1],-key[1]))
    objective,w=best
    model=fit(rows,objective);model.save_model(str(out/"model.txt"))
    config=dict(variant=a.variant,objective=objective,weight=w)
    (out/"decision.json").write_text(json.dumps(config,indent=2))
    results={}
    for phase,group in groups.items():
        pred=predictions[best] if phase=="train" else [expert_score(model,r["x"],r["prior"],w) for r in group]
        results[phase]=summary(group,pred)
        for r,v in zip(group,pred):write(out/phase,r,v)
    (out/"metrics.json").write_text(json.dumps(dict(**config,results=results,grid={f"{k[0]}-{k[1]}":v for k,v in grid.items()}),indent=2))
    print(config,results,flush=True)

if __name__=="__main__":main()
