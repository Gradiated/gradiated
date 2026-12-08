"""Path affinities from dated mainline commit/file incidence and latent co-change factors."""
import argparse
from collections import defaultdict
import gzip
import json
from pathlib import Path
import numpy as np
from scipy import sparse
from sklearn.utils.extmath import randomized_svd
from sklearn.preprocessing import normalize


def directory(path):
    return "dir:"+path.rpartition("/")[0]


class History:
    def __init__(self,rows):
        # The file and its immediate directory each vote in the older commit.
        self.ids={}
        indices=[];values=[];bounds=[0]
        for r in rows:
            paths=r["paths"]
            dirs={directory(p) for p in paths}
            for p in paths:
                indices.append(self.ids.setdefault(p,len(self.ids)));values.append(1.)
            for p in sorted(dirs):
                indices.append(self.ids.setdefault(p,len(self.ids)));values.append(.4)
            bounds.append(len(values))
        a=sparse.csr_matrix((np.array(values,"float32"),np.array(indices,"int32"),np.array(bounds,"int32")),
                            shape=(len(rows),len(self.ids)))
        self.freq=np.asarray((a>0).sum(axis=0)).ravel()
        idf=np.log1p(a.shape[0]/np.maximum(1,self.freq))
        self.A=normalize(a.multiply(idf).tocsr(),copy=False)
        self.AT=self.A.T.tocsr()
        degree=np.asarray(self.A.sum(axis=0)).ravel()
        self.inverse=1/np.maximum(degree,1)
        _,singular,vt=randomized_svd(self.A,n_components=min(96,min(a.shape)-1),n_iter=3,random_state=451)
        self.factors=(vt.T*np.sqrt(singular)).astype(np.float32)
        self.units={width:normalize(self.factors[:,:width],axis=1) for width in (24,96)}

    def compute(self,sources,tests):
        n=len(self.ids)
        src=[self.ids[p] for p in set(sources) if p in self.ids]
        dirs=[self.ids[p] for p in {directory(s) for s in sources} if p in self.ids]
        exact=np.array([self.ids.get(p,-1) for p in tests]);area=np.array([self.ids.get(directory(p),-1) for p in tests])
        def lookup(vector,idx):
            return np.where(idx>=0,vector[np.maximum(idx,0)],0.)
        columns=[np.log1p(lookup(self.freq,exact)),np.log1p(lookup(self.freq,area))]
        for seed in [src,dirs]:
            x=np.zeros(n,dtype=np.float32)
            x[seed]=1/max(1,len(seed))
            hit=self.A@x
            step=self.AT@hit
            propagated=self.AT@(self.A@(step*self.inverse))
            for v in (step,propagated):
                columns.extend([np.log1p(lookup(v,exact)),np.log1p(lookup(v*self.inverse,exact)),
                                np.log1p(lookup(v*self.inverse,area))])
            for width,u in self.units.items():
                q=u[seed].mean(axis=0) if seed else np.zeros(u.shape[1],dtype=np.float32)
                norm=np.linalg.norm(q)
                latent=u@(q/max(1e-8,norm))
                columns.extend([lookup(latent,exact),lookup(latent,area)])
        return np.ascontiguousarray(np.column_stack(columns),dtype=np.float32)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("history",type=Path);parser.add_argument("out",type=Path)
    parser.add_argument("--through",default="2026-10")
    parser.add_argument("--fresh",type=Path)
    a=parser.parse_args();n=a.data/"night";a.out.mkdir(exist_ok=True,parents=True)
    with gzip.open(a.history,"rt") as fp:historical=list(map(json.loads,fp))
    stages=[n/"mining",a.data/"resume/qwen-ft/dev",a.data/"resume/allfiles"]
    records=(json.loads((a.fresh/"blind-cases.json").read_text()) if a.fresh else
             [c for path in stages for c in json.loads((path/"cases.json").read_text())])
    groups=defaultdict(list)
    for c in records:
        if not (a.out/(c["sha"]+".npz")).exists():groups[min(c["day"][:7],a.through)].append(c)
    for month,cases in sorted(groups.items()):
        selected=[r for r in historical if r["month"]<month]
        model=History(selected)
        for c in cases:
            sha=c["sha"]
            if a.fresh:
                with gzip.open(a.fresh/"inputs"/(sha+".json.gz"),"rt") as fp:paths=np.asarray(json.load(fp)["paths"])
            else:
                with np.load(n/"portable/cache"/(sha+".npz")) as f:paths=f["paths"]
            features=model.compute(c["src"],paths)
            assert np.isfinite(features).all() and len(paths)==c["n_universe_run"]
            tmp=a.out/(sha+".tmp.npz")
            np.savez_compressed(tmp,paths=paths,x=features)
            tmp.replace(a.out/(sha+".npz"))
        print(month,len(selected),"historical changes",len(cases),"scored",flush=True)
if __name__=="__main__":main()
