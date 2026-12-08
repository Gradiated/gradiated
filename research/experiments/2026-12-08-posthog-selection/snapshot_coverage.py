"""Measure per-test V8 coverage on a public mainline snapshot predating its evaluation split."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
import os
from pathlib import Path
import random
import re
import signal
import subprocess
import time

p=argparse.ArgumentParser()
p.add_argument("snapshot")
p.add_argument("name")
p.add_argument("--jobs",type=int,default=3)
p.add_argument("--workers",type=int,default=2)
a=p.parse_args()
assert re.fullmatch("[a-f0-9]{40}",a.snapshot) and re.fullmatch("[a-z0-9-]+",a.name)
home=Path.home()
repo=home/"ph"
root=home/("coverage-wt-"+a.name)
out=home/"night/coverage"/a.name
suites=out/"suites"
suites.mkdir(exist_ok=True,parents=True)
env=dict(HOME=str(home),PATH=str(home/"node/bin")+":"+os.environ["PATH"],CI="1",TZ="UTC",LANG="C.UTF-8",
         NODE_OPTIONS="--max-old-space-size=8192",GIT_TERMINAL_PROMPT="0",TSEL_COVERAGE_REPO=str(root),TSEL_COVERAGE_OUT=str(suites))
def run(argv,cwd,timeout,check=True):
    with subprocess.Popen(argv,cwd=cwd,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True) as proc:
        try:
            stdout,stderr=proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid,signal.SIGKILL)
            proc.communicate()
            raise
        if check and proc.returncode:
            raise RuntimeError(f"{argv[:3]} exited {proc.returncode}: {(stdout+stderr)[-350:].decode(errors='replace')}")
        return stdout
if not (root/".git").exists():
    if subprocess.run(["git","-C",str(repo),"cat-file","-e",a.snapshot+"^{commit}"],env=env,capture_output=True).returncode:
        run(["git","fetch","--no-tags","--no-write-fetch-head","origin",a.snapshot],repo,300)
    run(["git","worktree","add","-q","--detach",str(root),a.snapshot],repo,900)
assert run(["git","rev-parse","HEAD"],root,30).decode().strip()==a.snapshot
if not (out/"built").exists():
    run(["pnpm","install","--frozen-lockfile","--prefer-offline","--ignore-scripts"],root,1500)
    run(["pnpm","run","build:products"],root/"frontend",900)
    (out/"built").touch()
allpaths=run(["pnpm","exec","jest","--listTests","--maxWorkers=2"],root/"frontend",600).decode().splitlines()
paths=sorted({Path(s).relative_to(root).as_posix() for s in allpaths if s.startswith(str(root)+"/") and re.search(r"\.(?:test|spec)\.[jt]sx?$",s)})
assert len(paths)>400
(out/"inventory.json").write_text(json.dumps(dict(sha=a.snapshot,paths=paths)))
reporter=Path(__file__).with_name("coverage_reporter.cjs").resolve()
def filename(s):
    return suites/(hashlib.sha256(s.encode()).hexdigest()+".json.gz")
def measure(group):
    before=sum(filename(s).exists() for s in group)
    try:
        # Keep coverage aggregation bounded to one short process and persist each completed suite.
        run(["pnpm","exec","jest","--ci","--forceExit","--coverage","--coverageProvider=v8",
             "--coverageReporters=text-summary","--reporters",str(reporter),f"--maxWorkers={a.workers}",
             "--runTestsByPath",*["../"+s for s in group]],root/"frontend",1200,check=False)
    except subprocess.TimeoutExpired:
        print("batch timeout",group[0],flush=True)
    return sum(filename(s).exists() for s in group)-before
sample=[s for s in paths if s.startswith("frontend/src/") and s.endswith(".test.ts")][:6]
if not (out/"smoke-ok").exists():
    measure(sample)
    valid=[]
    for s in sample:
        f=filename(s)
        if f.exists():
            with gzip.open(f,"rt") as fp: item=json.load(fp)
            if item["passed"] and item["modules"]: valid.append(s)
    if not valid: raise RuntimeError("no passing suites with V8 module coverage in smoke test")
    (out/"smoke-ok").write_text(json.dumps(valid))
    print("smoke",len(valid),len(sample),"inventory",len(paths),flush=True)
pending=[s for s in paths if not filename(s).exists()]
random.Random("public-posthog-coverage-v1").shuffle(pending)
started=time.monotonic()
with ThreadPoolExecutor(a.jobs) as pool:
    for count,_ in enumerate(pool.map(measure,[pending[i:i+22] for i in range(0,len(pending),22)]),1):
        if count%4==0: print("batches",count,"of",(len(pending)+21)//22,"seconds",round(time.monotonic()-started),flush=True)
print("completed coverage files",len(list(suites.glob("*.json.gz"))),"of",len(paths),flush=True)
