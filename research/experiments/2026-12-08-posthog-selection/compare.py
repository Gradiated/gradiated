"""Paired change catch, failing-file recall and branch-bootstrap uncertainty."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np

def measure(cases,folders):
    k_values=[.01,.05,.1]
    per={}
    elapsed={}
    for name,folder in folders.items():
        rows=[]
        times=[]
        for c in cases:
            r=json.loads((folder/(c["sha"]+".json")).read_text())
            n=c["n_universe_run"]
            paths=r["paths"]
            assert len(paths)==len(set(paths))
            if "scores" in r:
                assert len(paths)==len(r["scores"])==n and np.isfinite(r["scores"]).all()
                tie=np.random.default_rng(zlib.crc32(c["sha"].encode())).random(n)
                paths=np.array(paths)[np.lexsort((tie,-np.array(r["scores"])))]
            else:
                assert r["n"]==n and len(paths)>=max(1,int(n*.1))
            rows.append([len(set(paths[:max(1,int(n*b))]) & set(c["gold"])) for b in k_values])
            times.append(r["seconds"] if r.get("latency_measured",True) else None)
        per[name]=np.array(rows)
        elapsed[name]=np.percentile(times,[50,95]).tolist() if all(t is not None for t in times) else None
    groups={}
    for i,c in enumerate(cases): groups.setdefault(c["branch"],[]).append(i)
    values=list(groups.values())
    rng=np.random.default_rng(907)
    draws=[np.concatenate([values[j] for j in rng.integers(len(values),size=len(values))]) for _ in range(5000)]
    metrics={}
    baseline=next(iter(folders))
    for name,counts in per.items():
        delta=(counts>0).astype(int)-(per[baseline]>0).astype(int)
        metrics[name]={"caught":(counts>0).sum(axis=0).tolist(),"files":counts.sum(axis=0).tolist(),
                       "seconds_p50_p95":elapsed[name],"difference_95pp":np.percentile([delta[d].mean(axis=0)*100 for d in draws],[2.5,97.5],axis=0).tolist()}
    return {"changes":len(cases),"branches":len(groups),"known_failures":sum(len(c["gold"]) for c in cases),
            "denominator":"all Jest files enumerated at the commit","budgets":k_values,
            "paired_reference":baseline,"metrics":metrics},per

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("cases",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("methods",nargs="+",help="method=folder, first is reference")
    a=p.parse_args()
    pairs=dict(m.split("=",1) for m in a.methods)
    result,_=measure(sorted(json.loads(a.cases.read_text()),key=lambda r:r["sha"]),{k:Path(v) for k,v in pairs.items()})
    a.out.write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))
