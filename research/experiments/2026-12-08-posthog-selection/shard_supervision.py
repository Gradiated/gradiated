"""Audit whether historical failed CI shard names identify independently reproduced training failures."""
import argparse
from collections import Counter, defaultdict
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import posixpath
import re
import subprocess

import numpy as np


def assign(paths, shards):
    ordered=sorted(paths,key=lambda p: hashlib.sha1(posixpath.relpath(p,"frontend").encode()).digest())
    start=0
    result={}
    for i in range(1,shards+1):
        end=start+len(paths)//shards+int(i<=len(paths)%shards)
        result.update(dict.fromkeys(ordered[start:end],i))
        start=end
    assert start==len(paths) and len(paths)==len(result)
    return result


def definition(repo, sha):
    def read(path):
        return subprocess.check_output(["git","-C",str(repo),"show",sha+":"+path],
                   env=dict(os.environ,GIT_NO_LAZY_FETCH="1"),stderr=subprocess.DEVNULL,text=True,timeout=20)
    try:
        job=read(".github/workflows/ci-frontend.yml")
        script=json.loads(read("frontend/package.json"))["scripts"]["test"]
        config=read("frontend/jest.config.ts")
    except (subprocess.CalledProcessError,KeyError):
        return None
    size=re.findall(r"^\s*SHARD_COUNT:\s*([2-9])\s*$",job,re.M)
    pattern=re.search(r"--testPathPattern='([^']+)'",script)
    if len(size)!=1 or not pattern or "--shard=$SHARD_IDX/$SHARD_TOTAL" not in script: return None
    if re.search(r"^\s*(rootDir|testSequencer):",config,re.M):return None
    return int(size[0]),re.compile(pattern[1])


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("repo",type=Path);parser.add_argument("data",type=Path);parser.add_argument("out",type=Path)
    args=parser.parse_args()
    n=args.data/"night"
    source={r["run"]:r for r in map(json.loads,(args.data/"fe_suites.jsonl").open()) if r["created"]<"2026-09-01"}
    rows=json.loads((n/"mining/cases.json").read_text())
    total=Counter();per=[]
    for c in rows:
        if c["day"]>="2026-09-01":continue
        total["pre_september_training_changes"]+=1
        ref=source.get(int(c["sid"].split(":")[-1]))
        if not ref or ref["sha"]!=c["sha"]:
            total["missing_exact_run"]+=1;continue
        groups=defaultdict(set)
        for job in ref["failed_jobs"]:
            match=re.fullmatch(r"Jest test \((EE|FOSS) - (\d+)\)",job)
            if match:groups[match[1]].add(int(match[2]))
        if not groups["EE"] or not (groups["FOSS"] or groups["EE"]-{1}):
            total["ambiguous_selective_or_no_ee"]+=1;continue
        spec=definition(args.repo,c["sha"])
        if not spec:
            total["unsupported_historical_policy"]+=1;continue
        count,pattern=spec
        failed=groups["EE"]
        if max(failed)>count or len(failed)==count:
            total["all_or_inconsistent_shards"]+=1;continue
        with gzip.open(n/"mining/inputs"/(c["sha"]+".json.gz"),"rt") as fp: paths=json.load(fp)["paths"]
        valid=[p for p in paths if pattern.search(p)]
        gold=set(c["gold"])
        if not gold<=set(valid):
            total["outside_ci_command"]+=1;continue
        shards=assign(valid,count)
        bag=sum(v in failed for v in shards.values())
        chance=1-math.comb(len(valid)-bag,len(gold))/math.comb(len(valid),len(gold))
        hits=sum(shards[p] in failed for p in gold)
        per.append(dict(sha=c["sha"],run=ref["run"],branch=c["branch"],inventory=len(valid),shards=count,failed=sorted(failed),
                        known=len(gold),matched=hits,chance=chance))
    summary=dict(eligible=len(per),observed=None,expected_under_uniform=None,excess_95pp=None,gate=False)
    if per:
        branches=defaultdict(list)
        for i,r in enumerate(per):branches[r["branch"]].append(i)
        groups=list(branches.values());rng=np.random.default_rng(108)
        obs=np.array([r["matched"]>0 for r in per]);exp=np.array([r["chance"] for r in per])
        draws=[np.concatenate([groups[j] for j in rng.integers(len(groups),size=len(groups))]) for _ in range(6000)]
        ci=np.percentile([100*(obs-exp)[ix].mean() for ix in draws],[2.5,97.5])
        summary.update(branches=len(groups),observed=int(obs.sum()),files_matched=sum(r["matched"] for r in per),
                       known_files=sum(r["known"] for r in per),expected_under_uniform=float(exp.sum()),excess_95pp=ci.tolist(),
                       gate=bool(len(per)>=30 and ci[0]>0))
    output=dict(coverage=dict(total),alignment=summary,per_run=per,
                limitations="Failure evidence is coarsened to a shard. Only complete, informative failed EE matrices with a literal historical shard count were admitted. A match does not establish that the specific assertion failed in CI.")
    args.out.write_text(json.dumps(output,indent=2)+"\n")
    print(output["coverage"],summary,flush=True)


if __name__=="__main__":main()
