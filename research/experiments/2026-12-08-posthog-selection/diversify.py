"""Select tests that retain the parent ranking's accuracy while covering multiple distinct edits."""
import argparse
import json
from pathlib import Path
import numpy as np


def reorder(parent,evidence,k,spec):
    reward,retain,update=spec
    if not reward or not evidence.shape[1]: return parent
    count=min(len(parent),4*k); prefix=int(np.floor(k*retain))
    idx=parent[:count];x=evidence[idx]
    peak=x.max(axis=0)
    active=peak>0
    if not active.any():return parent
    x=np.sqrt(x[:,active]/peak[active])
    mass=np.sqrt(peak[active]);mass/=mass.sum()
    # Selection score uses mass that remains after accounting for previously selected test coverage.
    remain=mass.copy(); chosen=list(range(prefix));available=np.ones(count,dtype=bool);available[:prefix]=False
    base=(k/(.5*k+np.arange(1,count+1)))**1.25
    for j in chosen:remain*=1-update*x[j]
    scale=np.max(x@mass)
    for _ in range(prefix,k):
        score=base+reward*(x@remain)/max(scale,1e-10)
        select=int(np.argmax(np.where(available,score,-np.inf)))
        chosen.append(select);available[select]=False;remain*=1-update*x[select]
    return np.r_[idx[chosen],idx[available],parent[count:]]


def main():
    parser=argparse.ArgumentParser()
    for arg in ("data","reach","out"):parser.add_argument(arg,type=Path)
    parser.add_argument("--encoder",choices=("initialized","replay-only"),required=True)
    parser.add_argument("--fresh",type=Path);parser.add_argument("--decision",type=Path)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    n=a.data/"night"
    roots={"train":n/"mining","dev":a.data/"resume/qwen-ft/dev","retro":a.data/"resume/allfiles"}
    if a.fresh: roots={"fresh":a.fresh}
    grid=[(0.,0.,0.)]+[(v,r,d) for v in (.125,.375,.75,1.5,3.) for r in (0.,.5,.75) for d in (.5,1.)]
    if a.fresh:
        locked=json.loads(a.decision.read_text())
        assert locked["encoder"]==a.encoder
        grid=[tuple(locked["selection"])]
    def items(stage):
        src=roots[stage]
        for c in json.loads((src/("blind-cases.json" if a.fresh else "cases.json")).read_text()):
            sha=c["sha"]; parent=(a.fresh or n)/("portfolio-"+a.encoder)/stage/(sha+".json")
            reach=a.reach/(sha+".npz")
            if a.fresh and ((a.out/stage/(sha+".json")).exists() or not (parent.is_file() and reach.is_file())):continue
            base=json.loads(parent.read_text())
            with np.load(reach) as f: candidates=f["paths"].tolist(); matrix=f["values"]
            ids={p:j for j,p in enumerate(candidates)}; order=np.array([ids[p] for p in base["paths"]])
            assert len(ids)==base["n"] and len(order)==len(set(order))
            ks=[max(1,int(len(ids)*p)) for p in (.01,.05,.10)]
            positive=np.isin(candidates,c.get("gold",[]))
            yield sha,candidates,order,matrix,ks,positive
    def run(stage,specs,write=False):
        result={}
        for sha,paths,parent,reach,ks,pos in items(stage):
            result[sha]=[]
            for spec in (specs(sha) if callable(specs) else specs):
                order=reorder(parent,reach,ks[0],spec)
                assert len(set(order))==len(order)
                result[sha].append([int(pos[order[:k]].sum()) for k in ks])
                if write:
                    out=a.out/stage;out.mkdir(exist_ok=True)
                    temp=out/(sha+".tmp")
                    temp.write_text(json.dumps(dict(sha=sha,paths=[paths[i] for i in order],n=len(paths),seconds=0,latency_measured=False)))
                    temp.replace(out/(sha+".json"))
        return result
    if a.fresh:
        run("fresh",grid,True);return
    values=run("train",grid); folds=json.loads((n/"choice/folds.json").read_text())
    def choose(rows):
        arr=np.array(rows)
        catch=(arr>0).sum(axis=0);file=arr.sum(axis=0)
        return max(range(len(grid)),key=lambda i:(catch[i,0],file[i,0],catch[i,1],-i))
    decisions={p:choose([v for s,v in values.items() if folds[s]!=p]) for p in set(folds.values())}
    selected=choose(list(values.values()))
    spec=dict(encoder=a.encoder,selection=grid[selected],crossfit={p:grid[i] for p,i in decisions.items()})
    (a.out/"decision.json").write_text(json.dumps(spec,indent=2))
    report=dict(**spec,results={})
    for stage in roots:
        output=run(stage,lambda s:[grid[decisions[folds[s]]] if stage=="train" else grid[selected]],True)
        ar=np.array(list(output.values()))[:,0,:]
        report["results"][stage]=dict(caught=(ar>0).sum(0).tolist(),files=ar.sum(0).tolist())
    (a.out/"metrics.json").write_text(json.dumps(report,indent=2)+"\n")
    print(report,flush=True)


if __name__=="__main__":main()
