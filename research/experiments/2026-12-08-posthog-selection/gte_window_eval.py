"""Fix GTE window aggregation and graph weight on development data; measure retrospective results."""
import argparse
import gzip
import json
from pathlib import Path
import numpy as np
from scipy.stats import rankdata

from portable import rank_counts


def main():
    parser=argparse.ArgumentParser()
    for item in ("data","windows","out"):
        parser.add_argument(item,type=Path)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    night=args.data/"night"
    roots={"dev":args.data/"resume/qwen-ft/dev","retro":args.data/"resume/allfiles"}
    grid=[(view,w) for view in range(3) for w in (0.,.125,.25,.5,.75,1.)]
    def run(stage,options,emit=None):
        rows={o:[] for o in options}
        costs=[]
        for c in sorted(json.loads((roots[stage]/"cases.json").read_text()),key=lambda x:x["sha"]):
            s=c["sha"]
            with gzip.open(night/"dense"/stage/(s+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
            with np.load(args.windows/stage/(s+".npz")) as f:
                vals=f["values"];costs.append([len(vals),int(f["pairs"]),int(f["tokens"]),float(f["seconds"])])
            g=json.loads((night/"graph-bag"/(stage+"-scores")/(s+".json")).read_text())
            assert paths==g["paths"] and np.isfinite(vals).all() and vals.shape==(len(paths),3)
            graph=rankdata(-np.asarray(g["scores"]))
            dense=rankdata(-vals,axis=0)
            k=max(1,int(len(paths)*.01))
            for view,w in options:
                z=(1-w)/(k+graph)+w/(k+dense[:,view])
                rows[view,w].append(rank_counts(z,np.asarray(paths),c["gold"],s))
                if (view,w)==emit:
                    dest=args.out/stage;dest.mkdir(exist_ok=True)
                    (dest/(s+".json")).write_text(json.dumps(dict(sha=s,paths=paths,scores=z.tolist(),seconds=0,latency_measured=False)))
        cost=np.asarray(costs)
        timing=dict(file_pairs=int(cost[:,0].sum()),window_pairs=int(cost[:,1].sum()),input_tokens=int(cost[:,2].sum()),
                    cross_encoder_seconds_p50_p95=np.percentile(cost[:,3],[50,95]).tolist(),parallel_worker_seconds=float(cost[:,3].sum()))
        return {key:{"caught":(np.stack(v)>0).sum(axis=0).tolist(),"files":np.sum(v,axis=0).tolist()} for key,v in rows.items()},timing
    dev,timing=run("dev",grid)
    def score(key):
        r=dev[key];return r["caught"][0],r["files"][0],sum(r["caught"][1:]),-key[1],-key[0]
    chosen=max(grid,key=score)
    solo=max([k for k in grid if k[1]==1],key=score)
    decision=dict(view_names=["first","max","top3_mean"],selected=chosen,standalone=solo,development_grid={str(k):v for k,v in dev.items()})
    (args.out/"decision.json").write_text(json.dumps(decision,indent=2))
    results={}
    for phase in roots:
        per,timing=run(phase,list(dict.fromkeys((chosen,solo))),chosen)
        results[phase]=dict(chosen=per[chosen],standalone=per[solo],timing=timing)
    report=dict(**decision,results=results)
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2)+"\n")
    print(chosen,solo,results,flush=True)


if __name__=="__main__":
    main()
