"""Choose tournament influence on branch-held-out predictions, then evaluate fixed alternatives."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import rankdata

from portable import rank_counts


def combine(parent, partial, fraction):
    paths = parent["paths"]
    index = {p:i for i,p in enumerate(paths)}
    n = len(paths)
    sha = parent["sha"]
    assert sha == partial["sha"] and len(index) == n
    tie = np.random.default_rng(zlib.crc32(sha.encode())).random(n)
    order = np.lexsort((tie,-np.asarray(parent["scores"])))
    score = np.empty(n)
    score[order] = np.arange(n,0,-1)
    if fraction:
        ids = np.array([index[p] for p in partial["paths"]])
        assert len(set(ids)) == len(ids)
        graph, lm = rankdata(score[ids]), rankdata(partial["choice_scores"])
        local = np.lexsort((tie[ids],-(graph*(1-fraction)+lm*fraction)))
        values = np.sort(score[ids])[::-1]
        score[ids[local]] = values
    return score


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("models",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    data = args.data
    night = data/"night"
    roots = {"oof":night/"mining","dev":data/"resume/qwen-ft/dev","retro":data/"resume/allfiles"}
    trees = night/"graph-bag"
    def evaluate(stage, family, choices, write=False):
        result = {w:[] for w in choices}
        cases = json.loads((roots[stage]/"cases.json").read_text())
        for c in sorted(cases,key=lambda r:r["sha"]):
            s = c["sha"]
            folder = trees/({"oof":"oof-scores","dev":"dev-scores","retro":"retro-scores"}[stage])
            parent = json.loads((folder/(s+".json")).read_text())
            files = list((args.models/family).glob(("*/oof/" if stage=="oof" else "-1/"+stage+"/")+s+".json"))
            assert len(files)==1, (s,files)
            partial = json.loads(files[0].read_text())
            for weight in choices:
                rank = combine(parent, partial, weight)
                result[weight].append(rank_counts(rank,np.array(parent["paths"]),c["gold"],s))
                if write:
                    target = args.out/(family+"-"+stage)
                    target.mkdir(exist_ok=True)
                    (target/(s+".json")).write_text(json.dumps(dict(sha=s,paths=parent["paths"],scores=rank.tolist(),
                                                                    seconds=parent["seconds"]+partial["seconds"])))
        summary = {}
        for w, vals in result.items():
            arr = np.stack(vals)
            summary[w] = {"caught":(arr>0).sum(axis=0).tolist(),"files":arr.sum(axis=0).tolist()}
        return summary
    report = {}
    grid = (0.,.0625,.125,.25,.375,.5,.75,1.)
    for family in ("reranker","coder"):
        oof = evaluate("oof",family,grid)
        weight = max(grid,key=lambda w:(oof[w]["caught"][0],oof[w]["files"][0],-w))
        report[family] = dict(oof=oof,weight=weight)
    selected = max(report,key=lambda f:(report[f]["oof"][report[f]["weight"]]["caught"][0],
                                         report[f]["oof"][report[f]["weight"]]["files"][0],-report[f]["weight"]))
    (args.out/"decision.json").write_text(json.dumps(dict(chosen=selected,arms=report),indent=2))
    for family, item in report.items():
        w = item["weight"]
        for stage in ("dev","retro"):
            item[stage] = evaluate(stage,family,[w],write=True)[w]
    (args.out/"metrics.json").write_text(json.dumps(dict(chosen=selected,arms=report),indent=2))
    print("chosen",selected,[(f,r["weight"],r["dev"],r["retro"]) for f,r in report.items()],flush=True)


if __name__ == "__main__":
    main()
