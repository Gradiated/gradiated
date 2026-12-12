"""Learn an empirical probability of detecting a covered edit and transfer it to actual PR diffs."""
import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold

from coverage_features import ancestor_lookup
from dependency import git, tree
from line_features import LineCoverage, lines, remap, touched
from mutation_driver import choices
from portable import tokens


def operation(old):
    if old in ("true","false"): return 1
    if old in ("===","!=="): return 2
    if old in ("<",">","<=",">="): return 3
    if old in ("+","-"): return 4
    return 0


@lru_cache(maxsize=40000)
def proximity(module,suite):
    a=module.split("/");b=suite.split("/")
    depth=0
    for x,y in zip(a[:-1],b[:-1]):
        if x!=y: break
        depth+=1
    aw,bw=tokens(a[-1].split(".")[0]),tokens(b[-1].split(".")[0])
    return depth/max(1,len(a)-1),float(a[:-1]==b[:-1]),len(aw&bw)/max(1,len(aw|bw))


class Effects(LineCoverage):
    def __init__(self,path,sha,repo):
        super().__init__(path,sha,repo)
        self.repo=repo
        self.sha=sha
        self.edges={}

    def module(self,module):
        if module not in self.edges:
            covered=defaultdict(list)
            for s,spans in self.modules.get(module,()):
                covered[s].extend(spans.tolist())
            length=len(lines(self.repo,self.blobs[module])) if module in self.blobs else 0
            edges={}
            for s,spans in covered.items():
                intervals=[]
                for lo,hi in sorted(spans):
                    if intervals and lo<=intervals[-1][1]+1: intervals[-1][1]=max(hi,intervals[-1][1])
                    else: intervals.append([lo,hi])
                ar=np.asarray(intervals,dtype=int)
                base=[np.log1p(self.sizes[s]),min(1,(ar[:,1]-ar[:,0]+1).sum()/max(1,length)),
                      np.log1p(len(self.sizes)/(len(covered)+.5)),*proximity(module,s)]
                edges[s]=(ar,base)
            self.edges[module]=edges
        return self.edges[module]

    def rows(self,module,loc,op):
        edges=self.module(module)
        if not edges: return [],np.empty((0,13))
        who=[];rows=[];hit=[]
        for suite,(spans,base) in edges.items():
            idx=np.searchsorted(spans[:,0],loc,side="right")-1
            present=idx>=0 and loc<=spans[idx,1]
            who.append(suite);rows.append(base);hit.append(present)
        h=np.asarray(hit)
        rare=np.log1p(len(self.sizes)/(h.sum()+.5))
        frac=h.mean()
        common=np.tile(np.asarray([int(op==i) for i in range(1,5)]),(len(who),1))
        x=np.column_stack([np.asarray(rows),h,rare*h,np.full(len(who),frac),common])
        assert x.shape==(len(who),13)
        return who,x


def fit(repo,snapshots,coverage,raw,out,use):
    xs=[];ys=[];groups=[];weights=[]
    stats=Counter()
    for name in use:
        cap=Effects(coverage/name,snapshots[name],repo)
        for f in sorted((raw/name).glob("*.json")):
            if f.name=="planned.json": continue
            r=json.loads(f.read_text())
            assert r["snapshot"]==snapshots[name]
            who,x=cap.rows(r["module"],r["line"],operation(r["old"]))
            idx={p:i for i,p in enumerate(who)}
            y=[];chosen=[]
            for p,status in r["first"].items():
                stats["attempted_file_pairs"]+=1
                if status=="pass": value=0
                elif p in r["detected"]: value=1
                else: continue
                stats["measured_non_detections" if not value else "confirmed_detections"]+=1
                if p in idx:
                    chosen.append(idx[p]);y.append(value)
            if chosen:
                xs.append(x[chosen]);ys.extend(y);groups.extend([r["module"]]*len(chosen))
                weights.extend([1/len(chosen)]*len(chosen))
            stats["mutations"]+=1
    X=np.concatenate(xs); y=np.asarray(ys);g=np.asarray(groups);w=np.asarray(weights)
    assert len(set(y))==2 and len(set(g))>=5
    def train(ii):
        scale=np.maximum(.05,X[ii].std(0));center=X[ii].mean(0)
        model=LogisticRegression(C=.55,max_iter=500).fit((X[ii]-center)/scale,y[ii],sample_weight=w[ii]/w[ii].mean())
        return center,scale,model
    oof=np.zeros(len(y))
    for tr,val in GroupKFold(5).split(X,y,g):
        center,scale,model=train(tr)
        oof[val]=model.predict_proba((X[val]-center)/scale)[:,1]
    center,scale,model=train(np.arange(len(y)))
    result=dict(snapshots=use,stats=dict(stats),edges=len(y),positive_edges=int(y.sum()),heldout_module_auc=float(roc_auc_score(y,oof)),
                center=center.tolist(),scale=scale.tolist(),coefficients=model.coef_[0].tolist(),intercept=float(model.intercept_[0]))
    out.write_text(json.dumps(result,indent=2))
    print("mutation training",result["stats"],"edges",len(y),"detected",int(y.sum()),"oof AUC",result["heldout_module_auc"],flush=True)


