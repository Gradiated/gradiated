"""Measure as-of static baselines and native test lists on the same eligible replay heads."""
import argparse
from collections import defaultdict
import datetime as dt
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import hypergeom
from graph_heuristic import score


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fresh",type=Path);parser.add_argument("report",type=Path)
    parser.add_argument("mode",choices=("initial","followon"));parser.add_argument("out",type=Path)
    a=parser.parse_args()
    opening=dt.datetime(2026,12,8,4,0,tzinfo=dt.timezone.utc) if a.mode=="initial" else dt.datetime(2026,12,8,5,45,tzinfo=dt.timezone.utc)
    assert dt.datetime.now(dt.timezone.utc)>=opening
    raw=json.loads(a.report.read_text())
    groups={key:{r["sha"]:r for r in v.get("per_change",[])} for key,v in raw.items()}
    for key,v in groups.items():assert len(v)==raw[key]["paired"]
    if a.mode=="initial":
        merged={}
        for key in ("ci_full","ci_forward_reserve","october_checks","october_replication"):
            for sha,r in groups.get(key,{}).items():
                assert sha not in merged or merged[sha]==r;merged[sha]=r
        groups["unique_ci_changes"]=merged
    by={}
    for group,rows in groups.items():
        stats=defaultdict(list);native_info=[];prs=set();missing=[]
        for sha,r in rows.items():
            n=r["n"];n_gold=len(r["gold"]);prs.add(r["pr"])
            limits=np.maximum(1,(n*np.array([.01,.05,.10])).astype(int))
            with np.load(a.fresh/"dependencies"/(sha+".npz")) as fp:
                universe=fp["paths"].tolist();graph=score(fp["x"])["symbol_diffusion"]
            structure=json.loads((a.fresh/"ref-module-structural"/(sha+".json")).read_text())
            assert structure["paths"]==universe and len(universe)==n
            tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n)
            y=np.isin(universe,r["gold"]);assert y.sum()==n_gold
            index=np.lexsort((tie,-graph))
            def observe(order):
                return np.array([y[order[:k]].sum() for k in limits])
            stats["import_diffusion"].append(observe(index))
            stats["import_and_coverage"].append(observe(np.lexsort((tie,-np.array(structure["scores"])))))
            for key,vals in r["files"].items():stats[key].append(vals)
            stats["random_chance"].append(hypergeom.sf(0,n,n_gold,limits))
            native=a.fresh/"native"/(sha+".json")
            if not native.exists():missing.append(sha);continue
            rec=json.loads(native.read_text())
            if rec.get("error"):
                missing.append(sha);continue
            assert rec["sha"]==sha
            mask=np.ones(n,dtype=bool) if rec["mode"]=="full" else np.isin(universe,rec["paths"])
            stats["native_then_import"].append(observe(index[mask[index]]))
            native_info.append(dict(sha=sha,pr=r["pr"],selected=int(mask.sum()),eligible=n,found=int(y[mask].sum()),gold=n_gold,
                                    candidate_files=r["files"]["portfolio-failure-focused"]))
        out=dict(paired_changes=len(rows),prs=len(prs),metrics={},native_missing=missing)
        for key,values in stats.items():
            m=np.asarray(values)
            if key=="random_chance":
                out["uniform_expected_changes"]=m.sum(axis=0).tolist()
            else:
                out["metrics"][key]=dict(changes=len(values),caught=(m>0).sum(axis=0).tolist(),files=m.sum(axis=0).tolist())
        if native_info:
            vals=np.array([v["candidate_files"] for v in native_info])
            out["native"]=dict(available=len(native_info),prs=len({v["pr"] for v in native_info}),
                               caught=sum(v["found"]>0 for v in native_info),found=sum(v["found"] for v in native_info),
                               gold=sum(v["gold"] for v in native_info),selected=sum(v["selected"] for v in native_info),
                               inventory=sum(v["eligible"] for v in native_info),matched_model_caught=(vals>0).sum(0).tolist(),
                               changes_selecting_zero=sum(v["selected"]==0 for v in native_info))
        by[group]=out
    a.out.write_text(json.dumps(by,indent=2)+"\n")
    print({k:(v["paired_changes"],{m:r["caught"][0] for m,r in v["metrics"].items()}) for k,v in by.items() if v["paired_changes"]},flush=True)


if __name__=="__main__":
    main()
