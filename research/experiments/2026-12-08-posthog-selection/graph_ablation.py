"""Ablate exact-revision graph information at fixed tree settings and rank budget."""
import argparse
import json
from pathlib import Path
import numpy as np
from crossfit_policy import fit
from portable import rank_counts

p=argparse.ArgumentParser()
p.add_argument("data",type=Path)
p.add_argument("out",type=Path)
a=p.parse_args()
night=a.data/"night"
sets=[sorted(json.loads((f/"cases.json").read_text()),key=lambda r:r["sha"]) for f in (night/"mining",a.data/"resume/qwen-ft/dev",a.data/"resume/allfiles")]
allfeatures={}
for c in sum(sets,[]):
    s=c["sha"]
    with np.load(night/"portable/cache"/(s+".npz")) as f, np.load(night/"dependencies"/(s+".npz")) as g:
        paths=f["paths"]
        assert np.array_equal(paths,g["paths"])
        allfeatures[s]=(np.column_stack([f["x"],g["x"]]),np.isin(paths,c["gold"]),paths)
# Graph columns: in/out degree, seed, pairs of ordinary and symbol-sensitive diffusion at 1..6 hops, coverage.
dims=allfeatures[sets[0][0]["sha"]][0].shape[1]
assert dims==84
lex=list(range(68))
gdeg=[68,69,70,83]
unweighted=[71+2*i for i in range(6)]
symbol=[72+2*i for i in range(6)]
arms={"lexical_only":lex,"graph_only":list(range(68,84)),"lexical_graph_degrees":lex+gdeg,
      "lexical_graph_1hop":lex+gdeg+[71,72],"lexical_graph_2hops":lex+gdeg+[71,72,73,74],
      "lexical_ordinary_diffusion":lex+gdeg+unweighted,"lexical_symbol_diffusion":lex+gdeg+symbol,
      "all_features":list(range(84))}
metrics={}
for name,cols in arms.items():
    selected={s:(x[:,cols],y,paths) for s,(x,y,paths) in allfeatures.items()}
    model=fit(sets[0],selected)
    metrics[name]={}
    for key,cases in (("dev",sets[1]),("retro",sets[2])):
        rows=[]
        for c in cases:
            x,y,paths=selected[c["sha"]]
            rows.append(rank_counts(model.predict(x,num_threads=2),paths,c["gold"],c["sha"]))
        arr=np.array(rows)
        metrics[name][key]={"caught":(arr>0).sum(axis=0).tolist(),"files":arr.sum(axis=0).tolist()}
    print(name,metrics[name],flush=True)
frozen=json.loads((night/"portable-graph/metrics.json").read_text())
assert metrics["all_features"]["retro"]["caught"]==frozen["retrospective"],"all-features model did not reproduce frozen control"
coverage={}
for key,cases in (("dev",sets[1]),("retro",sets[2])):
    out=[]
    for hops in (1,2,3,6):
        files=hits=0
        fractions=[]
        for c in cases:
            x,y,paths=allfeatures[c["sha"]]
            active=x[:,unweighted[:hops]].max(axis=1)>0
            files+=int((active&y).sum()); hits+=int((active&y).any()); fractions.append(float(active.mean()))
        out.append(dict(hops=hops,changes_with_reachable_target=hits,reachable_targets=files,mean_inventory_reached=float(np.mean(fractions))))
    coverage[key]=out
a.out.write_text(json.dumps({"fixed_tree_ablation":metrics,"coverage":coverage},indent=2))
