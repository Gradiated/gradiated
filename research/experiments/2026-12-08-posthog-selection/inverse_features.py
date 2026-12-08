"""Reconstruct an exact inverse-fix commit and export covariates only for observed test outcomes."""
import argparse
from concurrent.futures import ProcessPoolExecutor
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import numpy as np
from portable import cache_one


def commit(repo,case):
    fixed=case["sha"];parent=case["parent"];paths=case["changed"]
    with tempfile.TemporaryDirectory() as work:
        env=dict(os.environ,GIT_INDEX_FILE=str(Path(work)/"index"),GIT_TERMINAL_PROMPT="0",GIT_NO_LAZY_FETCH="1",
                 GIT_AUTHOR_NAME="PostHog replay",GIT_COMMITTER_NAME="PostHog replay",
                 GIT_AUTHOR_EMAIL="replay@example.invalid",GIT_COMMITTER_EMAIL="replay@example.invalid",
                 GIT_AUTHOR_DATE=case["day"]+"T12:00:00Z",GIT_COMMITTER_DATE=case["day"]+"T12:00:00Z")
        def git(*args,data=None):
            return subprocess.check_output(["git","-C",str(repo),*args],env=env,input=data,timeout=240)
        git("read-tree",fixed)
        entries=git("ls-tree","-z",parent,"--",*paths)
        assert len(entries.rstrip(b"\0").split(b"\0"))==len(paths)
        git("update-index","-z","--index-info",data=entries)
        tree=git("write-tree").decode().strip()
        sha=git("commit-tree",tree,"-p",fixed,"-m","Replay inverse of frontend sources "+fixed).decode().strip()
        git("update-ref","refs/tsel/inverse-fixes/"+fixed,sha)
        changed=git("diff","--name-only","--no-renames","-z",fixed,sha).decode().strip("\0").split("\0")
        assert set(changed)==set(paths)
    return sha


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","raw","out","code"):parser.add_argument(arg,type=Path)
    a=parser.parse_args();a.out.mkdir(exist_ok=True,parents=True)
    pairs=a.out/"pairs";pairs.mkdir(exist_ok=True)
    cases=[];pools=[];lookup={};measured=[]
    for f in sorted(a.raw.glob("*.json")):
        r=json.loads(f.read_text())
        if not (r.get("positive") and r.get("passed")):continue
        sha=commit(a.repo,r);lookup[sha]=r
        c=dict(sha=sha,merge_base=r["sha"],src=r["changed"],gold=r["positive"],n_universe_run=len(r["inventory"]),
               branch="inverse-pr-"+str(r["pr"]),day=r["day"],pr=r["pr"])
        measured.append(c)
        if (pairs/(sha+".npz")).exists():continue
        cases.append(c);pools.append(dict(sha=sha,paths=r["inventory"]))
    (a.out/"measured.json").write_text(json.dumps(measured))
    if not cases:return
    (a.out/"cases.json").write_text(json.dumps(cases))
    (a.out/"inventory.jsonl").write_text("".join(json.dumps(r)+"\n" for r in pools))
    def run(script,*args):
        subprocess.run([sys.executable,str(a.code/script),*map(str,args)],check=True,timeout=3600)
    run("compact_inputs.py",a.repo,a.out/"cases.json",a.out/"inventory.jsonl",a.out/"inputs")
    (a.out/"lexical").mkdir(exist_ok=True)
    with ProcessPoolExecutor(4) as pool:
        list(pool.map(cache_one,[(a.out/"inputs"/(c["sha"]+".json.gz"),a.out/"lexical"/(c["sha"]+".npz")) for c in cases]))
    run("cached_dependency.py",a.repo,a.out,a.out/"deps",a.out/"imports.sqlite")
    for c in cases:
        sha=c["sha"];r=lookup[sha];observed=set(r["positive"]+r["passed"])
        assert len(observed)==len(r["positive"])+len(r["passed"])
        with np.load(a.out/"lexical"/(sha+".npz")) as f,np.load(a.out/"deps"/(sha+".npz")) as g:
            paths=f["paths"];assert np.array_equal(paths,g["paths"])
            ix=np.isin(paths,list(observed)); assert ix.sum()==len(observed)
            x=np.column_stack([f["x"][ix],g["x"][ix]]); y=np.isin(paths[ix],r["positive"])
            assert x.shape==(len(observed),84) and np.isfinite(x).all()
            temp=pairs/(sha+".tmp.npz")
            np.savez_compressed(temp,paths=paths[ix],x=x,y=y,pr=c["pr"],day=c["day"],fixed=c["merge_base"])
            temp.replace(pairs/(sha+".npz"))
    print("new observed changes",len(cases),"total",len(measured),flush=True)


if __name__=="__main__":main()
