"""Apply a frozen rank mixture to complete, outcome-blind inventories."""
import argparse
import json
from pathlib import Path
import numpy as np
from scipy.special import softmax

from graph_heuristic import score
from rank_mixture import transform


def main():
    parser=argparse.ArgumentParser()
    for arg in ("cases","dependencies","decision","out"):
        parser.add_argument(arg,type=Path)
    parser.add_argument("methods",nargs="+",help="channel=directory of aligned full-inventory rankings")
    args=parser.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    spec=json.loads(args.decision.read_text())
    dirs={k:Path(v) for k,v in (s.split("=",1) for s in args.methods)}
    keys=spec["channels"]
    B=np.array(spec["weights"])
    assert np.isfinite(B).all() and set(keys)-{"diffusion"}<=dirs.keys()
    for c in json.loads(args.cases.read_text()):
        sha=c["sha"]
        dest=args.out/(sha+".json")
        if dest.exists() or any(not (dirs[k]/dest.name).is_file() for k in keys if k!="diffusion"):
            continue
        with np.load(args.dependencies/(sha+".npz")) as f:
            paths,graph=f["paths"].tolist(),f["x"]
        cols=[]
        for k in keys:
            if k=="diffusion":
                cols.append(score(graph)["symbol_diffusion"])
            else:
                r=json.loads((dirs[k]/dest.name).read_text())
                assert paths==r["paths"] and r["sha"]==sha
                cols.append(r["scores"])
        z,ctx,_=transform(np.column_stack(cols),graph,len(c["src"]))
        result=z@softmax(ctx[:len(B)]@B)
        assert np.isfinite(result).all()
        temp=dest.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(sha=sha,paths=paths,scores=result.tolist(),seconds=0,latency_measured=False)))
        temp.replace(dest)


if __name__=="__main__":
    main()
