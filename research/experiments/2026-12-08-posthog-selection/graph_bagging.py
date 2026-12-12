"""Cross-fit tree ensembles by PR branch and choose the full-graph mix using honest ranks."""
import argparse
import json
from pathlib import Path
import random

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata
from portable import rank_counts

def main():
    p=argparse.ArgumentParser()
    p.add_argument("data",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--advanced",type=Path,help="Append an additional label-blind feature matrix per change")
    p.add_argument("--extra-pairs",type=Path,help="Observed additional per-file outcomes and feature vectors")
    p.add_argument("--extra-source", choices=("inverse-fix", "archived-ci"), default="inverse-fix")
    p.add_argument("--extra-weight",type=float,default=.25)
    a=p.parse_args()
    a.out.mkdir(exist_ok=True,parents=True)
    data=a.data
    night=data/"night"
    roots=[night/"mining",data/"resume/qwen-ft/dev",data/"resume/allfiles"]
    phases=[sorted(json.loads((x/"cases.json").read_text()),key=lambda r:r["sha"]) for x in roots]
    branch=sorted({r["branch"] for r in phases[0]})
    cases={r["sha"]:r for group in phases for r in group}
    arrays={}
    for s,c in cases.items():
        with np.load(night/"portable/cache"/(s+".npz")) as f, np.load(night/"dependencies"/(s+".npz")) as g:
            paths=f["paths"]
            assert np.array_equal(paths,g["paths"])
            x=np.column_stack([f["x"],g["x"]])
        if a.advanced:
            with np.load(a.advanced/(s+".npz")) as extra:
                assert np.array_equal(paths,extra["paths"])
                x=np.column_stack([x,extra["x"]])
        y=np.isin(paths,c["gold"])
        arrays[s]=(x,y,paths)
    supplemental=[]
    if a.extra_pairs:
        if a.advanced: p.error("Supplemental records contain lexical and dependency features only")
        for file in sorted(a.extra_pairs.glob("*.npz")):
            with np.load(file) as r: X,y=r["x"],r["y"]
            assert X.shape==(len(y),84) and y.any() and (~y).any() and np.isfinite(X).all()
            weight=a.extra_weight*np.where(y,.25/y.sum(),.75/(len(y)-y.sum()))
            supplemental.append((X,y,weight))
        if not supplemental:raise ValueError("No qualified supplemental changes")
    names=("full","graph")
    totals={k:{s:np.zeros(len(x),dtype=np.float64) for s,(x,_,_) in arrays.items()} for k in names}
    observations={k:{s:0 for s in cases} for k in names}
    manifest=[]
    for repeat in range(4):
        order=branch.copy()
        random.Random(1203+repeat).shuffle(order)
        folds={b:i%4 for i,b in enumerate(order)}
        for part in range(4):
            training=[c for c in phases[0] if folds[c["branch"]]!=part]
            val=[c for c in phases[0] if folds[c["branch"]]==part]
            X=np.concatenate([arrays[c["sha"]][0] for c in training])
            y=np.concatenate([arrays[c["sha"]][1] for c in training])
            weights=[]
            for c in training:
                v=arrays[c["sha"]][1]
                weights.append(np.where(v,.25/v.sum(),.75/(len(v)-v.sum())))
            weights=np.concatenate(weights)
            if supplemental:
                X=np.concatenate([X,*[r[0] for r in supplemental]])
                y=np.concatenate([y,*[r[1] for r in supplemental]])
                weights=np.concatenate([weights,*[r[2] for r in supplemental]])
            for family in names:
                cols=np.arange(X.shape[1]) if family=="full" else np.arange(68,X.shape[1])
                ident=f"{family}-{repeat}-{part}"
                model=lgb.train(dict(objective="binary",learning_rate=.045,num_leaves=(10,14,9,16)[repeat],
                                     min_data_in_leaf=(120,170,100,140)[repeat],feature_fraction=.9,
                                     feature_fraction_seed=347+repeat*4+part,data_random_seed=349+repeat*4+part,
                                     seed=3291,num_threads=6,deterministic=True,force_col_wise=True,verbosity=-1),
                                lgb.Dataset(X[:,cols],y,weight=weights*len(weights)/weights.sum()),num_boost_round=100)
                model.save_model(str(a.out/(ident+".txt")))
                manifest.append(dict(model=ident+".txt",family=family,columns=cols.tolist()))
                for c in val+phases[1]+phases[2]:
                    s=c["sha"]
                    totals[family][s]+=model.predict(arrays[s][0][:,cols],raw_score=True,num_threads=2)
                    observations[family][s]+=1
            print("trained",repeat,part,flush=True)
    def evaluate(group,mix):
        per={}
        for c in group:
            s=c["sha"]
            x,y,paths=arrays[s]
            score=sum(w*rankdata(totals[k][s]/observations[k][s]) for k,w in (("full",1-mix),("graph",mix)))
            per[s]=rank_counts(score,paths,c["gold"],s).tolist()
        return per
    assert all(observations[k][c["sha"]]==4 for k in names for c in phases[0])
    assert all(observations[k][c["sha"]]==16 for k in names for c in phases[1]+phases[2])
    def summary(per):
        arr=np.array(list(per.values()))
        return {"caught":(arr>0).sum(axis=0).tolist(),"files":arr.sum(axis=0).tolist()}
    configs=(0.,.2,.4,.6,1.)
    oof={m:evaluate(phases[0],m) for m in configs}
    chosen=max(configs,key=lambda m:(summary(oof[m])["caught"][0],sum(summary(oof[m])["caught"][1:]),-m))
    report=dict(chosen_graph_fraction=chosen,training_cases=len(phases[0]),oof={m:summary(v) for m,v in oof.items()})
    if a.extra_pairs and a.extra_source == "archived-ci":
        report.update(verified_ci_changes=len(supplemental), weight_per_verified_ci_change=a.extra_weight)
    elif a.extra_pairs:
        report.update(synthetic_inverse_changes=len(supplemental), weight_per_synthetic_change=a.extra_weight)
    (a.out/"decision.json").write_text(json.dumps(report,indent=2))
    (a.out/"ensemble.json").write_text(json.dumps(dict(graph_fraction=chosen,members=manifest),indent=2))
    for stage,group in zip(("october","retrospective"),phases[1:],strict=True):
        per=evaluate(group,chosen)
        report[stage]=summary(per)
        (a.out/(stage+"-per-change.json")).write_text(json.dumps(per))
    (a.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print("chosen",chosen,"oof",report["oof"][chosen],"october",report["october"],"retro",report["retrospective"],flush=True)
if __name__=="__main__":
    main()
