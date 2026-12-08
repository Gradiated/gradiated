"""Generate within-PR normalized structural and lexical predictors for complete-list training."""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np
from scipy.stats import rankdata

from graph_heuristic import score


def order_digest(paths):
    return hashlib.sha256(b"\0".join(str(path).encode("utf8") for path in paths)).hexdigest()


def tail(x):
    n = len(x)
    ranks = rankdata(x,axis=0,method="average")
    return -np.log(np.clip((n-ranks+.5)/n, .5/n, 1))


def transform(x, graph):
    raw = np.log1p(np.maximum(0,x))
    relative = tail(x)
    relative[x == 0] = 0
    diffusion = score(graph)["symbol_diffusion"]
    prior = tail(diffusion)
    prior[diffusion == 0] = 0
    rel = np.column_stack((raw,relative,prior))
    reach = np.cumsum(graph[:,3:15:2],axis=1)>0
    ctx = np.asarray([np.log1p(len(x))/8,np.log1p(x[0,2])/4,*(reach.mean(0)),(diffusion>0).mean(),
                      np.median(prior),np.percentile(prior,95)/5],np.float32)
    return rel.astype(np.float16),prior.astype(np.float32),ctx


def main():
    parser = argparse.ArgumentParser()
    for arg in ("cases","lexical","dependencies","symbols","out"):
        parser.add_argument(arg,type=Path)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    records = json.loads(args.cases.read_text())
    for c in records:
        sha=c["sha"]
        dest=args.out/(sha+".npz")
        if dest.exists():
            continue
        required=[d/(sha+".npz") for d in (args.lexical,args.dependencies,args.symbols)]
        if any(not f.exists() for f in required):
            continue
        with np.load(required[0]) as lex,np.load(required[1]) as dep,np.load(required[2]) as sym:
            paths=lex["paths"]
            assert np.array_equal(paths,dep["paths"]) and np.array_equal(paths,sym["paths"])
            graph=dep["x"]
            x,prior,ctx=transform(np.column_stack((lex["x"],graph,sym["x"])),graph)
        y=np.isin(paths,c.get("gold",[]))
        assert y.sum()==len(c.get("gold",[]))
        temp=dest.with_suffix(".tmp.npz")
        np.savez_compressed(temp,x=x,prior=prior,ctx=ctx,y=y,paths_sha256=order_digest(paths))
        temp.replace(dest)


if __name__=="__main__":
    main()
