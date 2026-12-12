"""Fit and apply a fixed mixture of the locked selector and prior execution-context ranks."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import zlib

import numpy as np


VARIANTS={"exact":[1.,0.,0.],"lexical":[0.,1.,0.],"dense":[0.,0.,1.],"lexical_dense":[0.,.5,.5],
          "exact_lexical":[.5,.5,0.],"exact_dense":[.5,0.,.5],"exact_lexical_dense":[.5,.25,.25]}
SPECS=[dict(view="incumbent",weight=0.)]+[dict(view=v,weight=w) for v in VARIANTS for w in (.0625,.125,.25,.5,.75,1.)]


def reciprocal(values,valid,tie,cut):
    result=np.zeros(len(values))
    ids=np.flatnonzero(valid)
    order=ids[np.lexsort((tie[ids],-values[ids]))]
    result[order]=1/(cut+np.arange(1,len(ids)+1))
    return result


def signals(sha,repo,incumbent):
    with np.load(repo/"sparse"/(sha+".npz")) as fp:
        paths=fp["paths"].tolist();struct=fp["structural"];lexical=fp["sparse"]
    with np.load(repo/"dense-scores"/(sha+".npz")) as fp:
        assert paths==fp["paths"].tolist()
        dense=fp["values"];measured=fp["measured"]
    ids={p:i for i,p in enumerate(paths)};n=len(paths)
    tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n);k=max(1,int(.01*n))
    top=max(1,int(.10*n))
    source=json.loads(incumbent.read_text())
    if "scores" in source:
        assert source["paths"]==paths
        rank=np.lexsort((tie,-np.asarray(source["scores"])))[:top]
    else:
        assert source["n"]==n and len(source["paths"])>=top
        rank=np.asarray([ids[p] for p in source["paths"][:top]])
    base=np.zeros(n);base[rank]=1/(k+np.arange(1,top+1))
    exact=reciprocal(struct,struct>0,tie,k)
    lex=.4*lexical[:,0]+.6*lexical[:,1]
    neural=.4*dense[:,0]+.6*dense[:,2]
    components=np.stack((exact,reciprocal(lex,lex>0,tie,k),reciprocal(neural,measured,tie,k)))
    # An unobserved evidence source contributes no ranks.
    return paths,tie,base,{v:np.asarray(weights)@components for v,weights in VARIANTS.items()}


def ordering(base,extra,spec,tie,k):
    values=base if not spec["weight"] else (1-spec["weight"])*base+spec["weight"]*extra[spec["view"]]
    return np.lexsort((tie,-values))[:k]


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--decision",type=Path,help="Apply this fixed rule to still-blind fresh inputs")
    a=parser.parse_args();n=a.data/"night";f=n/"fresh-v2";t=n/"trace-retrieval";a.out.mkdir(exist_ok=True,parents=True)
    full=n/"portfolio-failure-focused-full";tem=n/"temporal/night/portfolio-failure-focused-full"
    if a.decision:
        fixed=json.loads(a.decision.read_text())["spec"];assert fixed in SPECS
        for c in json.loads((f/"blind-cases.json").read_text()):
            s=c["sha"];dest=a.out/(s+".json");inc=f/"portfolio-failure-focused/fresh"/dest.name
            if dest.exists() or not all(p.is_file() for p in (inc,t/"dense-scores"/(s+".npz"),t/"sparse"/(s+".npz"))):continue
            paths,tie,base,extra=signals(s,t,inc)
            rank=ordering(base,extra,fixed,tie,max(1,int(.10*len(paths))))
            tmp=dest.with_suffix(".tmp");tmp.write_text(json.dumps(dict(sha=s,n=len(paths),paths=[paths[i] for i in rank],seconds=0,latency_measured=False)))
            tmp.replace(dest)
        return
    def load(p):return json.loads(p.read_text())
    initial=load(n/"initial-at-freeze/ref-module-astra.json")
    recent={}
    for group in initial.values():
        assert group["eligible"]==group["paired"]
        for c in group.get("per_change",[]):
            if c["sha"] in recent:assert c["gold"]==recent[c["sha"]]["gold"]
            recent[c["sha"]]=dict(c,branch="pr-"+str(c["pr"]))
    prior=load(n/"mining/cases.json")
    fwd=load(n/"temporal/resume/qwen-ft/dev/cases.json")
    sets={"earlier_oof":(prior,full/"train"),"september_forward":(fwd,tem/"dev"),"first_release_development":(list(recent.values()),f/"portfolio-failure-focused/fresh"),
          "october_forward":(load(n/"temporal/resume/allfiles/cases.json"),tem/"retro"),
          "original_retrospective":(load(a.data/"resume/allfiles/cases.json"),full/"retro")}
    results={}
    for phase,(rows,folder) in sets.items():
        obs=[]
        for c in rows:
            s=c["sha"];paths,tie,base,extra=signals(s,t,folder/(s+".json"))
            y=np.isin(paths,c["gold"]);assert y.sum()==len(c["gold"])>0
            k=np.maximum(1,(len(paths)*np.array([.01,.05,.10])).astype(int))
            obs.append([np.cumsum(y[ordering(base,extra,spec,tie,k[-1])])[k-1] for spec in SPECS])
        arr=np.array(obs);hit=arr>0
        by=defaultdict(list)
        for i,r in enumerate(rows):by[r["branch"]].append(i)
        macro=np.stack([hit[idx].mean(axis=0) for idx in by.values()]).sum(axis=0)
        results[phase]=[dict(changes=len(rows),groups=len(by),caught=hit[:,i].sum(0).tolist(),files=arr[:,i].sum(0).tolist(),group_weighted_catches=macro[i].tolist()) for i,_ in enumerate(SPECS)]
    def key(i):
        sep=results["september_forward"][i]["group_weighted_catches"]
        recent=results["first_release_development"][i]["group_weighted_catches"]
        spec=SPECS[i];complexity=sum(v>0 for v in VARIANTS.get(spec["view"],[]))
        return round(sep[0]+recent[0],8),results["earlier_oof"][i]["caught"][0],round(sep[1]+recent[1],8),-complexity,-spec["weight"]
    best=max(range(len(SPECS)),key=key)
    picked=dict(spec=SPECS[best],index=best,key=key(best),initial_label_source_sha256=hashlib.sha256((n/"initial-at-freeze/ref-module-astra.json").read_bytes()).hexdigest(),
                incumbent="portfolio-failure-focused",profile_id_sha256=hashlib.sha256((t/"ids.json").read_bytes()).hexdigest())
    (a.out/"decision.json").write_text(json.dumps(picked,indent=2))
    report=dict(**picked,results={p:dict(incumbent=v[0],chosen=v[best]) for p,v in results.items()},specs=SPECS,grid=results)
    (a.out/"metrics.json").write_text(json.dumps(report,indent=2))
    print(report["spec"],report["results"],flush=True)


if __name__=="__main__":main()
