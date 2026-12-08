"""Reproduce the locked exact-profile challenger from the ordinary portfolio and structural inputs."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np
from coverage_reference import reciprocal
from graph_heuristic import score


def exact_order(sha, incumbent_order, graph, coverage):
    n=len(graph);k=max(1,int(.01*n))
    tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n)
    raw=reciprocal(graph,tie,k)+reciprocal(coverage[:,12]+coverage[:,5],tie,k,True)
    structural=reciprocal(raw,tie,k,True)
    base=np.zeros(n);top=np.asarray(incumbent_order[:max(1,int(.10*n))])
    base[top]=1/(k+np.arange(1,len(top)+1))
    return np.lexsort((tie,-(.5*base+.5*structural)))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fresh",type=Path);parser.add_argument("decision",type=Path)
    args=parser.parse_args();f=args.fresh
    assert json.loads(args.decision.read_text())["spec"]==dict(view="exact",weight=.5)
    dst=f/"trace-challenger";dst.mkdir(exist_ok=True)
    verified=created=0
    for inc in sorted((f/"portfolio-failure-focused/fresh").glob("*.json")):
        s=inc.stem;dep=f/"dependencies"/(s+".npz");cov=f/"coverage-features"/(s+".npz")
        if not (dep.is_file() and cov.is_file()):continue
        row=json.loads(inc.read_text())
        with np.load(dep) as d, np.load(cov) as c:
            paths=d["paths"].tolist();assert paths==c["paths"].tolist() and len(paths)==row["n"]
            ids={p:i for i,p in enumerate(paths)}
            rank=exact_order(s,[ids[p] for p in row["paths"]],score(d["x"])["symbol_diffusion"],c["x"])
        ranked=[paths[i] for i in rank[:max(1,int(.10*len(paths)))]]
        dest=dst/inc.name
        if dest.exists():
            assert json.loads(dest.read_text())["paths"]==ranked
            verified+=1
        else:
            tmp=dest.with_suffix(".exact.tmp")
            tmp.write_text(json.dumps(dict(sha=s,n=len(paths),paths=ranked,seconds=0,latency_measured=False)))
            tmp.replace(dest);created+=1
    print("verified",verified,"created",created,flush=True)


if __name__=="__main__":
    main()
