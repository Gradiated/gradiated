"""Build blind stress predictions from an inventory, an original fix and public Git objects."""
import argparse
import gzip
import json
from pathlib import Path
import subprocess
import sys
import time
from inverse_features import commit


def main():
    parser=argparse.ArgumentParser()
    for arg in ("repo","frame","work","code","weights","encoder"):parser.add_argument(arg,type=Path)
    parser.add_argument("--gpu-variant",default="portfolio-replay")
    a=parser.parse_args();a.work.mkdir(exist_ok=True,parents=True)
    metadata={r["sha"]:r for r in map(json.loads,a.frame.open())}
    def run(script,*args,log):
        with log.open("ab") as fp:
            subprocess.run([sys.executable,str(a.code/script),*map(str,args)],check=True,timeout=1400,stdout=fp,stderr=fp)
    for inventory in sorted((a.work/"inventories").glob("*.json")):
        m=metadata[inventory.stem]
        sha=commit(a.repo,m)
        state=a.work/"changes"/sha; state.mkdir(exist_ok=True,parents=True)
        paths=json.loads(inventory.read_text())["paths"]
        log=state/"prepare.log"
        cases=state/"cases.json";pool=state/"inventory.jsonl"
        blind=dict(sha=sha,merge_base=m["sha"],src=m["changed"],gold=[],n_universe_run=len(paths),branch=m["branch"],day=m["day"],pr=m["pr"])
        cases.write_text(json.dumps([blind]));pool.write_text(json.dumps(dict(sha=sha,paths=paths))+"\n")
        if not (a.work/"inputs"/(sha+".json.gz")).is_file():
            run("compact_inputs.py",a.repo,cases,pool,a.work/"inputs",log=log)
        if not (a.work/"dependencies"/(sha+".npz")).is_file():
            state_inputs=state/"inputs"
            if not state_inputs.exists():state_inputs.symlink_to((a.work/"inputs").resolve())
            run("cached_dependency.py",a.repo,state,a.work/"dependencies",a.work/"imports.sqlite",log=log)
        if not (a.work/"coverage"/(sha+".npz")).is_file():
            run("coverage_features.py",a.repo,state,a.weights/"coverage-final/coverage",a.work/"coverage",
                "--snapshots",a.weights/"coverage-final/snapshots.json",log=log)
        predictions=a.work/a.gpu_variant;predictions.mkdir(exist_ok=True);target=predictions/(sha+".json")
        if target.is_file():continue
        command=[sys.executable,str(a.code/"select_tests.py"),"--repo",str(a.repo),"--head",sha,"--base",m["sha"],
                 "--inventory",str(inventory),"--model",a.gpu_variant,"--artifacts",str(a.weights),"--encoder",str(a.encoder),
                 "--cache",str(a.work/"cli-cache"),"--as-of",m["day"],"--branch",m["branch"],"--scores"]
        with log.open("ab") as fp: payload=subprocess.run(command,capture_output=False,stdout=subprocess.PIPE,stderr=fp,timeout=1800,check=True)
        result=json.loads(payload.stdout)
        universe=[r["path"] for r in result["ranking"]]
        assert set(universe)==set(paths) and len(universe)==len(paths)
        tmp=target.with_suffix(".tmp");tmp.write_text(json.dumps(dict(sha=sha,n=len(paths),paths=universe,seconds=result["seconds"])))
        tmp.replace(target);print(sha[:10],len(paths),round(result["seconds"],1),flush=True)

if __name__=="__main__":main()
