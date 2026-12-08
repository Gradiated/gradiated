"""Choose rank fusion and diversification on independent predictions across earlier PR branches."""
import argparse
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
from selection_policy import POLICIES,counts,ranking

def fit(cases,features):
    arrays=[features[c["sha"]] for c in sorted(cases,key=lambda r:r["sha"])]
    x=np.concatenate([a[0] for a in arrays])
    y=np.concatenate([a[1] for a in arrays])
    w=np.concatenate([np.where(a[1],.25/a[1].sum(),.75/max(1,len(a[1])-a[1].sum())) for a in arrays])
    return lgb.train(dict(objective="binary",learning_rate=.045,num_leaves=12,min_data_in_leaf=120,
                          seed=3291,num_threads=6,deterministic=True,force_col_wise=True,verbosity=-1),
                     lgb.Dataset(x,y,weight=w*len(w)/w.sum()),num_boost_round=100)
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--graph",type=Path)
    a=parser.parse_args()
    a.out.mkdir(exist_ok=True,parents=True)
    data=a.data
    night=data/"night"
    roots=[night/"mining",data/"resume/qwen-ft/dev",data/"resume/allfiles"]
    records=[json.loads((d/"cases.json").read_text()) for d in roots]
    folds=json.loads((night/"remote/crossfit/folds.json").read_text())
    features={}
    for c in sum(records,[]):
        s=c["sha"]
        with np.load(night/"portable/cache"/(s+".npz")) as f:
            paths=f["paths"]
            x=f["x"]
        if a.graph:
            with np.load(a.graph/(s+".npz")) as g:
                assert np.array_equal(paths,g["paths"])
                x=np.column_stack([x,g["x"]])
        y=np.isin(paths,c["gold"])
        assert y.sum()==len(c["gold"])
        features[s]=(x,y,paths.tolist())
    def evaluate(cases,tree,neural,configs):
        out={p:{} for p in configs}
        for c in cases:
            s=c["sha"]
            x,y,paths=features[s]
            score=json.loads((neural/(s+".json")).read_text())
            assert paths==score["paths"] and len(paths)==len(score["scores"])
            t=tree.predict(x,num_threads=2)
            for p in configs:
                order=ranking(paths,score["scores"],t,s,p)
                out[p][s]=counts(c,paths,order).tolist()
        return out
    def aggregate(by_sha):
        arr=np.array(list(by_sha.values()))
        return {"caught":(arr>0).sum(axis=0).tolist(),"found_files":arr.sum(axis=0).tolist()}
    oof=night/"remote/crossfit/oof"
    held={p:{} for p in POLICIES}
    individual={}
    for i in range(3):
        learn=[c for c in records[0] if folds[c["branch"]]!=i]
        test=[c for c in records[0] if folds[c["branch"]]==i]
        assert not {c["branch"] for c in learn}&{c["branch"] for c in test}
        tree=fit(learn,features)
        predictions=evaluate(test,tree,oof,POLICIES)
        individual[i]={str(p):aggregate(v)["caught"] for p,v in predictions.items()}
        for p in POLICIES: held[p].update(predictions[p])
    assert all(len(v)==len(records[0]) for v in held.values())
    aggregates={p:aggregate(v) for p,v in held.items()}
    # Primary catch on all OOF changes, then across-budget catch, then fewer inference components.
    def key(p):
        c=aggregates[p]["caught"]
        return c[0],sum(c[1:]),int(p[0] in ("neural","tree")),int(p[3]==0)
    primary=max(POLICIES,key=key)
    report=dict(chosen=primary,selection_cases=len(records[0]),oof={str(p):v for p,v in aggregates.items()},folds=individual)
    (a.out/"decision.json").write_text(json.dumps(report,indent=2))
    tree=fit(records[0],features)
    tree.save_model(str(a.out/"tree.txt"))
    for name,group,neural in (("october",records[1],data/"resume/qwen-ft/dev-1"),("retrospective",records[2],data/"resume/qwen-ft/holdout")):
        values=evaluate(group,tree,neural,[primary])[primary]
        (a.out/(name+"-per-change.json")).write_text(json.dumps(values))
        report[name]=aggregate(values)
    (a.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print("chosen",primary,"OOF",aggregates[primary],"October",report["october"],"retro",report["retrospective"],flush=True)
if __name__=="__main__":
    main()
