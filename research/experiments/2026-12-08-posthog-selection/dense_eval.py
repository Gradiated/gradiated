"""Measure standalone full-file embedding retrieval and choose its structural blend on earlier PRs."""
import argparse
import gzip
import json
from pathlib import Path
import numpy as np
from scipy.stats import rankdata
from portable import rank_counts


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("family")
    parser.add_argument("scores",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--epochs",type=int,nargs="+",default=[4,16])
    parser.add_argument("--raw-root",type=Path,help="Root containing stock cached embedding scores")
    parser.add_argument("--path-generation",action="store_true",help="Evaluate conditional filename log likelihoods")
    parser.add_argument("--token-interaction",action="store_true",help="Evaluate mean, IDF and exact-boosted token MaxSim")
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data=args.data
    night=data/"night"
    roots={"train":night/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    phases={k:json.loads((d/"cases.json").read_text()) for k,d in roots.items()}
    mapping=json.loads((night/"choice/folds.json").read_text())
    weights=(0.,.125,.25,.5,.75,1.)
    views=(("raw_full","raw_basename","raw_sqrt","delta_full","delta_basename","delta_sqrt")
           if args.path_generation else ("global","max","top3","global_top3"))
    if args.token_interaction: views=("mean_maxsim","idf_maxsim","exact_boost","mean_exact")
    grid=[(epoch,view,w) for epoch in [0,*args.epochs] for view in views for w in weights]
    def run(stage,choices,write=False):
        result={key:[] for key in choices}
        for c in sorted(phases[stage],key=lambda r:r["sha"]):
            s=c["sha"]
            folder=night/"graph-bag"/{"train":"oof-scores","dev":"dev-scores","retro":"retro-scores"}[stage]
            b=json.loads((folder/(s+".json")).read_text())
            with gzip.open(night/"dense"/stage/(s+".json.gz"),"rt") as fp:
                assert json.load(fp)["paths"]==b["paths"]
            paths=np.array(b["paths"])
            graph=rankdata(-np.asarray(b["scores"]))
            fold=mapping[s] if stage=="train" else -1
            by={}
            timers={}
            for epoch in {e for e,_,_ in choices}:
                base=(args.raw_root or args.scores)/"raw" if epoch==0 else args.scores/f"fold-{fold}"/f"epoch-{epoch}"
                if args.path_generation and epoch==0:
                    base=args.raw_root/f"fold-{int(s[:8],16)%4}"/"epoch-0"
                with np.load(base/stage/(s+".npz")) as f:
                    v=f["values"]
                    timers[epoch]=float(f["seconds"])
                assert v.shape==(len(paths),6 if args.path_generation else 3) and np.isfinite(v).all()
                columns=v.T if args.path_generation else [*v.T,.5*(v[:,0]+v[:,2])]
                for name,vec in zip(views,columns,strict=True):
                    by[epoch,name]=rankdata(-vec)
            k=max(1,int(.01*len(paths)))
            for epoch,view,w in choices:
                rank=(1-w)/(k+graph)+w/(k+by[epoch,view])
                result[epoch,view,w].append(rank_counts(rank,paths,c["gold"],s))
                if write:
                    target=args.out/stage
                    target.mkdir(exist_ok=True)
                    (target/(s+".json")).write_text(json.dumps(dict(sha=s,paths=b["paths"],scores=rank.tolist(),
                                seconds=b["seconds"]+timers[epoch],cached_embeddings_only=not args.path_generation)))
        return {key:{"caught":(np.stack(rows)>0).sum(axis=0).tolist(),"files":np.sum(rows,axis=0).tolist()} for key,rows in result.items()}
    train=run("train",grid)
    def score(key):
        d=train[key]
        return d["caught"][0],d["files"][0],d["caught"][1], -key[2], -key[0]
    chosen=max(grid,key=score)
    solo=max([key for key in grid if key[2]==1],key=score)
    stock=max([key for key in grid if key[0]==0 and key[2]==1],key=score)
    report=dict(family=args.family,selected=list(chosen),standalone=list(solo),stock=list(stock),
                oof={str(k):v for k,v in train.items()})
    (args.out/"decision.json").write_text(json.dumps(report,indent=2))
    report["results"]={}
    for stage in roots:
        ours=run(stage,[chosen],write=True)[chosen]
        other=run(stage,list(dict.fromkeys([solo,stock])))
        report["results"][stage]={"blend":ours,"standalone":other[solo],"stock":other[stock]}
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print("chosen",chosen,"standalone",solo,report["results"],flush=True)


if __name__=="__main__":
    main()
