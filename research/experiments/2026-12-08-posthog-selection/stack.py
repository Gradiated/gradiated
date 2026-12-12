"""Fit change-weighted non-linear fusion from branch-held-out neural training predictions."""
import argparse
import json
from pathlib import Path
import zlib

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata
from portable import rank_counts

def augmented(x,score):
    rank=rankdata(score)/len(score)
    raw=np.array(score)
    spread=max(.1,np.std(raw))
    top=np.percentile(raw,99)
    neural=np.column_stack([raw,rank,-np.log(np.maximum(1/len(x),1-rank)),(raw-top)/spread,
                            np.full(len(x),top),np.full(len(x),spread),np.full(len(x),np.max(raw)-top)])
    return np.column_stack([x,neural]).astype(np.float32)
def load_case(data,cache,case,extra_cache=None,rich=None):
    s=case["sha"]
    r=json.loads((data/(s+".json")).read_text())
    with np.load(cache/(s+".npz")) as f:
        paths=f["paths"]
        assert paths.tolist()==r["paths"] and len(paths)==case["n_universe_run"]
        raw=f["x"]
    if extra_cache:
        with np.load(extra_cache/(s+".npz")) as extra:
            assert np.array_equal(paths,extra["paths"])
            raw=np.column_stack([raw,extra["x"]])
    x=augmented(raw,r["scores"])
    baseline=r["scores"]
    if rich:
        second=json.loads((rich/(s+".json")).read_text())
        assert second["paths"]==r["paths"]
        x=augmented(x,second["scores"])
        baseline=.33*rankdata(baseline)+.67*rankdata(second["scores"])
    y=np.isin(paths,case["gold"]).astype(int)
    assert y.sum()==len(case["gold"])
    return x,y,paths,baseline
def main():
    p=argparse.ArgumentParser()
    p.add_argument("data",type=Path)
    p.add_argument("oof",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--extra-cache",type=Path)
    p.add_argument("--rich",nargs=3,type=Path,metavar=("OOF","DEV","RETRO"))
    a=p.parse_args()
    views=a.rich or [None]*3
    a.out.mkdir(exist_ok=True,parents=True)
    inputs=a.data/"night/portable/cache"
    root=a.data/"resume/qwen-ft"
    groups=[json.loads(path.read_text()) for path in (a.data/"night/mining/cases.json",root/"dev/cases.json",a.data/"resume/allfiles/cases.json")]
    phases=[a.oof,root/"dev-1",root/"holdout"]
    training=[load_case(phases[0],inputs,c,a.extra_cache,views[0])[:2] for c in groups[0]]
    X=np.concatenate([x for x,y in training])
    Y=np.concatenate([y for x,y in training])
    sizes=[len(y) for x,y in training]
    weights=np.concatenate([np.where(y,.25/sum(y),.75/(len(y)-sum(y))) for x,y in training])
    models={}
    for objective in ("binary","lambdarank"):
        params=dict(objective=objective,verbosity=-1,num_leaves=9,min_data_in_leaf=150,num_threads=6,
                    seed=3291,learning_rate=.04,deterministic=True,force_col_wise=True)
        if objective=="lambdarank":
            params["lambdarank_truncation_level"]=38
            dataset=lgb.Dataset(X,Y,group=sizes)
        else:
            dataset=lgb.Dataset(X,Y,weight=weights*len(weights)/weights.sum())
        models[objective]=lgb.train(params,dataset,100)
        models[objective].save_model(str(a.out/f"{objective}.txt"))
    def evaluate(stage,configs):
        out={c:{} for c in configs}
        for c in groups[stage]:
            x,_,paths,q=load_case(phases[stage],inputs,c,a.extra_cache,views[stage])
            qrank=rankdata(q)/len(q)
            trees={name:rankdata(m.predict(x,num_threads=2))/len(x) for name,m in models.items()}
            for name,alpha in configs:
                score=(1-alpha)*qrank+alpha*trees[name]
                out[(name,alpha)][c["sha"]]=rank_counts(score,paths,c["gold"],c["sha"]).tolist()
        return out
    configs=[(obj,a) for obj in models for a in (.25,.5,.75,1.)]
    dev=evaluate(1,configs)
    aggregate=lambda rows:(np.array(list(rows.values()))>0).sum(axis=0).tolist()
    best=max(configs,key=lambda c:(aggregate(dev[c])[0],sum(aggregate(dev[c])[1:]),-c[1]))
    report={"out_of_fold_changes":len(training),"dev":{str(k):aggregate(v) for k,v in dev.items()},"frozen":best}
    (a.out/"frozen.json").write_text(json.dumps(report,indent=2))
    retro=evaluate(2,[best])[best]
    report["retrospective"]=aggregate(retro)
    (a.out/"retrospective-per-change.json").write_text(json.dumps(retro))
    (a.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print(json.dumps(report),flush=True)
if __name__=="__main__":
    main()
