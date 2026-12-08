"""Use month-forward validation to fit structural rankings against the actual 1% operating budget."""
import argparse
import datetime as dt
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
from scipy.special import expit, softmax
from scipy.stats import rankdata

from graph_heuristic import score
from portable import rank_counts


def transform(raw,graph):
    n=len(raw)
    rank=rankdata(raw,axis=0)
    tail=-np.log((n-rank+.5)/n)
    tail[raw==0]=0
    diffusion=score(graph)["symbol_diffusion"]
    prior=-np.log((n-rankdata(diffusion)+.5)/n)
    prior[diffusion==0]=0
    return np.column_stack((raw,tail,prior)).astype(np.float32),prior


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data=args.data
    night=data/"night"
    roots=(night/"mining",data/"resume/qwen-ft/dev",data/"resume/allfiles")
    groups=[sorted(json.loads((p/"cases.json").read_text()),key=lambda r:r["sha"]) for p in roots]
    excluded=json.loads((roots[0]/"excluded.json").read_text())
    arrays={}
    for c in sum(groups,[]):
        sha=c["sha"]
        with np.load(night/"portable/cache"/(sha+".npz")) as f, np.load(night/"dependencies"/(sha+".npz")) as g, np.load(night/"symbol-graph"/(sha+".npz")) as s, np.load(night/"profile-features"/(sha+".npz")) as t:
            paths=f["paths"]
            assert all(np.array_equal(paths,m["paths"]) for m in (g,s,t))
            # The first 15 profile columns are intrinsic, base-revision test structure.
            raw=np.column_stack((f["x"],g["x"],s["x"],t["x"][:,:15]))
            x,prior=transform(raw,g["x"])
        y=np.isin(paths,c["gold"])
        known=y|~np.isin(paths,excluded.get(sha,[]))
        arrays[sha]=(x,prior,y,known,paths)
    def fit(training,config,end):
        kind,decay=config
        rows=[arrays[c["sha"]] for c in training]
        X=np.concatenate([x[m] for x,_,_,m,_ in rows])
        Y=np.concatenate([y[m] for _,_,y,m,_ in rows])
        prior=np.concatenate([p[m] for _,p,_,m,_ in rows])
        sizes=np.array([int(m.sum()) for _,_,_,m,_ in rows])
        offsets=np.r_[0,np.cumsum(sizes)]
        weights=np.array([2**(-(end-dt.date.fromisoformat(c["day"])).days/decay) if decay else 1. for c in training])
        weights/=weights.mean()
        common=dict(learning_rate=.06,num_leaves=12,min_data_in_leaf=70,num_threads=4,
                    verbosity=-1,seed=227,deterministic=True,force_col_wise=True,feature_fraction=.95)
        if kind=="binary":
            raw_weights=[]
            for w,(_,_,y,m,_) in zip(weights,rows,strict=True):
                y=y[m]
                raw_weights.append(w*np.where(y,.25/y.sum(),.75/(len(y)-y.sum())))
            weights_binary=np.concatenate(raw_weights)
            train=lgb.Dataset(X,Y,weight=weights_binary*len(Y)/weights_binary.sum())
            return lgb.train(dict(**common,objective="binary"),train,100)
        train=lgb.Dataset(X,Y,group=sizes,init_score=prior)
        indices=[(s,e,np.flatnonzero(Y[s:e]),np.flatnonzero(~Y[s:e]),max(1,int((e-s)*.01))) for s,e in zip(offsets[:-1],offsets[1:],strict=True)]
        def objective(pred,_):
            grad=np.zeros(len(Y))
            hess=np.full(len(Y),1e-7)
            for w,(s,e,positive,negative,k) in zip(weights,indices,strict=True):
                z=pred[s:e]
                if kind=="softmax":
                    probs=softmax(z)
                    g=probs.copy()
                    g[positive]-=1/len(positive)
                    h=probs*(1-probs)
                    grad[s:e]=w*g
                    hess[s:e]+=w*h
                else:
                    # Pair every positive with negatives surrounding the file-count cutoff.
                    count=min(len(negative),2*k)
                    near=negative[np.argpartition(-z[negative],count-1)[:count]]
                    near=near[np.argsort(-z[near],kind="stable")[max(0,k//3):]]
                    prob=expit(z[near][None,:]-z[positive][:,None])
                    g=prob*w/prob.size
                    h=g*(1-prob)
                    grad[s+positive]-=g.sum(axis=1)
                    grad[s+near]+=g.sum(axis=0)
                    hess[s+positive]+=h.sum(axis=1)
                    hess[s+near]+=h.sum(axis=0)
            return grad*100,hess*100
        return lgb.train(dict(**common,objective=objective,lambda_l2=2.,max_delta_step=2.,
                              min_sum_hessian_in_leaf=.1,boost_from_average=False),train,100)
    def evaluate(model,config,cases,out=None):
        rows={}
        if out:
            out.mkdir(exist_ok=True,parents=True)
        for c in cases:
            sha=c["sha"]
            x,prior,_,_,paths=arrays[sha]
            value=model.predict(x,raw_score=True,num_threads=2)
            if config[0]!="binary":
                value+=prior
            rows[sha]=rank_counts(value,paths,c["gold"],sha)
            if out:
                (out/(sha+".json")).write_text(json.dumps(dict(sha=sha,paths=paths.tolist(),scores=value.tolist(),
                                      seconds=0,latency_measured=False)))
        return rows
    def totals(rows):
        v=np.stack(list(rows.values()))
        return {"caught":(v>0).sum(axis=0).tolist(),"files":v.sum(axis=0).tolist()}
    configs=[(kind,decay) for kind in ("binary","softmax","cutoff") for decay in (0,35)]
    cv={c:{} for c in configs}
    monthly={}
    for month in ("2026-07","2026-08","2026-09"):
        val=[c for c in groups[0] if c["day"].startswith(month)]
        blocked={c["branch"] for c in val}
        train=[c for c in groups[0] if c["day"]<month and c["branch"] not in blocked]
        end=dt.date.fromisoformat(month+"-01")
        monthly[month]={"training":len(train),"validation":len(val),"arms":{}}
        for config in configs:
            model=fit(train,config,end)
            predictions=evaluate(model,config,val)
            cv[config].update(predictions)
            monthly[month]["arms"][str(config)]=totals(predictions)
            print(month,config,totals(predictions),flush=True)
    chosen=max(configs,key=lambda c:(totals(cv[c])["caught"][0],totals(cv[c])["files"][0],totals(cv[c])["caught"][1]))
    report={"selection":list(chosen),"forward":{str(k):totals(v) for k,v in cv.items()},"months":monthly}
    (args.out/"decision.json").write_text(json.dumps(report,indent=2))
    model=fit(groups[0],chosen,dt.date(2026,10,1))
    model.save_model(str(args.out/"model.txt"))
    for stage,group in zip(("dev","retro"),groups[1:],strict=True):
        report[stage]=totals(evaluate(model,chosen,group,args.out/stage))
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print("chosen",chosen,report["dev"],report["retro"],flush=True)


if __name__=="__main__":
    main()
