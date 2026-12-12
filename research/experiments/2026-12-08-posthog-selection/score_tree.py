"""Write blind, complete test rankings from the frozen lexical and dependency model."""
import argparse
import gzip
import json
from pathlib import Path
import time

import lightgbm as lgb
import numpy as np
from portable import features

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("inputs",type=Path)
    parser.add_argument("dependencies",type=Path)
    parser.add_argument("model",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--lexical-cache",type=Path)
    a=parser.parse_args()
    a.out.mkdir(exist_ok=True,parents=True)
    model=lgb.Booster(model_file=str(a.model))
    for f in sorted(a.inputs.glob("*.json.gz")):
        sha=f.name.split(".")[0]
        dest=a.out/(sha+".json")
        if dest.exists(): continue
        with gzip.open(f,"rt") as fp: case=json.load(fp)
        start=time.monotonic()
        if a.lexical_cache:
            with np.load(a.lexical_cache/(sha+".npz")) as lexical:
                assert lexical["paths"].tolist()==case["paths"]
                x=lexical["x"]
        else:
            x=features(case)
        with np.load(a.dependencies/(sha+".npz")) as graph:
            assert graph["paths"].tolist()==case["paths"]
            x=np.column_stack([x,graph["x"]])
        assert x.shape==(len(case["paths"]),model.num_feature())
        scores=model.predict(x,num_threads=2)
        assert np.isfinite(scores).all()
        tmp=dest.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(sha=sha,paths=case["paths"],scores=scores.tolist(),
                                      seconds=time.monotonic()-start,dependency_computation_included=False)))
        tmp.replace(dest)
if __name__=="__main__":
    main()
