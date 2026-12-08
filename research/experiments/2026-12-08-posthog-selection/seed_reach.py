"""Estimate each individual changed module's relative influence on every eligible test file."""
import argparse
from pathlib import Path
import numpy as np
from scipy.sparse import coo_matrix


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("graphs",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args();args.out.mkdir(exist_ok=True,parents=True)
    for f in sorted(args.graphs.glob("*.npz")):
        dest=args.out/f.name
        if dest.exists(): continue
        with np.load(f) as g:
            src,dst,edge,degree,seed,tests,paths=[g[k] for k in ("src","dst","edge","degree","seeds","tests","paths")]
        n=len(degree);seeds=np.flatnonzero(seed)
        weight=(.35+.65*edge[:,0])/(np.maximum(1,degree[src,0])**.65*np.maximum(1,degree[dst,1])**.18)
        named=np.minimum(1,.12+.33*edge[:,1]+.88*edge[:,2])
        regular=coo_matrix((weight.astype(np.float32),(dst,src)),shape=(n,n)).tocsr()
        first=coo_matrix(((weight*named).astype(np.float32),(dst,src)),shape=(n,n)).tocsr()
        measures=[]
        # Work in small blocks so a large refactor cannot allocate nodes × all seeds at once.
        for offset in range(0,len(seeds),24):
            cols=seeds[offset:offset+24]
            activation=first[:,cols].toarray()
            cumulative=activation[tests].copy()
            for step in range(1,6):
                activation=regular@activation
                cumulative+=(.5**step)*activation[tests]
            measures.append(cumulative)
        matrix=np.column_stack(measures) if measures else np.zeros((len(paths),0),np.float32)
        assert np.isfinite(matrix).all() and (matrix>=0).all()
        tmp=dest.with_suffix(".tmp.npz")
        np.savez_compressed(tmp,paths=paths,values=matrix);tmp.replace(dest)


if __name__=="__main__":main()
