"""Fit a small PR-conditioned rank fusion on branch-held-out file scores."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit, logsumexp, softmax
from scipy.stats import rankdata

from graph_heuristic import score
from portable import rank_counts


def transform(matrix,graph,changed):
    ranks=rankdata(-matrix,axis=0)
    n=len(ranks)
    k=max(1,int(.01*n))
    z=np.log((n+.5*k)/(ranks+.5*k))
    in_band=ranks<=k
    votes=in_band.sum(axis=1)
    agreement=np.mean(votes[votes>0])/matrix.shape[1] if np.any(votes>0) else 0
    reach=graph[:,3:15:2]>0
    context=np.array([1.,np.clip(np.log1p(changed)/4,0,2)-.5,
                      reach[:,:2].any(axis=1).mean()-.2,reach.any(axis=1).mean()-.5,
                      agreement-.5,np.log(n/1800)])
    return z,context,k


def objective(theta,records,dim,ncols,penalty):
    B=theta.reshape(dim,ncols)
    loss=0.
    grad=np.zeros_like(B)
    for z,context,k,y in records:
        ctx=context[:dim]
        w=softmax(ctx@B)
        pred=z@w
        positive=pred[y]
        negative=np.flatnonzero(~y)
        ids=negative[np.argsort(-pred[negative],kind="stable")[max(0,k//2):min(len(negative),2*k)]]
        a=3.
        # Blend retrieval likelihood with a smooth penalty for missing the neighborhood of the cutoff.
        likelihood=logsumexp(a*pred)-logsumexp(a*positive)
        grad_score=a*softmax(a*pred)
        grad_score[y]-=a*softmax(a*positive)
        margin=.35+pred[ids].mean()-logsumexp(a*positive)/a
        loss+=.35*likelihood+np.logaddexp(0,3*margin)/3
        grad_score*=.35
        pivot=expit(3*margin)
        grad_score[ids]+=pivot/len(ids)
        grad_score[y]-=pivot*softmax(a*positive)
        grad_weights=grad_score@z
        grad+=np.outer(ctx,w*(grad_weights-w@grad_weights))
    N=len(records)
    return loss/N+penalty*np.sum(B*B)/2,(grad/N+penalty*B).reshape(-1)


def fit(records,ncols,form):
    dim,penalty={"equal":(1,0),"constant":(1,.018),"conditioned":(6,.018),"conditioned_shrunk":(6,.065)}[form]
    if form=="equal":
        return np.zeros((1,ncols))
    opt=minimize(objective,np.zeros(dim*ncols),args=(records,dim,ncols,penalty),method="L-BFGS-B",jac=True,
                 options={"maxiter":65,"ftol":1e-8,"gtol":1e-6})
    if not np.isfinite(opt.fun) or not np.isfinite(opt.x).all():
        raise ValueError("nonfinite mixture weights")
    return opt.x.reshape(dim,ncols)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--coverage",action="store_true")
    parser.add_argument("--cpu-only",action="store_true")
    parser.add_argument("--lines",action="store_true")
    parser.add_argument("--encoder",choices=("base","replay-only","initialized"))
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data=args.data
    night=data/"night"
    roots={"train":night/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    phases={k:json.loads((d/"cases.json").read_text()) for k,d in roots.items()}
    mapping=json.loads((night/"choice/folds.json").read_text())
    channels=["graph","diffusion","symbol","profile","slate"]
    if args.coverage: channels.append("coverage")
    if args.lines: channels.append("line")
    if args.encoder: channels.append("nomic-"+args.encoder)
    if not args.cpu_only: channels.append("choice")
    def folder(channel,stage):
        if channel=="graph": return night/"graph-bag"/{"train":"oof-scores","dev":"dev-scores","retro":"retro-scores"}[stage]
        if channel=="choice": return night/"choice-fusion"/("reranker-"+stage)
        if channel=="slate": return night/"slate-eval"/stage
        if channel=="nomic-base": return night/"dense-eval-nomic"/stage
        if channel.startswith("nomic-"): return night/("query-eval-"+channel.removeprefix("nomic-"))/stage
        return night/("bag-"+channel)/stage
    full={}
    compact={}
    for stage,cases in phases.items():
        for c in cases:
            sha=c["sha"]
            base=json.loads((folder("graph",stage)/(sha+".json")).read_text())
            paths=np.asarray(base["paths"])
            values=[]
            with np.load(night/"dependencies"/(sha+".npz")) as f:
                assert np.array_equal(paths,f["paths"])
                graph=f["x"]
            for name in channels:
                if name=="diffusion":
                    values.append(score(graph)["symbol_diffusion"])
                elif name=="graph":
                    values.append(base["scores"])
                else:
                    other=json.loads((folder(name,stage)/(sha+".json")).read_text())
                    assert other["paths"]==base["paths"]
                    values.append(other["scores"])
            z,ctx,k=transform(np.column_stack(values),graph,len(c["src"]))
            y=np.isin(paths,c["gold"])
            full[sha]=(z,ctx,k,y,paths)
            if stage=="train":
                # Any known positive is retained in the training loss even if every input ranker missed it.
                keep=(z>=np.log((len(z)+.5*k)/(4*k+.5*k))).any(axis=1)|y
                compact[sha]=(z[keep],ctx,k,y[keep])
    def counts(rows,weights,output=None):
        out=[]
        for c in rows:
            sha=c["sha"]
            z,ctx,k,y,paths=full[sha]
            B=weights if isinstance(weights,np.ndarray) else weights[mapping[sha]]
            v=z@softmax(ctx[:len(B)]@B)
            out.append(rank_counts(v,paths,c["gold"],sha))
            if output:
                output.mkdir(exist_ok=True)
                (output/(sha+".json")).write_text(json.dumps(dict(sha=sha,paths=paths.tolist(),scores=v.tolist(),
                                seconds=0,latency_measured=False)))
        arr=np.stack(out)
        return {"caught":(arr>0).sum(axis=0).tolist(),"files":arr.sum(axis=0).tolist()}
    oof={}
    trained={}
    for form in ("equal","constant","conditioned_shrunk","conditioned"):
        fits={}
        for fold in range(3):
            fits[fold]=fit([r for sha,r in compact.items() if mapping[sha]!=fold],len(channels),form)
        oof[form]=counts(phases["train"],fits)
        trained[form]=fits
    selected=max(oof,key=lambda f:(oof[f]["caught"][0],oof[f]["files"][0],oof[f]["caught"][1]))
    B=fit(list(compact.values()),len(channels),selected)
    decision=dict(channels=channels,form=selected,weights=B.tolist(),oof=oof)
    (args.out/"decision.json").write_text(json.dumps(decision,indent=2))
    outcome={"train":counts(phases["train"],trained[selected],args.out/"train")}
    for stage in ("dev","retro"):
        outcome[stage]=counts(phases[stage],B,args.out/stage)
    (args.out/"metrics.json").write_text(json.dumps(dict(**decision,results=outcome),indent=2))
    print("chosen",selected,channels,outcome,flush=True)


if __name__=="__main__":
    main()
