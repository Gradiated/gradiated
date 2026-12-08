"""Generate weak training labels by observing which passing suites detect a localized mutation."""
import argparse
from collections import Counter, defaultdict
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

# Only local display/analytics source is in the sampling frame.
EXCLUDE=re.compile(r"(?:auth|permission|access.?control|token|password|credential|billing|payment|security|encryption|privacy|api\.ts$|(?:^|/)(?:mock|test|stories))",re.I)
COMPARE=re.compile(r"(?<=\w)\s+(<=|>=|<|>|===|!==)\s+(?=[\w([])")
BOOL=re.compile(r"\breturn\s+(true|false)\b")
ARITH=re.compile(r"(?<=\w)\s+([+-])\s+(?=\d\b)")
CHANGE={"<=":"<",">=":">","<":"<=",">":">=","===":"!==","!==":"===","true":"false","false":"true","+":"-","-":"+"}


def choices(line):
    if any(x in line for x in ('"', "'", "`", "//", "/*")) or len(line)>350:
        return []
    found=[]
    for rx in (BOOL,COMPARE,ARITH):
        for m in rx.finditer(line):
            found.append((m.start(1),m.end(1),m[1],CHANGE[m[1]]))
    return found


def is_covered(spans,line):
    return any(lo<=line<=hi for lo,hi in spans)


def plan(meta,src,records,limit):
    edge=defaultdict(dict)
    for f in sorted(records.glob("*.json.gz")):
        with gzip.open(f,"rt") as fp: item=json.load(fp)
        if not item["passed"] or item["errors"]: continue
        for path,span in item["modules"]:
            if (not path.endswith((".ts",".tsx",".js",".jsx")) or not path.startswith(("frontend/src/","products/"))
                or ".test." in path or ".spec." in path or EXCLUDE.search(path)):
                continue
            edge[path].setdefault(item["suite"],[]).extend(span)
    rng=random.Random("mutation-transfer-v1/"+meta["sha"])
    paths=sorted(edge)
    rng.shuffle(paths)
    plan=[]
    for path in paths:
        file=src/path
        if not file.is_file() or file.is_symlink() or len(edge[path])>120: continue
        content=file.read_bytes()
        try: lines=content.decode().splitlines(keepends=True)
        except UnicodeDecodeError: continue
        candidates=[]
        for i,line in enumerate(lines,1):
            for start,end,a,b in choices(line):
                candidates.append((i,start,end,a,b))
        rng.shuffle(candidates)
        for i,start,end,a,b in candidates:
            run=sorted(p for p,ranges in edge[path].items() if is_covered(ranges,i))
            if not run: continue
            rng.shuffle(run)
            nearby=sorted(set(edge[path])-set(run))
            rng.shuffle(nearby)
            random_controls=sorted(set(meta["paths"])-set(edge[path]))
            rng.shuffle(random_controls)
            tests=run[:8]+nearby[:3]+random_controls[:2]
            digest=hashlib.sha256(f"{meta['sha']}/{path}/{i}/{start}/{a}/{b}".encode()).hexdigest()[:20]
            plan.append(dict(id=digest,module=path,line=i,start=start,end=end,old=a,new=b,
                             base_content_sha256=hashlib.sha256(content).hexdigest(),tests=tests,covered_pool=len(run)))
            break
        if len(plan)>=limit: break
    return plan


def run_tests(work, tests, destination, env):
    if not tests: return {}
    destination.unlink(missing_ok=True)
    cmd=["pnpm","exec","jest","--ci","--forceExit","--maxWorkers=3","--runTestsByPath","--json","--outputFile",str(destination),
         *["../"+p for p in tests]]
    with subprocess.Popen(cmd,cwd=work/"frontend",env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True) as job:
        try: job.wait(timeout=420)
        except subprocess.TimeoutExpired:
            os.killpg(job.pid,signal.SIGKILL);job.wait()
    if not destination.exists(): return {p:"unknown" for p in tests}
    result={}
    for r in json.loads(destination.read_text())["testResults"]:
        path=Path(r["name"]).relative_to(work).as_posix()
        assert path in tests and path not in result
        tests_status={a["status"] for a in r["assertionResults"]}
        result[path]=("fail" if r["status"]=="failed" and "failed" in tests_status else
                      "pass" if r["status"]=="passed" and "passed" in tests_status else "unknown")
    destination.unlink()
    return {p:result.get(p,"unknown") for p in tests}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("name",choices=("may31","jun30","jul31","aug31"))
    parser.add_argument("--limit",type=int,default=80)
    args=parser.parse_args()
    home=Path.home()
    work=home/("coverage-wt-"+args.name)
    prior=home/"night/line-coverage"/args.name
    out=home/"night/mutations"/args.name
    out.mkdir(exist_ok=True,parents=True)
    meta=json.loads((prior/"inventory.json").read_text())
    sha=meta["sha"]
    env=dict(PATH=str(home/"node/bin")+":"+os.environ["PATH"],HOME=str(home),CI="1",TZ="UTC",LANG="C.UTF-8",NODE_OPTIONS="--max-old-space-size=6144")
    assert subprocess.check_output(["git","rev-parse","HEAD"],cwd=work,env=env).decode().strip()==sha
    def restore_on_stop(*_):
        raise SystemExit(124)
    signal.signal(signal.SIGTERM,restore_on_stop)
    manifest=out/"planned.json"
    if not manifest.exists():
        manifest.write_text(json.dumps(plan(meta,work,prior/"suites",args.limit)))
    rows=json.loads(manifest.read_text())
    print("planned",len(rows),flush=True)
    for idx,example in enumerate(rows):
        dest=out/(example["id"]+".json")
        if dest.exists(): continue
        path=work/example["module"]
        original=subprocess.check_output(["git","show",sha+":"+example["module"]],cwd=work,env=env)
        assert hashlib.sha256(original).hexdigest()==example["base_content_sha256"] and path.read_bytes()==original
        lines=original.decode().splitlines(keepends=True)
        j=example["line"]-1; a=example["start"]; b=example["end"]
        assert lines[j][a:b]==example["old"]
        lines[j]=lines[j][:a]+example["new"]+lines[j][b:]
        report=out/"jest-output.tmp"
        try:
            path.write_bytes("".join(lines).encode())
            first=run_tests(work,example["tests"],report,env)
            again=run_tests(work,[p for p,v in first.items() if v=="fail"],report,env)
        finally:
            path.write_bytes(original)
        stable=[p for p,v in again.items() if v=="fail"]
        control=run_tests(work,stable,report,env)
        # One observation per tested suite. A first-pass green is a measured non-detection.
        result=dict(snapshot=sha,**example,first=first,repeat=again,base=control,
                    detected=[p for p in stable if control[p]=="pass"])
        tmp=dest.with_suffix(".tmp");tmp.write_text(json.dumps(result));tmp.replace(dest)
        if idx%10==0: print("measured",idx+1,"of",len(rows),flush=True)
    print("completed",len(rows),flush=True)


if __name__=="__main__":
    main()
