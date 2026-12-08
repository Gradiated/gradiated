"""Measure the dependency-only intervention on preexisting cohorts and the motivating release."""
import argparse
import json
from pathlib import Path
import zlib

import numpy as np


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("data",type=Path);p.add_argument("out",type=Path);a=p.parse_args()
    data=a.data;n=data/"night"
    init=json.loads((n/"initial-at-freeze/ref-module-astra.json").read_text())
    initial={r["sha"]:r for group in init.values() for r in group.get("per_change",[])}
    phases=[
        ("earlier",json.loads((n/"mining/cases.json").read_text()),n/"portfolio-failure-focused-full/train"),
        ("september",json.loads((n/"temporal/resume/qwen-ft/dev/cases.json").read_text()),n/"temporal/night/portfolio-failure-focused-full/dev"),
        ("october",json.loads((data/"resume/qwen-ft/dev/cases.json").read_text()),n/"portfolio-failure-focused-full/dev"),
        ("retrospective",json.loads((data/"resume/allfiles/cases.json").read_text()),n/"portfolio-failure-focused-full/retro"),
        ("initial",list(initial.values()),n/"fresh-v2/portfolio-failure-focused/fresh")]
    report={}
    for phase,rows,parent in phases:
        per=[]
        for c in rows:
            sha=c["sha"];new=json.loads((n/"package-dev"/phase/(sha+".json")).read_text());old=json.loads((parent/(sha+".json")).read_text())
            n_paths=new["n"];limits=np.maximum(1,(np.array([.01,.05,.10])*n_paths).astype(int))
            if "scores" in old:
                tie=np.random.default_rng(zlib.crc32(sha.encode())).random(n_paths)
                paths=np.array(old["paths"])[np.lexsort((tie,-np.asarray(old["scores"])))]
            else:paths=old["paths"]
            def hits(order):return [len(set(order[:k])&set(c["gold"])) for k in limits]
            is_manifest=(n/"package-impact"/(sha+".npz")).exists()
            per.append(dict(sha=sha,active=new["active"],manifest=is_manifest,incumbent=hits(paths),fallback=hits(new["paths"])))
        def summarize(items):
            result={"changes":len(items)}
            for tag in ("incumbent","fallback"):
                m=np.asarray([r[tag] for r in items],dtype=int).reshape(-1,3)
                result[tag]=dict(caught=(m>0).sum(0).tolist(),files=m.sum(0).tolist())
            return result
        report[phase]=dict(all=summarize(per),manifest=summarize([r for r in per if r["manifest"]]),
                           triggered=summarize([r for r in per if r["active"]]),changed=[r for r in per if r["incumbent"]!=r["fallback"]])
    a.out.write_text(json.dumps(report,indent=2)+"\n")
    print({phase:d["triggered"] for phase,d in report.items()},flush=True)


if __name__=="__main__":main()
