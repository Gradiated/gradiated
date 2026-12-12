"""Prepare graph-shortlisted inference slates and label-independent hard-negative pools."""
import argparse
import gzip
import json
from pathlib import Path
import random

import numpy as np
from scipy.stats import rankdata


def main():
    parser = argparse.ArgumentParser()
    for arg in ("dataset", "trees", "dependencies", "lexical", "out"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--cases", default="cases.json")
    parser.add_argument("--training", action="store_true")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    records = json.loads((args.dataset / args.cases).read_text())
    excluded = json.loads((args.dataset / "excluded.json").read_text()) if args.training else {}
    for case in records:
        sha = case["sha"]
        dest = args.out / (sha+".json.gz")
        if dest.exists() or not (args.trees / (sha+".json")).exists():
            continue
        with gzip.open(args.dataset / "inputs" / (sha+".json.gz"),"rt") as fp:
            inp = json.load(fp)
        pred = json.loads((args.trees / (sha+".json")).read_text())
        paths = inp["paths"]
        assert pred["paths"] == paths
        n = len(paths)
        tie = np.random.default_rng(763).random(n)
        ranks = np.lexsort((tie,-np.asarray(pred["scores"])))
        shortlist = ranks[:max(8,int(n*.04))].tolist()
        required = set(shortlist)
        training = {}
        if args.training:
            with np.load(args.dependencies / (sha+".npz")) as f, np.load(args.lexical/(sha+".npz")) as g:
                assert f["paths"].tolist() == g["paths"].tolist() == paths
                graph, lex = f["x"], g["x"]
                impact = np.max(graph[:,4:15:2] * np.array([1,.8,.65,.5,.4,.3]),axis=1)
                proximity = lex[:,7] + lex[:,4] + .25*lex[:,6]
                retrieval = rankdata(impact) + .35*rankdata(proximity)
            avoid = set(excluded[sha])
            assert set(case["gold"]) <= avoid
            negatives = [int(i) for i in np.lexsort((tie,-retrieval)) if paths[i] not in avoid]
            rng = random.Random(sha + ":choice")
            pool = negatives[:48] + rng.sample(negatives[48:192],32) + rng.sample(negatives[192:],32)
            pos = [paths.index(t) for t in case["gold"]]
            required.update(pos+pool)
            training = dict(positive=pos, negatives=pool)
        doc = {}
        for i in sorted(required):
            title, _, body = inp["docs"][i].partition("\n")
            lines = body.splitlines()
            calls = [l.strip() for l in lines if any(s in l for s in ("describe(", "it(", "test(", "expect("))]
            imports = [l.strip() for l in lines if l.lstrip().startswith(("import ", "from ")) or "jest.mock(" in l]
            selected = list(dict.fromkeys(calls[:4]+imports[:4]+lines[:4]))
            doc[i] = title + "\n" + "\n".join(line[:160] for line in selected)
        value = dict(sha=sha, query=inp["query"], paths={i:paths[i] for i in required}, docs=doc,
                     shortlist=shortlist, n=n, **training)
        temp = dest.with_suffix(".tmp")
        with gzip.open(temp, "wt", compresslevel=2) as fp:
            json.dump(value,fp)
        temp.replace(dest)


if __name__ == "__main__":
    main()
