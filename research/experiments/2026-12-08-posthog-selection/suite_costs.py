"""Measure standalone, uninstrumented Jest file timings in two randomized batch orders."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import signal
import subprocess
import time


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("snapshot",choices=("may31","jun30","jul31","aug31","sep30","oct31","nov30"))
    parser.add_argument("--workers",type=int,default=8)
    args=parser.parse_args()
    home=Path.home()
    work=home/("coverage-wt-"+args.snapshot)
    meta=json.loads((home/"night/coverage"/args.snapshot/"inventory.json").read_text())
    out=home/"night/test-costs"/args.snapshot
    out.mkdir(exist_ok=True,parents=True)
    env=dict(PATH=str(home/"node/bin")+":"+os.environ["PATH"],HOME=str(home),CI="1",TZ="UTC",LANG="C.UTF-8",
             NODE_OPTIONS="--max-old-space-size=6144",GIT_TERMINAL_PROMPT="0")
    assert subprocess.check_output(["git","rev-parse","HEAD"],cwd=work,env=env).decode().strip()==meta["sha"]
    for repeat in range(2):
        paths=meta["paths"].copy()
        random.Random(7400+repeat).shuffle(paths)
        for start in range(0,len(paths),100):
            dest=out/f"{repeat}-{start:05d}.json"
            if dest.exists():
                continue
            group=paths[start:start+100]
            report=out/f".{repeat}-{start}-raw.json"
            begin=time.monotonic()
            cmd=["pnpm","exec","jest","--ci","--forceExit","--json","--outputFile",str(report),
                 f"--maxWorkers={args.workers}","--runTestsByPath",*["../"+s for s in group]]
            with subprocess.Popen(cmd,cwd=work/"frontend",env=env,stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL,start_new_session=True) as proc:
                try:
                    code=proc.wait(timeout=1200)
                except subprocess.TimeoutExpired:
                    os.killpg(proc.pid,signal.SIGKILL)
                    code=proc.wait()
            rows={}
            if report.exists():
                for test in json.loads(report.read_text())["testResults"]:
                    suite=Path(test["name"]).relative_to(work).as_posix()
                    assert suite in group
                    elapsed=test["endTime"]-test["startTime"]
                    if elapsed>0 and test.get("assertionResults"):
                        rows[suite]={"ms":elapsed,"tests":len(test["assertionResults"]),"status":test["status"]}
                report.unlink()
            temp=dest.with_suffix(".tmp")
            temp.write_text(json.dumps(dict(sha=meta["sha"],workers=args.workers,repeat=repeat,requested=len(group),
                                            seconds=time.monotonic()-begin,exit=code,suites=rows)))
            temp.replace(dest)
            if start%500==0:
                print(args.snapshot,repeat,start,len(rows),flush=True)


if __name__=="__main__":
    main()