def apply(repo,snapshots,coverage,dataset,cases_file,model_path,out):
    model=json.loads(model_path.read_text())
    w=np.asarray(model["coefficients"])/model["scale"]
    intercept=model["intercept"]-w@model["center"]
    prior=ancestor_lookup(repo,snapshots)
    @lru_cache(maxsize=1)
    def load(name): return Effects(coverage/name,snapshots[name],repo)
    out.mkdir(exist_ok=True,parents=True)
    for c in sorted(json.loads((dataset/cases_file).read_text()),key=lambda x:x.get("day","")):
        sha=c["sha"];dest=out/(sha+".npz")
        if dest.exists(): continue
        base=c["merge_base"];name=prior(base)
        with gzip.open(dataset/"inputs"/(sha+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
        result=np.zeros((len(paths),14),np.float32)
        ids={p:i for i,p in enumerate(paths)}
        if name:
            cap=load(name); current=tree(repo,base)
            for suite,i in ids.items(): result[i,:2]=(suite in cap.inventory,suite in cap.sizes)
            for module in sorted(set(c["src"]) & cap.modules.keys() & current.keys() & cap.blobs.keys()):
                original=lines(repo,current[module])
                patch=git(repo,"diff","--no-ext-diff","--no-textconv","--no-renames","--no-color","-U0",base,sha,"--",module)
                for kind,spots in enumerate(touched(patch,original)):
                    # Bound very broad/generated edits by a reproducible uniform hash sample.
                    mapped=remap(repo,current[module],cap.blobs[module],spots)
                    sample=sorted(mapped,key=lambda v:hashlib.sha256(f"{module}/{v}".encode()).digest())[:12]
                    values=[]
                    for pos in sample:
                        orig=lines(repo,cap.blobs[module])[pos-1].decode(errors="replace")
                        ops=choices(orig)
                        op=operation(ops[0][2]) if ops else 0
                        who,x=cap.rows(module,pos,op)
                        idx=np.array([ids.get(p,-1) for p in who],dtype=int)
                        valid=(idx>=0) & (x[:,6]>0)
                        if not np.any(valid): continue
                        ix=idx[valid]
                        p=1/(1+np.exp(-np.clip(intercept+x[valid]@w,-30,30)))
                        values.extend(zip(ix,p))
                    if values:
                        visits=defaultdict(list)
                        for i,p in values: visits[i].append(p)
                        start=2+kind*6
                        for i,prob in visits.items():
                            result[i,start]+=1
                            result[i,start+1]+=len(prob)/len(sample)
                            result[i,start+2]=max(result[i,start+2],max(prob))
                            result[i,start+3]+=np.mean(prob)
                            result[i,start+4]+=np.sum(prob)/len(sample)
                            result[i,start+5]=max(result[i,start+5],np.mean(prob))
        temp=dest.with_suffix(".tmp.npz")
        assert np.isfinite(result).all()
        np.savez_compressed(temp,paths=paths,x=result);temp.replace(dest)
        print(sha[:10],name,int((result[:,2]>0).sum()),flush=True)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("repo",type=Path);parser.add_argument("coverage",type=Path);parser.add_argument("snapshots",type=Path)
    p=parser.add_subparsers(dest="action",required=True)
    t=p.add_parser("fit");t.add_argument("raw",type=Path);t.add_argument("out",type=Path);t.add_argument("names",nargs="+")
    a=p.add_parser("features");a.add_argument("dataset",type=Path);a.add_argument("model",type=Path);a.add_argument("out",type=Path);a.add_argument("--cases",default="cases.json")
    args=parser.parse_args();shas=json.loads(args.snapshots.read_text())
    if args.action=="fit": fit(args.repo,shas,args.coverage,args.raw,args.out,args.names)
    else: apply(args.repo,shas,args.coverage,args.dataset,args.cases,args.model,args.out)


if __name__=="__main__":
    main()
