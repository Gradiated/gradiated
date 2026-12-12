"""Choose the cheapest viable inference cap using only earlier branch-held-out rankings."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata
from graph_heuristic import score
from portfolio import orders,nested


def read(path):return json.loads(path.read_bytes())


def evaluate(data,n0,horizon):
    n=data/"night";test="dev" if horizon=="temporal" else "retro"
    foldmap=read(n/"choice/folds.json");foldspec=read(n0/"cap-fit-meta"/(horizon+"-folds.json"))
    fitted=read(n/"portfolio-failure-focused/decision.json"); caps=(4,8,16,32,"all")
    output={};errors=defaultdict(list)
    for phase in ("train",test):
        root={"train":n/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}[phase]
        native=read(n/"portfolio-failure-focused/metrics.json")["results"][phase]
        samples=read(root/"cases.json");by=defaultdict(list);length=[]
        dense=n0/"remote/hard-queries"/(horizon+"-failure-focused")
        for c in samples:
            s=c["sha"];cpu=read(n/"mix-coverage-cpu"/phase/(s+".json"))
            pr=foldmap[s] if phase=="train" else -1
            cfg=foldspec[str(pr)] if phase=="train" else fitted
            graphdir="oof-scores" if phase=="train" else phase+"-scores"
            bag=read(n/"graph-bag"/graphdir/(s+".json"));paths=np.asarray(bag["paths"])
            with np.load(n/"dependencies"/(s+".npz")) as f:
                assert np.array_equal(paths,f["paths"]) and cpu["paths"]==bag["paths"]
                diff=score(f["x"])["symbol_diffusion"]
            with np.load(dense/f"fold-{pr}"/"epoch-7"/phase/(s+".npz")) as f:full=f["values"][:,1]
            with np.load(n0/"remote/query-cap"/horizon/phase/(s+".npz")) as f:
                raw={k:f[f"cap_{k}"] for k in caps[:-1]};length.append(int(f["windows"]))
            raw["all"]=full
            y=np.isin(paths,c["gold"]);cuts=np.maximum(1,(len(paths)*np.array([.01,.05,.1])).astype(int));k=cuts[0]
            graph=rankdata(-np.asarray(bag["scores"]));tie=np.random.default_rng(zlib.crc32(s.encode())).random(len(paths))
            for cap,v in raw.items():
                if cap!="all" and cap>=length[-1]:errors[phase].append(float(max(abs(v-full))))
                enc=.5/(k+graph)+.5/(k+rankdata(-v))
                order=nested(*orders(np.column_stack((cpu["scores"],enc,diff)),s,[cfg["prefix"],cfg["continuation"]]),k)
                solo=np.lexsort((tie,-v))
                for method,ids in (("retriever",solo),("portfolio",order)):
                    by[cap,method].append(np.cumsum(y[ids])[cuts-1])
        part={}
        for cap in caps:
            m={}
            for method in ("retriever","portfolio"):
                mat=np.stack(by[cap,method]);m[method]=dict(caught=(mat>0).sum(axis=0).tolist(),files=mat.sum(axis=0).tolist())
            m["query_windows"]=sum(length) if cap=="all" else sum(min(cap,v) for v in length)
            part[str(cap)]=m
        assert all(part["all"]["portfolio"][k]==native[k] for k in ("caught","files"))
        output[phase]=dict(changes=len(samples),budgets=part,max_abs_score_error_for_untruncated_cases=max(errors[phase],default=None))
    candidates=output["train"]["budgets"];ref=np.array(candidates["all"]["portfolio"]["caught"])
    choice=next(str(k) for k in caps if np.all(np.array(candidates[str(k)]["portfolio"]["caught"])>=ref-1))
    output["selected_cap"]=choice
    return output


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.data/"night"
    report={k:evaluate(d,n,k) for k,d in (("temporal",n/"temporal"),("full",a.data))}
    a.out.write_text(json.dumps(report,indent=2)+"\n")


if __name__=="__main__":main()
