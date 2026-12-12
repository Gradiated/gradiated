"""Measure failure recall when suites compete for a fixed sum of measured worker milliseconds."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata

from coverage_features import ancestor_lookup
from suite_cost_report import summarize_snapshot


def select(order,cost,limits,positives):
    seen=np.zeros(len(order),dtype=bool)
    spent=0.; records=[]
    for limit in limits:
        for i in order:
            if not seen[i] and spent+cost[i]<=limit:
                seen[i]=True;spent+=cost[i]
        records.append([int(np.sum(positives & seen)),int(seen.sum()),float(spent),float(limit)])
    return np.asarray(records)


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","data","timings","out"): parser.add_argument(arg,type=Path)
    parser.add_argument("--portfolio",action="store_true")
    parser.add_argument("--focused", action="store_true")
    parser.add_argument("--sharded", action="store_true")
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data=args.data;n=data/"night"
    roots={"train":n/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    pins=json.loads(Path(__file__).with_name("coverage_snapshots.json").read_text())
    shas={p.name:pins[p.name] for p in args.timings.iterdir() if p.name in pins}
    prior=ancestor_lookup(args.repo,shas)
    cost={k:summarize_snapshot(args.timings/k,sha)[0] for k,sha in shas.items()}
    alphas=(0.,.125,.25,.5,.75,1.)
    methods=["cpu","code_encoder","graph","astra"]
    if args.portfolio: methods[-1:-1]=["portfolio-initialized","portfolio-replay-only"]
    if args.focused: methods.insert(0,"portfolio-failure-focused")
    baselines=["astra"]
    if args.sharded:
        methods.append("astra-shard-module")
        baselines.append("astra-shard-module")
    def ranking(method,phase,sha):
        if method=="cpu": folder=n/"mix-coverage-cpu"/phase
        elif method=="code_encoder": folder=n/"query-eval-initialized"/phase
        elif method=="graph": folder=n/"graph-bag"/{"train":"oof-scores","retro":"retro-scores","dev":"dev-scores"}[phase]
        elif method.startswith("portfolio-"): folder=n/(method+"-full")/phase
        elif method=="astra-shard-module": folder=n/("astra-shard-module-"+phase)
        else: folder=n/("ref-module-astra-"+phase)
        return json.loads((folder/(sha+".json")).read_text())
    def evaluate(phase,settings):
        out={k:[] for k in settings};overall=Counter()
        for c in json.loads((roots[phase]/"cases.json").read_text()):
            name=prior(c["merge_base"])
            overall["all_changes"]+=1
            if not name: continue
            with gzip.open(roots[phase]/"inputs"/(c["sha"]+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
            covered=np.array([p in cost[name] for p in paths])
            valid=np.asarray(paths)[covered]
            t=np.array([cost[name][p] for p in valid])
            y=np.isin(valid,c["gold"])
            overall.update(inventory_files=len(paths),timed_files=len(valid),gold_files=len(c["gold"]),timed_gold_files=int(y.sum()))
            if not np.any(y): continue
            overall["evaluable_timed_gold_files"]+=int(y.sum())
            overall["evaluable_changes"]+=1
            limits=t.sum()*np.array([.01,.05,.10])
            tie=np.random.default_rng(zlib.crc32(c["sha"].encode())).random(len(paths))[covered]
            by={}
            for method,alpha in settings:
                if method not in by:
                    r=ranking(method,phase,c["sha"]); assert r["paths"]==paths
                    by[method]=rankdata(-np.asarray(r["scores"])[covered])
                k=max(1,int(len(valid)*.01))
                score=-np.log(.5*k+by[method])-alpha*np.log(t/np.median(t))
                ix=np.lexsort((tie,-score))
                out[method,alpha].append(select(ix,t,limits,y))
        report={}
        for key,rows in out.items():
            a=np.stack(rows)
            report[key]=dict(caught=(a[:,:,0]>0).sum(axis=0).tolist(),files=a[:,:,0].sum(axis=0).astype(int).tolist(),
                             median_selected_files=np.median(a[:,:,1],axis=0).tolist(),
                             time_used_over_cap=(a[:,:,2].sum(axis=0)/a[:,:,3].sum(axis=0)).tolist())
        return report,dict(overall)
    train_methods=[m for m in methods if m not in baselines]
    measured,training_basis=evaluate("train",[(m,a) for m in train_methods for a in alphas])
    chosen={m:max(alphas,key=lambda a:(measured[m,a]["caught"][0],measured[m,a]["files"][0],measured[m,a]["caught"][1],-a)) for m in train_methods}
    for method in baselines: chosen[method]=chosen["cpu"]
    (args.out/"decision.json").write_text(json.dumps(dict(alphas=chosen,training_basis=training_basis),indent=2))
    report=dict(selected=chosen,train_basis=training_basis,training_grid={str(k):v for k,v in measured.items()},results={})
    for phase in ("dev","retro"):
        settings=list(dict.fromkeys([(m,a) for m in methods for a in (0.,chosen[m])]))
        vals,basis=evaluate(phase,settings)
        report["results"][phase]=dict(basis=basis,methods={str(k):v for k,v in vals.items()})
    (args.out/"metrics.json").write_text(json.dumps(report,indent=2)+"\n")
    print("chosen",chosen,"retro",report["results"]["retro"],flush=True)


if __name__=="__main__":
    main()
