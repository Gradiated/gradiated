"""Fit change-weighted history trees on the pre-October split and fuse ranks with Qwen."""
import argparse
import json
from pathlib import Path
import zlib

import lightgbm as lgb
import numpy as np
from scipy.stats import rankdata

parser=argparse.ArgumentParser()
parser.add_argument("data",type=Path)
parser.add_argument("output",type=Path)
args=parser.parse_args()
args.output.mkdir(exist_ok=True,parents=True)
qwen=args.data/"resume/qwen-ft"
expanded=args.data/"resume/expanded"
events={r["sha"]:r for r in json.loads((expanded/"cohort.json").read_text())}
selectors=json.loads((expanded/"selectors.json").read_text())
meta=json.loads((expanded/"replay_gold_meta.json").read_text())
with np.load(expanded/"replay_gold.npz") as saved:
    x,g=saved["X"],saved["g"]
bounds=np.searchsorted(g,np.arange(len(meta)+1))
pools={}
for i,line in enumerate((expanded/"replay_gold_cands.jsonl").open()):
    sha=meta[i]["sha"]
    paths=np.array(json.loads(line))
    mask=np.array([p.endswith((".ts",".tsx",".js",".jsx")) for p in paths],dtype=bool)
    paths=paths[mask]
    select=selectors[sha]
    extra=np.stack([np.isin(paths,select[k]) for k in ("related","proximity")],axis=1)
    pools[sha]=(paths,np.column_stack([x[bounds[i]:bounds[i+1]][mask],extra]),np.isin(paths,events[sha]["gold"]))
train={r["sha"] for r in json.loads((qwen/"train/cases.json").read_text())}
dev={r["sha"] for r in json.loads((qwen/"dev/cases.json").read_text())}
hold={r["sha"] for r in json.loads((args.data/"resume/allfiles/cases.json").read_text())}
branch=lambda group:{events[s]["branch"] for s in group}
assert not (branch(train)&branch(dev) or branch(train)&branch(hold) or branch(dev)&branch(hold))
training=[pools[s] for s in sorted(train & pools.keys()) if pools[s][2].any()]
assert training
X=np.concatenate([xx for _,xx,_ in training])
y=np.concatenate([yy for _,_,yy in training])
w=np.concatenate([np.where(yy,.25/sum(yy),.75/max(1,len(yy)-sum(yy))) for _,_,yy in training])
model=lgb.train(dict(objective="binary",learning_rate=.05,num_leaves=7,min_data_in_leaf=300,verbosity=-1,
                     num_threads=6,seed=481,deterministic=True,force_col_wise=True),
                lgb.Dataset(X,y,weight=w*len(w)/w.sum()),num_boost_round=80)
model.save_model(str(args.output/"history-trees.txt"))
grid=[0,.125,.25,.375,.5,.75,1.]
budgets=np.array([.01,.05,.1])
def evaluate(shas,folder,weights):
    caught={a:[] for a in weights}
    rows={}
    for s in sorted(shas):
        r=json.loads((folder/f"{s}.json").read_text())
        paths=r["paths"]
        n=len(paths)
        assert len(set(paths))==n==events[s]["n_universe_run"]
        qrank=rankdata(r["scores"])/n
        hrank=np.zeros(n)
        if s in pools:
            hist_paths,features,_=pools[s]
            by_path=dict(zip(hist_paths,model.predict(features,num_threads=2)))
            present=np.array([p in by_path for p in paths])
            if present.any():
                # Unretrieved files share the lowest available history rank.
                raw=np.array([by_path.get(p,-1.) for p in paths])
                hrank=rankdata(raw)/n
        target=np.isin(paths,events[s]["gold"])
        tie=np.random.default_rng(zlib.crc32(s.encode())).random(n)
        limit=np.maximum(1,(budgets*n).astype(int))
        rows[s]={}
        for a in weights:
            score=(1-a)*qrank+a*hrank if hrank.any() else qrank
            order=np.lexsort((tie,-score))
            counts=np.cumsum(target[order])[limit-1]
            rows[s][a]=counts.tolist()
            caught[a].append(counts)
    result={a:{"changes":(np.array(v)>0).sum(axis=0).tolist(),"files":np.array(v).sum(axis=0).tolist()} for a,v in caught.items()}
    return result,rows

development,_=evaluate(dev,qwen/"dev-1",grid)
# Primary first, then total secondary catches, then simplicity.
alpha=max(grid,key=lambda a:(development[a]["changes"][0],sum(development[a]["changes"][1:]),-a))
(args.output/"frozen.json").write_text(json.dumps({"history_weight":alpha,"development":development},indent=2))
retrospective,rows=evaluate(hold,qwen/"holdout",sorted({0,alpha,1.}))
(args.output/"retrospective-per-change.json").write_text(json.dumps(rows))
report=dict(training_changes=len(training),development_changes=len(dev),history_weight=alpha,
            development=development,retrospective=retrospective,history_coverage=len(hold&pools.keys()),changes=len(hold))
(args.output/"metrics.json").write_text(json.dumps(report,indent=2))
print(json.dumps(report))
