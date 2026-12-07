"""Measure paired differences for existing per-change file counts against an Astra run."""
import argparse
import json
from pathlib import Path
import numpy as np
from compare import measure
p=argparse.ArgumentParser()
p.add_argument("cases",type=Path)
p.add_argument("reference",type=Path)
p.add_argument("counts",type=Path)
p.add_argument("out",type=Path)
p.add_argument("--key",help="Select a fixed fusion setting inside each change")
a=p.parse_args()
cases=sorted(json.loads(a.cases.read_text()),key=lambda r:r["sha"])
report,rows=measure(cases,{"astra":a.reference})
source=json.loads(a.counts.read_text())
assert {r["sha"] for r in cases}==source.keys()
alternative=np.array([(source[r["sha"]][a.key] if a.key else source[r["sha"]]) for r in cases])
baseline=rows["astra"]
groups={}
for i,r in enumerate(cases): groups.setdefault(r["branch"],[]).append(i)
clusters=list(groups.values())
rng=np.random.default_rng(907)
draws=[np.concatenate([clusters[j] for j in rng.integers(len(clusters),size=len(clusters))]) for _ in range(5000)]
d=(alternative>0).astype(int)-(baseline>0).astype(int)
result={"changes":len(cases),"branches":len(groups),"budgets":[.01,.05,.1],
        "small":(alternative>0).sum(axis=0).tolist(),"astra":(baseline>0).sum(axis=0).tolist(),
        "only_small":(d>0).sum(axis=0).tolist(),"only_astra":(d<0).sum(axis=0).tolist(),
        "mean_difference_pp":(100*d.mean(axis=0)).tolist(),
        "difference_95pp":np.percentile([100*d[draw].mean(axis=0) for draw in draws],[2.5,97.5],axis=0).tolist()}
a.out.write_text(json.dumps(result,indent=2))
print(json.dumps(result))
