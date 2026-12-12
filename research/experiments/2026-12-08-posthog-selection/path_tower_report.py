"""Compare the repository-trained path retriever with untuned overlap and frozen full-file selectors."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata


def read(p):return json.loads(p.read_bytes())


def evaluate(data,model,scope):
    n=data/"night"; test="dev" if scope=="temporal" else "retro"
    folds=read(n/"choice/folds.json")
    weights=(0,.125,.25,.5,.75,1)
    sources=("lexical",0,2,8)
    candidates=[(base,src,w) for base in ("cpu","portfolio") for src in sources for w in weights]
    results={}
    for phase in ("train",test):
        root={"train":n/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}[phase]
        records=read(root/"cases.json");rows=[]
        for c in records:
            s=c["sha"];cpu=read(n/"mix-coverage-cpu"/phase/(s+".json"));paths=np.asarray(cpu["paths"]);length=len(paths)
            k=max(1,int(.01*length));limits=np.maximum(1,(length*np.array([.01,.05,.10])).astype(int));target=np.isin(paths,c["gold"])
            prior=read(n/"portfolio-failure-focused"/phase/(s+".json"))["paths"];ix={p:i for i,p in enumerate(paths)}
            base={"cpu":1/(k+rankdata(-np.asarray(cpu["scores"]))),"portfolio":np.zeros(length)}
            base["portfolio"][[ix[p] for p in prior]]=1/(k+np.arange(1,len(prior)+1))
            source={};fold=folds[s] if phase=="train" else -1
            for src in sources:
                folder=model/scope/("lexical" if src=="lexical" else f"fold-{fold}/epoch-{src}")/phase
                with np.load(folder/(s+".npz")) as f:v=f["scores"]
                assert v.shape==(length,) and np.isfinite(v).all()
                source[src]=1/(k+rankdata(-v))
            tie=np.random.default_rng(zlib.crc32(s.encode())).random(length)
            counts=np.stack([np.cumsum(target[np.lexsort((tie,-((1-w)*base[b]+w*source[t])))])[limits-1] for b,t,w in candidates])
            rows.append((s,counts))
        results[phase]=rows
    def outcome(rows,key):
        vec=np.stack([v[key] for s,v in rows]);return dict(changes=len(rows),caught=(vec>0).sum(axis=0).tolist(),files=vec.sum(axis=0).tolist())
    def choose(rows,allowed):
        return max(allowed,key=lambda j:(outcome(rows,j)["caught"][0],outcome(rows,j)["files"][0],outcome(rows,j)["caught"][1],-candidates[j][2],-j))
    labels={"lexical_alone":[candidates.index(("cpu","lexical",1))],"pretrained_alone":[candidates.index(("cpu",0,1))],
            "tuned_alone":[candidates.index(("cpu",i,1)) for i in (0,2,8)]}
    for base in ("cpu","portfolio"):
        labels[base]=[candidates.index((base,"lexical",0))]
        labels[base+"_plus_lexical"]=[i for i,(b,s,w) in enumerate(candidates) if b==base and s=="lexical"]
        labels[base+"_plus_tower"]=[i for i,(b,s,w) in enumerate(candidates) if b==base and s!="lexical"]
    report={}
    for method,valid in labels.items():
        fit=choose(results["train"],valid);oof=[]
        for fold in range(3):
            selected=choose([(s,v) for s,v in results["train"] if folds[s]!=fold],valid)
            oof.extend([(s,v[selected:selected+1]) for s,v in results["train"] if folds[s]==fold])
        report[method]=dict(choice=candidates[fit],earlier_branch_held_out=outcome(oof,0),evaluation=outcome(results[test],fit))
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("data",type=Path);p.add_argument("out",type=Path)
    a=p.parse_args();n=a.data/"night";model=n/"path-tower-input/model"
    result={k:evaluate(d,model,k) for k,d in (("temporal",n/"temporal"),("full",a.data))}
    result["training"]=read(model/"pretraining.json");result["cpu"]=read(model/"resident-cpu.json")
    prev=result["temporal"]["portfolio"]["evaluation"]["caught"]
    cur=result["temporal"]["portfolio_plus_tower"]["evaluation"]["caught"]
    result["fresh_advance"]=cur[0]>prev[0] and cur[1]>=prev[1]-1
    a.out.write_text(json.dumps(result,indent=2)+"\n")


if __name__=="__main__":main()
