"""Describe where the selector misses known failures using only previously available structural signals."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import zlib

import numpy as np


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("data",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    n=args.data/"night"
    report={}
    for phase,root,dataset,part in (("september",n/"temporal/night",n/"temporal/resume/qwen-ft/dev","dev"),
                                     ("november_december",n,args.data/"resume/allfiles","retro")):
        earlier=set(p for r in json.loads((root/"mining/cases.json").read_text()) for p in r["gold"])
        methods={"focused":root/"portfolio-failure-focused-full"/part,"initialized":root/"portfolio-initialized"/part}
        if phase=="november_december":methods["astra_two_pass_coverage"]=n/"ref-module-astra-retro"
        if phase=="november_december" and len(list((n/"astra-shard-module-retro").glob("*.json")))==66:
            methods["astra_shard_coverage"]=n/"astra-shard-module-retro"
        slices=defaultdict(list)
        for c in json.loads((dataset/"cases.json").read_text()):
            sha=c["sha"]
            with np.load(root/"dependencies"/(sha+".npz")) as g,np.load(root/"coverage-features"/(sha+".npz")) as cov:
                paths=g["paths"].tolist()
                assert paths==cov["paths"].tolist()
                gold=np.isin(paths,c["gold"])
                raw=g["x"][gold,3:15:2]>0
                measured=cov["x"][gold,4]>0
                captured=cov["x"][gold,1]>0
            keys=["all","import_reachable" if raw.any() else "no_import_path_within_six",
                  "module_executed" if measured.any() else "no_observed_execution_of_changed_module",
                  "prior_failing_path" if earlier & set(c["gold"]) else "no_prior_failing_path",
                  "one_source" if len(c["src"])==1 else ("two_to_five_sources" if len(c["src"])<=5 else "six_or_more_sources")]
            keys.append("direct_import" if raw[:,0].any() else ("transitive_only" if raw.any() else "unreachable"))
            if not captured.any():keys.append("no_failing_suite_in_passing_coverage_snapshot")
            if not raw.any() and not measured.any():keys.append("neither_import_nor_runtime_evidence")
            item=dict(sha=sha,known=len(c["gold"]),counts={})
            for name,folder in methods.items():
                v=json.loads((folder/(sha+".json")).read_text())
                if "scores" in v:
                    assert v["paths"]==paths
                    tie=np.random.default_rng(zlib.crc32(sha.encode())).random(len(paths))
                    order=np.asarray(paths)[np.lexsort((tie,-np.asarray(v["scores"])))]
                else:order=v["paths"]
                item["counts"][name]=[len(set(order[:max(1,int(len(paths)*b))])&set(c["gold"])) for b in (.01,.05,.10)]
            for k in keys:slices[k].append(item)
        output={}
        for name, group in sorted(slices.items()):
            stats={}
            for method in methods:
                vals=np.asarray([r["counts"][method] for r in group])
                stats[method]=dict(caught=(vals>0).sum(axis=0).tolist(),files=vals.sum(axis=0).tolist())
            output[name]=dict(changes=len(group),gold=sum(r["known"] for r in group),results=stats)
        report[phase]=output
    report["interpretation"]="A PR belongs to a signal slice if any known failing file has that signal. Slices overlap. This is a retrospective breakdown conditional on confirmed regressions; it is unavailable before CI."
    args.out.write_text(json.dumps(report,indent=2)+"\n")
    for n,r in report.items():
        if isinstance(r,dict):
            print(n,{k:(v["changes"],v["results"]["focused"]["caught"][0]) for k,v in r.items()},flush=True)


if __name__=="__main__":main()
