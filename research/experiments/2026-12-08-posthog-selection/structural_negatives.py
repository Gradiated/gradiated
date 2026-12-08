"""Generate structural hard negatives from earlier replay inventories only."""
import argparse
import gzip
import json
from pathlib import Path
import zlib
import numpy as np
from coverage_reference import reciprocal
from graph_heuristic import score


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    a=parser.parse_args();n=a.data/"night";rows={}
    for c in json.loads((n/"mining/cases.json").read_text()):
        sha=c["sha"]
        with np.load(n/"dependencies"/(sha+".npz")) as g,np.load(n/"coverage-features"/(sha+".npz")) as h:
            paths=g["paths"];assert np.array_equal(paths,h["paths"])
            graph=score(g["x"])["symbol_diffusion"]
            coverage=h["x"]
        k=max(1,int(.01*len(paths)))
        tie=np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
        # The strongest exact function/module incidences are available before running this change.
        module=np.maximum(coverage[:,5],0)+np.maximum(coverage[:,3],0)
        structural=reciprocal(graph,tie,k,True)+reciprocal(module,tie,k,True)
        order=np.lexsort((tie,-structural))
        y=np.isin(paths,c["gold"])
        hard=[paths[i] for i in order if not y[i] and structural[i]>0][:180]
        rows[sha]=dict(hard=hard,difficult=not bool(y[order[:k]].any()))
    with gzip.open(a.out,"wt") as fp:json.dump(rows,fp)
    print("earlier changes",len(rows),"difficult",sum(r["difficult"] for r in rows.values()),flush=True)
if __name__=="__main__":main()
