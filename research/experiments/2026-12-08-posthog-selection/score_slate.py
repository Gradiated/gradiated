"""Export a complete-list ranker and reproduce its predictions on a CPU."""
import argparse
import json
from pathlib import Path
import time

import numpy as np
from scipy.special import ndtr
from slate_eval import combined
from slate_features import order_digest


def predict(x,ctx,prior,weights):
    if "files.weight" not in weights:
        return (x@weights["head.weight"].T).ravel()+prior
    h=x@weights["files.weight"].T+weights["files.bias"]
    h+=ctx@weights["condition.weight"].T+weights["condition.bias"]
    h=h*ndtr(h)
    h=h@weights["head.2.weight"].T+weights["head.2.bias"]
    h=h*ndtr(h)
    return (h@weights["head.4.weight"].T+weights["head.4.bias"]).ravel()+prior


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("decision",type=Path)
    parser.add_argument("features",type=Path)
    parser.add_argument("parent",type=Path)
    parser.add_argument("weights",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads(args.decision.read_text())
    weight=spec["selection"][2]
    with np.load(args.weights) as data:
        weights=dict(data)
    for f in sorted(args.features.glob("*.npz")):
        dest=args.out/(f.stem+".json")
        parent=args.parent/dest.name
        if not parent.exists() or dest.exists():
            continue
        tree=json.loads(parent.read_text())
        start=time.monotonic()
        with np.load(f) as data:
            assert str(data["paths_sha256"])==order_digest(tree["paths"])
            value=predict(data["x"].astype(np.float32),data["ctx"],data["prior"],weights)
        assert np.isfinite(value).all()
        scores=combined(np.asarray(tree["scores"]),value,weight)
        temp=dest.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(sha=f.stem,paths=tree["paths"],scores=scores.tolist(),
                    seconds=tree["seconds"]+time.monotonic()-start,dependency_computation_included=False)))
        temp.replace(dest)


if __name__=="__main__":
    main()
