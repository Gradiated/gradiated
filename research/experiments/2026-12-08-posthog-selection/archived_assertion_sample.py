"""Prespecify a small measured subset of previously coarsened historical CI shard outcomes."""
import argparse
import hashlib
import json
from pathlib import Path
import zlib

import numpy as np
from graph_heuristic import score


def main():
    p=argparse.ArgumentParser()
    p.add_argument("archive",type=Path);p.add_argument("out",type=Path)
    p.add_argument("--remaining",action="store_true",help="Sample the complement of the first 64 PRs")
    a=p.parse_args();rows=json.loads((a.archive/"cases.json").read_text())
    groups=json.loads((a.archive/"shards.json").read_text())
    frame=sorted(rows,key=lambda c:hashlib.sha256(("observe-shard/"+c["sha"]).encode()).digest())
    frame=frame[64:] if a.remaining else frame[:64]
    selected=[]
    for c in frame:
        sha=c["sha"];state=groups[sha]
        with np.load(a.archive/"lexical"/(sha+".npz")) as fp: paths=fp["paths"].tolist();x=fp["x"]
        with np.load(a.archive/"dependencies"/(sha+".npz")) as fp:
            assert paths==fp["paths"].tolist();graph=score(fp["x"])["symbol_diffusion"]
        rng=np.random.default_rng(zlib.crc32(sha.encode()));tie=rng.random(len(paths))
        inside=np.isin(state["assigned"],state["failed"])
        ids=np.flatnonzero(inside)
        graph_rank=ids[np.lexsort((tie[ids],-graph[ids]))]
        lexical=x[:,4]+x[:,7]+.15*x[:,9]+.10*x[:,21]+.12*x[:,45]+.10*x[:,57]
        lexical_rank=ids[np.lexsort((tie[ids],-lexical[ids]))]
        chosen=list(graph_rank[:10])
        chosen.extend([i for i in lexical_rank if i not in chosen][:10])
        rest=np.setdiff1d(ids,chosen)
        chosen.extend(rng.choice(rest,size=min(4,len(rest)),replace=False).tolist())
        outside=np.flatnonzero(~inside)
        chosen.extend(rng.choice(outside,size=min(4,len(outside)),replace=False).tolist())
        selected.append(dict(c,sampled_tests=[paths[i] for i in chosen],failed_shard_sample=sum(bool(inside[i]) for i in chosen)))
    a.out.write_text("".join(json.dumps(r)+"\n" for r in selected))
    print("sampled",len(selected),"heads",sum(len(c["sampled_tests"]) for c in selected),"file observations requested")


if __name__=="__main__":main()
