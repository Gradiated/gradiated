"""Measure the exact native sets, their size and achievable fixed-budget recall."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import hypergeom
from graph_heuristic import score


def main():
    parser=argparse.ArgumentParser()
    for arg in ("dataset","native","graph","out"): parser.add_argument(arg,type=Path)
    args=parser.parse_args()
    modes=Counter();draft=Counter();reasons=Counter();blobs=Counter();errors=[]
    counts=[];per=[]
    for c in json.loads((args.dataset/"cases.json").read_text()):
        s=c["sha"];r=json.loads((args.native/(s+".json")).read_text())
        if "error" in r:
            errors.append(dict(sha=s,error=r["error"]));continue
        with gzip.open(args.dataset/"inputs"/(s+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
        universe=set(paths);gold=set(c["gold"])
        selected=set(paths if r["mode"]=="full" else r["paths"])
        extra=selected-universe
        selected &= universe
        modes[r["mode"]]+=1;draft[r["draft"]]+=1;blobs[r["policy_blob"]]+=1
        if r.get("reason"): reasons[r["reason"]]+=1
        with np.load(args.graph/(s+".npz")) as f:
            assert f["paths"].tolist()==paths
            scores=score(f["x"])["symbol_diffusion"]
        tie=np.random.default_rng(zlib.crc32(s.encode())).random(len(paths))
        ranked=[paths[i] for i in np.lexsort((tie,-scores)) if paths[i] in selected]
        ks=[max(1,int(len(paths)*b)) for b in (.01,.05,.10)]
        found=len(gold&selected)
        cnt=[len(gold&set(ranked[:k])) for k in ks]
        expected=[float(hypergeom.sf(0,len(selected),found,min(k,len(selected)))) if found else 0. for k in ks]
        counts.append([len(selected),len(paths),found,len(gold)])
        per.append(dict(sha=s,mode=r["mode"],resolver_error=r.get("resolverError"),candidate_files=len(paths),
                        selected_files=len(selected),outside_experiment=len(extra),selected_golds=found,
                        capped_graph_files=cnt,expected_random_hit=expected))
    a=np.asarray(counts); assert len(a)>0
    capped=np.array([r["capped_graph_files"] for r in per])
    result=dict(changes=len(a),errors=errors,modes=dict(modes),draft_pre_resolver_modes=dict(draft),
                fallback_reasons=dict(reasons),policy_blobs=dict(blobs),native_caught=int((a[:,2]>0).sum()),
                native_files=int(a[:,2].sum()),total_gold=int(a[:,3].sum()),total_native_selected=int(a[:,0].sum()),
                total_universe=int(a[:,1].sum()),selected_pct_pooled=100*float(a[:,0].sum()/a[:,1].sum()),
                selected_pct_quartiles=(100*np.percentile(a[:,0]/a[:,1],[25,50,75])).tolist(),
                graph_inside_native_caught=(capped>0).sum(0).tolist(),graph_inside_native_files=capped.sum(0).tolist(),
                uniform_inside_native_expected_hits=np.sum([r["expected_random_hit"] for r in per],axis=0).tolist(),per_change=per)
    args.out.write_text(json.dumps(result,indent=2)+"\n")
    print({k:v for k,v in result.items() if k not in ("per_change","errors")},flush=True)


if __name__=="__main__":
    main()
