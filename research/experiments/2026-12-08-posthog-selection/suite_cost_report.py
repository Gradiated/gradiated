"""Estimate selected worker time using the newest timed ancestor for each replay change."""
import argparse
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path
import zlib

import numpy as np
from scipy.stats import spearmanr
from coverage_features import ancestor_lookup


def summarize_snapshot(folder, sha):
    by_suite = defaultdict(dict)
    seen = set()
    for f in sorted(folder.glob("[01]-*.json")):
        row = json.loads(f.read_text())
        assert row["sha"] == sha and row["repeat"] in (0,1)
        for suite, result in row["suites"].items():
            key = row["repeat"],suite
            assert key not in seen
            seen.add(key)
            if result["status"] == "passed" and result["tests"] and result["ms"] > 0:
                by_suite[suite][row["repeat"]] = result["ms"]
    paired = {s:[v[0],v[1]] for s,v in by_suite.items() if len(v)==2}
    if not paired:
        raise ValueError(f"No two-repeat timings available in {folder}")
    times = np.asarray(list(paired.values()))
    durations = dict(zip(paired, np.median(times,axis=1),strict=True))
    stats = dict(matched_passing_suites=len(times),median_suite_ms=float(np.median(list(durations.values()))),
                 repeat_spearman=float(spearmanr(times[:,0],times[:,1]).statistic),
                 median_slow_over_fast=float(np.median(times.max(1)/times.min(1))),batches=len(list(folder.glob("[01]-*.json"))))
    return durations,stats


def main():
    parser = argparse.ArgumentParser()
    for name in ("repo","dataset","timings","out"):
        parser.add_argument(name,type=Path)
    parser.add_argument("methods",nargs="+",help="method=folder")
    parser.add_argument("--native",type=Path,help="Historical ready-PR selector outputs at each replay head")
    args = parser.parse_args()
    pinned=json.loads(Path(__file__).with_name("coverage_snapshots.json").read_text())
    shas={f.name:pinned[f.name] for f in args.timings.iterdir() if f.is_dir() and f.name in pinned}
    latest=ancestor_lookup(args.repo,shas)
    cost,stats={},{}
    for name,sha in shas.items():
        cost[name],stats[name]=summarize_snapshot(args.timings/name,sha)
    folders={name:Path(path) for name,path in (m.split("=",1) for m in args.methods)}
    out={m:defaultdict(Counter) for m in folders}
    per={m:defaultdict(list) for m in folders}
    if args.native:
        out["native"]=defaultdict(Counter)
        per["native"]=defaultdict(list)
    snapshots=Counter()
    for c in json.loads((args.dataset/"cases.json").read_text()):
        sha=c["sha"]
        name=latest(c["merge_base"])
        snapshots[name or "no_ancestor"]+=1
        if not name:
            continue
        with gzip.open(args.dataset/"inputs"/(sha+".json.gz"),"rt") as fp:
            paths=json.load(fp)["paths"]
        assert len(paths)==len(set(paths))==c["n_universe_run"]
        times=cost[name]
        matched=set(paths)&times.keys()
        total=sum(times[p] for p in matched)
        if not matched:
            continue
        if args.native:
            native=json.loads((args.native/(sha+".json")).read_text())
            assert native["mode"] in ("selective","full","skip")
            selected=set(paths if native["mode"]=="full" else native["paths"]) & set(paths)
            elapsed=sum(times[p] for p in selected & matched)
            out["native"]["policy"].update(changes=1,selected_files=len(selected),timed_selected_files=len(selected & matched),
                inventory_files=len(paths),timed_inventory_files=len(matched),selected_worker_ms=elapsed,inventory_worker_ms=total)
            per["native"]["policy"].append(elapsed/total)
        for method,folder in folders.items():
            r=json.loads((folder/(sha+".json")).read_text())
            if "scores" in r:
                assert r["paths"]==paths and np.isfinite(r["scores"]).all()
                tie=np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
                ordered=np.asarray(paths)[np.lexsort((tie,-np.asarray(r["scores"])))]
            else:
                ordered=r["paths"]
                assert r["n"]==len(paths) and len(ordered)==len(set(ordered)) and set(ordered)<=set(paths)
            for pct in (1,5,10):
                k=max(1,int(len(paths)*(pct/100)))
                assert len(ordered)>=k
                selected=set(ordered[:k])&matched
                elapsed=sum(times[p] for p in selected)
                v=out[method][pct]
                v.update(changes=1,selected_files=k,timed_selected_files=len(selected),inventory_files=len(paths),
                         timed_inventory_files=len(matched),selected_worker_ms=elapsed,inventory_worker_ms=total)
                per[method][pct].append(elapsed/total)
    for method,by_budget in out.items():
        for pct,row in by_budget.items():
            fractions=per[method][pct]
            row["pooled_worker_percent"]=100*row["selected_worker_ms"]/row["inventory_worker_ms"]
            row["median_change_worker_percent"]=100*float(np.median(fractions))
            row["pct90_change_worker_percent"]=100*float(np.percentile(fractions,90))
    result=dict(snapshots=stats,used=dict(snapshots),methods=out,
                basis="Median of two passing uninstrumented Jest file timings on the latest measured ancestor. Unmatched files omitted on both sides.")
    args.out.write_text(json.dumps(result,indent=2)+"\n")
    for method,budgets in out.items():
        print(method,{p:round(row["pooled_worker_percent"],3) for p,row in budgets.items()},flush=True)


if __name__=="__main__":
    main()
