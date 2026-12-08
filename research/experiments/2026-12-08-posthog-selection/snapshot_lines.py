"""Measure source-mapped per-suite coverage on a prepared historical worktree."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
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
    parser.add_argument("name")
    parser.add_argument("--jobs",type=int,default=2)
    args=parser.parse_args()
    home=Path.home()
    root=home/("coverage-wt-"+args.name)
    prior=home/"night/coverage"/args.name
    out=home/"night/line-coverage"/args.name
    suites=out/"suites"
    suites.mkdir(exist_ok=True,parents=True)
    env=dict(PATH=str(home/"node/bin")+":"+os.environ["PATH"],HOME=str(home),CI="1",TZ="UTC",LANG="C.UTF-8",
             NODE_OPTIONS="--max-old-space-size=8192",TSEL_COVERAGE_REPO=str(root),TSEL_COVERAGE_OUT=str(suites))
    limit=time.monotonic()+3600
    while time.monotonic()<limit:
        if (prior/"smoke-ok").exists():
            break
        time.sleep(20)
    meta=json.loads((prior/"inventory.json").read_text())
    assert subprocess.check_output(["git","rev-parse","HEAD"],cwd=root,env=env).decode().strip()==meta["sha"]
    (out/"inventory.json").write_text(json.dumps(meta))
    reporter=Path(__file__).with_name("line_reporter.cjs").resolve()
    def target(p):
        return suites/(hashlib.sha256(p.encode()).hexdigest()+".json.gz")
    def measure(group):
        cmd=["pnpm","exec","jest","--ci","--forceExit","--coverage","--coverageProvider=v8","--coverageReporters=text-summary",
             "--reporters",str(reporter),"--maxWorkers=2","--runTestsByPath",*["../"+s for s in group]]
        with subprocess.Popen(cmd,cwd=root/"frontend",env=env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,start_new_session=True) as proc:
            try:
                _,err=proc.communicate(timeout=1200)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid,signal.SIGKILL)
                _,err=proc.communicate()
            if not any(target(s).exists() for s in group):
                print("no records",group[0],err[-300:].decode(errors="replace"),flush=True)
    smoke=json.loads((prior/"smoke-ok").read_text())[:2]
    if not (out/"smoke-ok").exists():
        measure(smoke)
        verified=[]
        for path in smoke:
            if target(path).exists():
                with gzip.open(target(path),"rt") as fp:
                    record=json.load(fp)
                # Jest omits the test file from V8 coverage. Validate mapped lines against
                # an actual source dependency on disk, including the original source length.
                if not record["passed"] or record["errors"]:
                    continue
                for name,spans in record["modules"]:
                    source=root/name
                    if not source.is_file() or "/mocks/" in name or not spans:
                        continue
                    length=len(source.read_bytes().splitlines())+1
                    if all(1<=lo<=hi<=length for lo,hi in spans):
                        verified.append(path)
                        break
        if not verified:
            raise RuntimeError("no passing test with source-mapped dependency lines")
        (out/"smoke-ok").write_text(json.dumps(verified))
        print("smoke",len(verified),flush=True)
    all_tests=[s for s in meta["paths"] if not target(s).exists()]
    random.Random("independent-line-coverage").shuffle(all_tests)
    with ThreadPoolExecutor(args.jobs) as pool:
        for i,_ in enumerate(pool.map(measure,[all_tests[i:i+24] for i in range(0,len(all_tests),24)]),1):
            if i%10==0:
                print("batches",i,"of",(len(all_tests)+23)//24,flush=True)
    print("completed line coverage",len(list(suites.glob("*.json.gz"))),"of",len(meta["paths"]),flush=True)


if __name__=="__main__":
    main()
