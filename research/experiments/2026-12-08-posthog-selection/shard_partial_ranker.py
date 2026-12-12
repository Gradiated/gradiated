"""Fit a whole-inventory ranker with exact fail files and independently disjoint CI shard labels."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.optimize import minimize
from scipy.stats import rankdata
from graph_heuristic import score


def example(c, lexical, graph, weak=None):
    sha=c["sha"]
    with np.load(lexical/(sha+".npz")) as l,np.load(graph/(sha+".npz")) as g:
        paths=l["paths"].tolist()
        assert paths==g["paths"].tolist() and len(paths)==c["n_universe_run"]
        inputs=np.column_stack([l["x"],g["x"]])
        graph_value=score(g["x"])["symbol_diffusion"]
    n=len(paths)
    r=rankdata(-inputs,axis=0,method="average")
    x=np.ascontiguousarray(np.log((n+.5)/(.5+r)),dtype=np.float32)
    prior=np.log((n+.5)/(.5+rankdata(-graph_value))).astype(np.float32)
    if weak:
        shard=np.asarray(weak["assigned"])
        assert len(shard)==n
        labels=[np.flatnonzero(shard==i) for i in weak["failed"]]
    else:labels=[np.flatnonzero(np.isin(paths,c["gold"]))]
    assert all(len(y)>0 for y in labels)
    return dict(sha=sha,branch=c["branch"],x=x,prior=prior,labels=labels,paths=paths)


def fit(known,coarse,weight):
    samples=[(r,1/len(known)) for r in known]
    if weight:
        samples.extend((r,weight/len(coarse)) for r in coarse)
    def loss(par):
        theta=par.astype(np.float32)
        value=.04*(theta@theta);grad=.08*theta
        for r,w in samples:
            z=r["x"]@theta+r["prior"]
            z-=z.max()
            prob=np.exp(z);prob/=prob.sum()
            dz=prob.copy()
            for indexes in r["labels"]:
                mass=max(float(prob[indexes].sum()),1e-20)
                factor=1/len(r["labels"])
                value-=w*factor*np.log(mass)
                dz[indexes]-=factor*prob[indexes]/mass
            grad+=w*(r["x"].T@dz)
        return float(value),grad.astype(float)
    result=minimize(loss,np.zeros(known[0]["x"].shape[1]),method="L-BFGS-B",jac=True,
                    options={"maxiter":48,"ftol":2e-7,"gtol":1e-4})
    assert np.isfinite(result.fun)
    return result.x.astype(np.float32)


def main():
    parser=argparse.ArgumentParser()
    for arg in ("data","weak","out"):parser.add_argument(arg,type=Path)
    a=parser.parse_args();n=a.data/"night";a.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads((a.weak/"shards.json").read_text())
    extras=[example(c,a.weak/"lexical",a.weak/"dependencies",spec[c["sha"]]) for c in json.loads((a.weak/"cases.json").read_text())]
    assert extras
    roots={"train":n/"mining","dev":a.data/"resume/qwen-ft/dev","retro":a.data/"resume/allfiles"}
    data={phase:[example(c,n/"portable/cache",n/"dependencies") for c in json.loads((root/"cases.json").read_text())] for phase,root in roots.items()}
    for rows in data.values():
        assert not {r["branch"] for r in rows}&{r["branch"] for r in extras}
    for phase,rows in data.items():
        for r in rows:
            p=n/"portfolio-failure-focused-full"/phase/(r["sha"]+".json")
            ref=json.loads(p.read_text());assert ref["paths"]==r["paths"]
            r["base"]=rankdata(-np.asarray(ref["scores"]))
    folds=json.loads((n/"choice/folds.json").read_text())
    weights=(0.,.25,1.)
    mixes=(0.,.0625,.125,.25,.5,1.)
    def stats(r,theta):
        size=len(r["paths"]);cut=max(1,int(size*.01))
        neural=rankdata(-(r["x"]@theta+r["prior"]))
        tie=np.random.default_rng(zlib.crc32(r["sha"].encode())).random(size)
        obs={}
        for alpha in mixes:
            scores=(1-alpha)/(cut+r["base"])+alpha/(cut+neural)
            order=np.lexsort((tie,-scores))
            obs[alpha]=[len(set(order[:max(1,int(size*b))]).intersection(r["labels"][0])) for b in (.01,.05,.10)]
        return obs
    def aggregate(byrow):
        result={}
        for mix in mixes:
            arr=np.array([v[mix] for v in byrow])
            result[mix]=dict(caught=(arr>0).sum(0).tolist(),files=arr.sum(0).tolist())
        return result
    policies={};hold={}
    for weight in weights:
        oof=[]
        for fold in sorted({folds[r["sha"]] for r in data["train"]}):
            training=[r for r in data["train"] if folds[r["sha"]]!=fold]
            test=[r for r in data["train"] if folds[r["sha"]]==fold]
            theta=fit(training,extras,weight)
            oof.extend(stats(r,theta) for r in test)
        policies[weight]=aggregate(oof)
        model=fit(data["train"],extras,weight)
        hold[weight]={p:aggregate([stats(r,model) for r in rows]) for p,rows in data.items() if p!="train"}
        np.save(a.out/("coefficients-"+str(weight)+".npy"),model)
        print("weight",weight,"training standalone",policies[weight][1.],flush=True)
    def choose(opts):
        return max(opts,key=lambda k:(policies[k[0]][k[1]]["caught"][0],policies[k[0]][k[1]]["files"][0],
                   policies[k[0]][k[1]]["caught"][1],-k[0],-k[1]))
    winner=choose([(w,v) for w in weights for v in mixes])
    supervised=choose([(0.,v) for v in mixes])
    primary=choose([(w,1.) for w in weights])
    result=dict(weak_changes=len(extras),training_changes=len(data["train"]),oof=policies,choices={"joint":winner,"no_extra":supervised,"standalone":primary},results={})
    for phase in ("dev","retro"):
        result["results"][phase]={k:hold[w][phase][v] for k,(w,v) in result["choices"].items()}
        result["results"][phase]["standalone_control"]=hold[0.][phase][1.]
        result["results"][phase]["original_portfolio"]=hold[0.][phase][0.]
    (a.out/"metrics.json").write_text(json.dumps(result,indent=2)+"\n")
    print(result["choices"],result["results"],flush=True)


if __name__=="__main__":main()
