"""Follow current imports into modules that a previous passing run actually exercised."""
import gzip
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy.sparse import coo_matrix
from coverage_features import run_features
from dependency import build, ENV


class RuntimeReach:
    def __init__(self,path,sha,repo):
        meta=json.loads((path/"inventory.json").read_text())
        assert meta["sha"]==sha
        self.suites=meta["paths"]
        self.suite_index={s:i for i,s in enumerate(self.suites)}
        modules={}
        rows=[];cols=[];active=[]
        self.passing=set()
        for f in sorted((path/"suites").glob("*.json.gz")):
            with gzip.open(f,"rt") as fp: r=json.load(fp)
            if not r["passed"] or not r["modules"]: continue
            suite=r["suite"]
            assert suite not in self.passing and suite in self.suite_index
            self.passing.add(suite)
            merged={}
            for name,called,total,_ in r["modules"]:
                merged[name]=max(merged.get(name,0.),max(.01,called/max(1,total)))
            for name,used in merged.items():
                rows.append(self.suite_index[suite]);cols.append(modules.setdefault(name,len(modules)));active.append(used)
        self.names=list(modules)
        self.rows=np.asarray(rows,dtype=int);self.cols=np.asarray(cols,dtype=int)
        frequency=np.bincount(self.cols,minlength=len(modules))
        size=len(self.passing)
        self.weights=np.log1p(size/(frequency[self.cols]+.5)) * np.sqrt(active)
        self.specific=frequency[self.cols]<=max(1,size*.1)
        shape=(len(self.suites),len(modules))
        self.w=coo_matrix((self.weights,(self.rows,self.cols)),shape=shape).tocsr()
        self.narrow=coo_matrix((self.weights*self.specific,(self.rows,self.cols)),shape=shape).tocsr()
        self.cache={}

    def features(self,repo,case,paths):
        with subprocess.Popen(["git","-C",str(repo),"cat-file","--batch"],env=ENV,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as pipe:
            g,*_=build(repo,case,self.names,self.cache,pipe,False)
            pipe.stdin.close()
        # First column is a changed-module indicator. The following six use the current static graph.
        exact=g[:,2:3]
        named=np.expm1(g[:,4:15:2].astype(float))/100.
        raw=np.expm1(g[:,3:15:2].astype(float))/100.
        signals=np.column_stack([exact,named,raw@(.5**np.arange(6))])
        summed=np.log1p(self.w@signals)
        narrow=np.log1p(self.narrow@signals)
        decay=named@(.5**np.arange(6)) + exact[:,0]
        strongest=np.zeros(len(self.suites))
        np.maximum.at(strongest,self.rows,self.weights*decay[self.cols])
        norm=np.sqrt(1+np.asarray(self.w.sum(1)).reshape(-1))
        feats=np.column_stack((summed,narrow,np.log1p(strongest),np.log1p((self.w@decay)/norm)))
        result=np.zeros((len(paths),20),np.float32)
        for i,p in enumerate(paths):
            idx=self.suite_index.get(p)
            if idx is not None:
                result[i,:2]=[1,p in self.passing]
                result[i,2:]=feats[idx]
        return result


if __name__=="__main__":
    run_features(RuntimeReach,20)
