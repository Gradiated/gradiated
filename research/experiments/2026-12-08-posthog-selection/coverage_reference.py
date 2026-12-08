"""Combine frozen Astra, untuned graph diffusion, and prior passing-suite coverage."""
import argparse
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from graph_heuristic import score


def reciprocal(values,ties,k,only_positive=False):
    valid=(values>0) if only_positive else np.ones(len(values),dtype=bool)
    ids=np.flatnonzero(valid)
    ordered=ids[np.lexsort((ties[ids],-values[ids]))]
    result=np.zeros(len(values))
    result[ordered]=1/(k+np.arange(1,len(ids)+1))
    return result


def main():
    parser=argparse.ArgumentParser()
    for arg in ("inputs","graph","coverage","astra","out"):
        parser.add_argument(arg,type=Path)
    parser.add_argument("--lines",type=Path)
    parser.add_argument("--structural-only",action="store_true")
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    for f in sorted(args.inputs.glob("*.json.gz")):
        sha=f.name.split(".")[0]
        dest=args.out/(sha+".json")
        if dest.exists():
            continue
        required=[args.graph/(sha+".npz"),args.coverage/(sha+".npz")]
        if not args.structural_only: required.append(args.astra/dest.name)
        if args.lines: required.append(args.lines/(sha+".npz"))
        if any(not p.is_file() for p in required): continue
        with gzip.open(f,"rt") as fp: paths=json.load(fp)["paths"]
        with np.load(required[0]) as g, np.load(required[1]) as cov:
            assert paths==g["paths"].tolist()==cov["paths"].tolist()
            graph=score(g["x"])["symbol_diffusion"]
            x=cov["x"]
        n=len(paths); k=max(1,int(.01*n))
        tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n)
        fused=reciprocal(graph,tie,k)
        runtime=reciprocal(x[:,12]+x[:,5],tie,k,True)
        if args.lines:
            with np.load(required[-1]) as f:
                assert f["paths"].tolist()==paths
                l=f["x"]
            line=reciprocal(l[:,7]+.5*l[:,12],tie,k,True)
            if np.any(line): runtime=(runtime+line)/2
        fused+=runtime
        if not args.structural_only:
            ref=json.loads((args.astra/dest.name).read_text())
            lookup={p:i for i,p in enumerate(paths)}
            assert n==ref["n"] and len(ref["paths"])==len(set(ref["paths"]))
            for j,path in enumerate(ref["paths"],1):
                fused[lookup[path]]+=1/(k+j)
        temp=dest.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(sha=sha,paths=paths,scores=fused.tolist(),seconds=0,latency_measured=False)))
        temp.replace(dest)


if __name__=="__main__":
    main()
