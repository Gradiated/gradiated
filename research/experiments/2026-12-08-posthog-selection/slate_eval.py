"""Select a complete-list ranker's form, epoch and fixed blend using branch-held-out predictions."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata

from portable import rank_counts


def combined(parent, model, weight):
    n=len(parent)
    # Reciprocal ranks emphasize the operating budget and keep scales comparable across models.
    k=max(1,int(.01*n))
    return (1-weight)/(k+rankdata(-parent)) + weight/(k+rankdata(-model))


def main():
    parser=argparse.ArgumentParser()
    for arg in ("data","models","out"):
        parser.add_argument(arg,type=Path)
    parser.add_argument("--forms",nargs="+",default=["linear","residual","budget"])
    parser.add_argument("--epochs",type=int,nargs="+",default=[8,20,45])
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data=args.data
    night=data/"night"
    roots={"train":night/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    phases={k:json.loads((d/"cases.json").read_text()) for k,d in roots.items()}
    mapping=json.loads((night/"choice/folds.json").read_text())
    weights=(0.,.125,.25,.5,.75,1.)
    grid=[(name,e,w) for name in args.forms for e in args.epochs for w in weights]
    def run(stage,configs,write=False):
        totals={c:[] for c in configs}
        for c in sorted(phases[stage],key=lambda r:r["sha"]):
            sha=c["sha"]
            bag=night/"graph-bag"/{"train":"oof-scores","dev":"dev-scores","retro":"retro-scores"}[stage]
            b=json.loads((bag/(sha+".json")).read_text())
            parent=np.asarray(b["scores"])
            paths=np.asarray(b["paths"])
            fold=mapping[sha] if stage=="train" else -1
            by_model={}
            for name,epoch,w in configs:
                key=(name,epoch)
                if key not in by_model:
                    by_model[key]=np.load(args.models/name/str(fold)/f"scores-{epoch}"/(sha+".npy"))
                pred=by_model[key]
                assert len(pred)==len(paths) and np.isfinite(pred).all()
                values=combined(parent,pred,w)
                totals[name,epoch,w].append(rank_counts(values,paths,c["gold"],sha))
                if write:
                    out=args.out/stage
                    out.mkdir(exist_ok=True)
                    # Training and inference timing are measured separately with a single-case scorer.
                    (out/(sha+".json")).write_text(json.dumps(dict(sha=sha,paths=b["paths"],scores=values.tolist(),seconds=0,latency_measured=False)))
        return {key:{"caught":(np.stack(rows)>0).sum(axis=0).tolist(),"files":np.sum(rows,axis=0).tolist()} for key,rows in totals.items()}
    oof=run("train",grid)
    selected=max(grid,key=lambda c:(oof[c]["caught"][0],oof[c]["files"][0],oof[c]["caught"][1],-c[2],-c[1]))
    report={"selection":list(selected),"oof":{str(k):v for k,v in oof.items()}}
    (args.out/"decision.json").write_text(json.dumps(report,indent=2))
    standalone=max((k for k in grid if k[2]==1),key=lambda c:(oof[c]["caught"][0],oof[c]["files"][0],oof[c]["caught"][1],-c[1]))
    report["standalone_selection"]=list(standalone)
    report["standalone"]={stage:run(stage,[standalone])[standalone] for stage in roots}
    for stage in roots:
        report[stage]=run(stage,[selected],write=True)[selected]
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print("chosen",selected,report["train"],report["dev"],report["retro"],flush=True)


if __name__=="__main__":
    main()
