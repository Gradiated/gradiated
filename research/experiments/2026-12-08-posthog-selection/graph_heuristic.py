"""Measure label-free import distance and symbol-weighted diffusion without fitting parameters."""
import argparse
import json
from pathlib import Path
import time

import numpy as np
from portable import rank_counts


def score(x):
    strength = np.expm1(x[:,4:15:2].astype(float)) / 100
    raw = np.expm1(x[:,3:15:2].astype(float)) / 100
    diffusion = strength @ (.5**np.arange(6))
    distance = np.max((raw>0)*np.arange(6,0,-1),axis=1)
    return {"symbol_diffusion":diffusion,"import_distance":distance}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("cases",type=Path)
    parser.add_argument("features",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--predictions",type=Path)
    args = parser.parse_args()
    if args.predictions:
        args.predictions.mkdir(exist_ok=True,parents=True)
    records = json.loads(args.cases.read_text())
    observed = {}
    for c in records:
        sha = c["sha"]
        with np.load(args.features/(sha+".npz")) as f:
            paths,x = f["paths"],f["x"]
        start=time.monotonic()
        values=score(x)
        seconds=time.monotonic()-start
        for key,pred in values.items():
            observed.setdefault(key,[]).append(rank_counts(pred,paths,c["gold"],sha))
        if args.predictions:
            (args.predictions/(sha+".json")).write_text(json.dumps(dict(sha=sha,paths=paths.tolist(),
                  scores=values["symbol_diffusion"].tolist(),seconds=seconds,dependency_computation_included=False)))
    report={"changes":len(records),"known_failing_files":sum(len(c["gold"]) for c in records),"metrics":{}}
    for key,rows in observed.items():
        a = np.stack(rows)
        report["metrics"][key]={"caught":(a>0).sum(axis=0).tolist(),"files":a.sum(axis=0).tolist()}
    args.out.write_text(json.dumps(report,indent=2))
    print(report,flush=True)


if __name__=="__main__":
    main()
